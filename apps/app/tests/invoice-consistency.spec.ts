import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { register } from "./auth.ts";
import { prepareInvoiceProfile } from "./invoice-profile.ts";
import { currentProfile } from "./profile.ts";
import { expectTools, invoke } from "./webmcp.ts";

test.use({ serviceWorkers: "block", extraHTTPHeaders: { "x-test-client": "127.0.5.241" } });

test("manual tax date survives an intermediate matching day during keyboard entry", async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto("/registrace");
  await register(page, "Test dat", "dates-" + randomUUID() + "@example.test");
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await button("Pokračovat").click();
  await page.getByLabel("IČO", { exact: true }).fill("00123456");
  await button("Načíst z ARESu").click();
  await expect(page.getByLabel("Obec")).toHaveValue("Brno");
  await page.getByRole("radio", { name: "Plátce DPH", exact: true }).click();
  await page.getByLabel("DIČ", { exact: true }).fill("CZ00123456");
  await button("Pokračovat").click();
  await page.getByLabel("Číslo účtu a kód banky").fill("123457/0710");
  await button("Uložit profil").click();
  await expect(page.getByRole("heading", { name: "Přehled", exact: true })).toBeVisible();
  const { path } = await currentProfile(page);
  await page.goto(path + "/faktury/nova");
  // Hydration can reset WebKit's selection between select-all and the initial fill.
  const interactive = page.getByRole("button", { name: /Přepnout fakturační profil/ });
  await expect(interactive).toBeVisible();
  const issue = page.getByRole("textbox", { name: "Datum vystavení" });
  const tax = page.getByRole("textbox", { name: "Datum zdanitelného plnění" });
  await issue.fill("20. 2. 2028");
  await tax.fill("2. 2. 2028");
  await expect(issue).toHaveValue("20. 2. 2028");
  await expect(tax).toHaveValue("2. 2. 2028");
  await issue.focus();
  await issue.evaluate((n: HTMLInputElement) => n.setSelectionRange(0, 2));
  await issue.pressSequentially("21");
  await expect(issue).toHaveValue("21. 2. 2028");
  await button("Uložit koncept").click();
  await expect(page).toHaveURL(/\/upravit$/);
  await page.reload();
  await expect(interactive).toBeVisible();
  await expect(tax).toHaveValue("2. 2. 2028");
  await issue.fill("21. 11. 2028");
  await tax.fill("21. 1. 2028");
  await issue.focus();
  await issue.evaluate((n: HTMLInputElement) => n.setSelectionRange(4, 6));
  await issue.pressSequentially("12");
  await expect(issue).toHaveValue("21. 12. 2028");
  await expect(tax).toHaveValue("21. 1. 2028");
  // Even explicitly picking the same value is a manual choice.
  await tax.fill("21. 12. 2028");
  await issue.fill("22. 12. 2028");
  await expect(tax).toHaveValue("21. 12. 2028");
});

test("a draft deletion confirmation cannot follow a newer WebMCP revision", async ({ page }) => {
  const { path, id, invoice } = await prepareInvoiceProfile(page);
  const write = (version: number, note: string) =>
    invoke(page, "save_invoice_draft", {
      id,
      version,
      invoice: { ...invoice, note },
      requestId: randomUUID(),
    });
  expect(await write(0, "První verze")).toMatchObject({ id, version: 1 });
  await page.goto(path + "/faktury/" + id);
  await expectTools(page, true);
  await page.getByRole("button", { name: "Další akce" }).first().click();
  await page.getByRole("menuitem", { name: "Smazat koncept" }).click();
  const modal = page.getByRole("alertdialog");
  await expect(modal).toContainText(invoice.customer!.fields.name);
  expect(await write(1, "Druhá verze")).toMatchObject({ id, version: 2 });
  await expect(page.getByText("Druhá verze", { exact: true })).toBeAttached();
  await expect(modal).toBeHidden();
  await expectTools(page, true);
  expect(await invoke(page, "read_invoice", { id })).toMatchObject({
    invoice: { id, version: 2, note: "Druhá verze" },
  });
});

test("a payment recorded during a correction requires review of the new overpayment", async ({
  page,
}) => {
  await page.setExtraHTTPHeaders({ "x-test-client": "127.0.5.245" });
  const { path, id, invoice } = await prepareInvoiceProfile(page);
  expect(
    await invoke(page, "issue_invoice", { id, version: 0, invoice, requestId: randomUUID() })
  ).toMatchObject({ version: 1, totals: { grossHalere: 15002 } });
  const detail = path + "/faktury/" + id;
  await page.goto(detail + "/upravit");
  await expectTools(page, true);
  const price = page.getByLabel("Cena za jednotku 1");
  const summary = page.getByRole("complementary", { name: "Souhrn faktury" });
  const save = page.getByRole("button", { name: "Uložit změny", exact: true });
  await price.fill("80");
  await expect(summary).toContainText("120 Kč");
  expect(
    await invoke(page, "record_invoice_payment", {
      id,
      version: 1,
      paymentVersion: 0,
      amountHalere: 15002,
      paidOn: invoice.issueDate,
      method: "bank",
      requestId: randomUUID(),
    })
  ).toMatchObject({ amountHalere: 15002 });
  await save.click();
  await expect(page.getByRole("alert")).toContainText("Platby se mezitím změnily.");
  await expect(summary).toContainText("Uhrazeno 150,02 Kč · Přeplatek 30,02 Kč");
  await expect(price).toHaveValue("80");
  expect(await invoke(page, "read_invoice", { id })).toMatchObject({
    invoice: { version: 1, totals: { grossHalere: 15002 } },
    settlement: { paymentVersion: 1, overpaidHalere: 0 },
  });
  await save.click();
  await expect(page).toHaveURL(detail);
  expect(await invoke(page, "read_invoice", { id })).toMatchObject({
    invoice: { version: 2, totals: { grossHalere: 12000 } },
    settlement: { paidHalere: 15002, overpaidHalere: 3002 },
  });
});

test("the issue action rejects invalid XML text before assigning a number", async ({ page }) => {
  await page.setExtraHTTPHeaders({ "x-test-client": "127.0.5.246" });
  const { id, invoice } = await prepareInvoiceProfile(page);
  const issue = (note: string) =>
    invoke(page, "issue_invoice", {
      id,
      version: 0,
      requestId: randomUUID(),
      invoice: { ...invoice, note },
    });
  expect(await issue("A\u0001B")).toMatchObject({ code: "invalid_input" });
  expect(await issue("Text po opravě")).toMatchObject({
    id,
    version: 1,
    number: expect.stringMatching(/-001$/),
  });
});
