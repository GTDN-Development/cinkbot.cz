import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { invoiceRecord } from "@cinkbot/core/invoice";
import { prepareInvoiceProfile } from "./invoice-profile.ts";
import { expectTools, invoke } from "./webmcp.ts";

test.use({ extraHTTPHeaders: { "x-test-client": "127.0.0.210" } });

test("invoice activity uses payment dates without narrowing the list or losing earlier debts", async ({
  page,
}) => {
  test.setTimeout(60_000);
  const { path, invoice, id } = await prepareInvoiceProfile(page);
  const year = Number(invoice.issueDate.slice(0, 4));
  const previous = invoiceRecord.parse(
    await invoke(page, "issue_invoice", {
      id,
      version: 0,
      requestId: randomUUID(),
      invoice: { ...invoice, issueDate: year - 1 + "-12-01", dueDate: year - 1 + "-12-15" },
    })
  );
  const current = invoiceRecord.parse(
    await invoke(page, "issue_invoice", {
      id: randomUUID(),
      version: 0,
      requestId: randomUUID(),
      invoice,
    })
  );
  expect(
    await invoke(page, "record_invoice_payment", {
      id,
      version: previous.version,
      paymentVersion: 0,
      requestId: randomUUID(),
      amountHalere: 10000,
      paidOn: invoice.issueDate,
      method: "bank",
    })
  ).toMatchObject({ invoiceId: id });
  const summary = page.getByRole("region", { name: "Souhrn vystavených dokladů po filtrování" });
  const period = summary.getByRole("combobox", { name: "Období fakturace a úhrad" });
  const amounts = summary.locator("dt + dd");
  const table = page.getByRole("table", { name: "Faktury", exact: true });
  await expect(period).toHaveValue("year");
  await expect(amounts).toHaveText(["150,02 Kč", "100 Kč", "200,04 Kč", "50,02 Kč"]);
  await summary.getByRole("button", { name: "Přijaté úhrady", exact: true }).click();
  const receipts = summary.getByRole("region", { name: "Přijaté úhrady podle data platby" });
  await expect(receipts.getByRole("link")).toContainText(previous.number!);
  await expect(receipts.getByRole("link")).toContainText("100 Kč");
  await expect(receipts.locator("time")).toHaveAttribute("datetime", invoice.issueDate);
  await receipts.getByRole("button", { name: "Zavřít" }).click();
  await expect(summary.getByRole("button", { name: "Přijaté úhrady", exact: true })).toBeFocused();
  const choice = table.getByRole("checkbox", { name: "Vybrat fakturu " + current.number });
  await choice.click();
  await period.selectOption("previousYear");
  await expect(amounts).toHaveText(["150,02 Kč", "0 Kč", "200,04 Kč", "50,02 Kč"]);
  await expect(choice).toBeChecked();
  await expect(table.locator("tbody tr")).toHaveCount(2);
  await choice.click();
  await summary.getByRole("button", { name: "Vyfakturováno" }).click();
  const docs = summary.getByRole("region", { name: "Doklady podle data vystavení" });
  await expect(docs.getByRole("link")).toContainText(previous.number!);
  await period.selectOption("year");
  await expect(docs.getByRole("link")).toContainText(current.number!);
  await docs.getByRole("button", { name: "Zavřít" }).click();
  await period.selectOption("all");
  await expect(amounts).toHaveText(["300,04 Kč", "100 Kč", "200,04 Kč", "50,02 Kč"]);
  await page.getByRole("button", { name: "Skrýt souhrn" }).press("Space");
  await expect(summary).toHaveCount(0);
  await expect(table.locator("tbody tr")).toHaveCount(2);
  const response = await page.reload();
  await expectTools(page, true);
  expect(await response!.headerValue("server-timing")).not.toContain("read_invoice_activity;");
  await expect(summary).toHaveCount(0);
  await page.getByRole("button", { name: "Zobrazit souhrn" }).press("Enter");
  await expect(period).toHaveValue("all");
  await page.goto(path + "/faktury?period=year");
  await expect(period).toHaveValue("year");
  await expectTools(page, true);
  await summary.getByRole("link", { name: "Z toho po splatnosti" }).click();
  await expect(table.locator("tbody tr")).toHaveCount(1);
  await expect(table).toContainText(previous.number!);
  await expect(amounts).toHaveText(["0 Kč", "100 Kč", "50,02 Kč", "50,02 Kč"]);
  await expect(period).toHaveValue("year");
  await page.goto(path + "/faktury");
  await expect(period).toHaveValue("all");
  await page.setViewportSize({ width: 320, height: 780 });
  await period.selectOption("rollingYear");
  await expect(period).toHaveValue("rollingYear");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
});

test("customer rankings can be hidden independently, keep balances and remember the detail year", async ({
  page,
}) => {
  const { path, invoice, id, customer } = await prepareInvoiceProfile(page);
  const year = Number(invoice.issueDate.slice(0, 4));
  const previousYear = String(year - 1);
  await invoke(page, "issue_invoice", {
    id,
    version: 0,
    requestId: randomUUID(),
    invoice: { ...invoice, issueDate: previousYear + "-12-01", dueDate: previousYear + "-12-15" },
  });
  await page.getByRole("button", { name: "Skrýt souhrn" }).click();
  await page.goto(path + "/kontakty");
  await expectTools(page, true);
  const period = page.getByRole("combobox", { name: "Období fakturace kontaktů" });
  const turnover = page.getByRole("region", { name: "Nejvyšší fakturace" });
  const balances = page.getByRole("region", { name: "Nejvyšší pohledávky" });
  await expect(period).toHaveValue("year");
  await expect(turnover).toContainText("nemá žádný");
  await expect(balances).toContainText("150,02 Kč");
  await period.selectOption("previousYear");
  await expect(turnover).toContainText("150,02 Kč");
  await expect(balances).toContainText("150,02 Kč");
  await page.getByRole("button", { name: "Skrýt grafy" }).click();
  let reads = 0;
  page.on("request", (r) => {
    if (r.url().includes("/getCustomerRankings?")) reads++;
  });
  await page.reload();
  await expectTools(page, true);
  await expect(turnover).toHaveCount(0);
  await expect(page.getByRole("table", { name: "Kontakty" })).toContainText(customer.name);
  expect(reads).toBe(0);
  await page.getByRole("button", { name: "Zobrazit grafy" }).click();
  await expect(period).toHaveValue("previousYear");
  await turnover.getByRole("link").click();
  const yearField = page.getByLabel("Rok fakturace");
  await expect(yearField).toHaveValue(previousYear);
  await yearField.selectOption(String(year));
  await expect(page).toHaveURL(new RegExp("year=" + year));
  await yearField.selectOption(previousYear);
  await expect(page).toHaveURL(new RegExp("year=" + previousYear));
  await page.goto(path + "/kontakty/" + customer.id + "?year=" + year);
  await expect(yearField).toHaveValue(String(year));
  await page.goto(path + "/kontakty/" + customer.id);
  await expect(yearField).toHaveValue(previousYear);
  await page.goto(path + "/faktury");
  await expect(page.getByRole("button", { name: "Zobrazit souhrn" })).toHaveAttribute(
    "aria-expanded",
    "false"
  );
  await expectTools(page, true);
  await page.getByRole("button", { name: /Přepnout fakturační profil/ }).click();
  await page.getByRole("link", { name: "Přidat profil" }).click();
  await page.getByLabel("Jméno nebo název firmy").fill("Druhý profil");
  await page.getByRole("button", { name: "Vytvořit profil" }).click();
  await expect(page.getByRole("button", { name: /Druhý profil.*Přepnout/ })).toBeVisible();
  await page
    .getByRole("navigation", { name: "Hlavní navigace" })
    .getByRole("link", { name: "Faktury", exact: true })
    .click();
  await expect(page.getByRole("button", { name: "Skrýt souhrn" })).toHaveAttribute(
    "aria-expanded",
    "true"
  );
  await expect(page.getByRole("combobox", { name: "Období fakturace a úhrad" })).toHaveValue(
    "year"
  );
  await page
    .getByRole("navigation", { name: "Hlavní navigace" })
    .getByRole("link", { name: "Kontakty" })
    .click();
  await invoke(page, "create_customer", { name: "Nová dílna" });
  await expect(period).toHaveValue("year");
  await page.goto(path + "/kontakty?period=bad");
  await expect(period).toHaveValue("previousYear");
});
