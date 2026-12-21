import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { invoiceRecord } from "@cinkbot/core/invoice";
import { prepareInvoiceProfile } from "./invoice-profile.ts";
import { invoke } from "./webmcp.ts";

test.use({ extraHTTPHeaders: { "x-test-client": "127.0.0.87" } });

test("reviews a short transfer in place and applies the exact remainder once", async ({ page }) => {
  test.setTimeout(60_000);
  const { path, id, invoice } = await prepareInvoiceProfile(page);
  const issued = invoiceRecord.parse(
    await invoke(page, "issue_invoice", {
      id,
      version: 0,
      requestId: randomUUID(),
      invoice: { ...invoice, items: [{ ...invoice.items[0], quantity: "1", priceHalere: 960000 }] },
    })
  );
  const payments = () => invoke(page, "list_invoice_payments", { id });
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const dialog = page.getByRole("dialog");
  const add = button("Přidat testovací platbu");
  await page.getByRole("link", { name: "Párování plateb" }).click();
  await expect(page).toHaveURL(path + "/faktury/parovani");
  await add.click();
  await button("Předvyplnit z faktury").click();
  await dialog.getByRole("button", { name: /Šicí dílna/ }).click();
  await expect(page.getByLabel("Variabilní symbol")).toHaveValue(issued.variableSymbol!);
  await expect(page.getByLabel("Částka v Kč")).toHaveValue("9600");
  await page.getByLabel("Částka v Kč").fill("9000");
  await button("Přidat platbu").click();
  await expect(dialog).toBeHidden();
  const rows = page.locator("main li");
  await expect(rows).toContainText(/Očekáváno 9\s*600\s*Kč · Chybělo 600\s*Kč/);
  expect(await payments()).toMatchObject({ items: [], settlement: { outstandingHalere: 960000 } });
  await page.setViewportSize({ width: 375, height: 720 });
  const tab = page.getByRole("link", { name: "Párování plateb" });
  await expect(tab).toBeInViewport({ ratio: 1 });
  await button("Zkontrolovat").click();
  await dialog.getByRole("button", { name: /Šicí dílna/ }).click();
  await expect(dialog).toContainText(/zbude doplatit 600\s*Kč/);
  await button("Spárovat").click();
  await expect(dialog).toBeHidden();
  await expect(rows).toContainText("Spárováno ručně");
  expect(await payments()).toMatchObject({
    settlement: { status: "partial", outstandingHalere: 60000 },
  });

  for (let attempt = 0; attempt < 2; attempt++) {
    await add.click();
    await page.getByLabel("ID transakce").fill("test-doplatek");
    await page.getByLabel("Variabilní symbol").fill(issued.variableSymbol!);
    await page.getByLabel("Částka v Kč").fill("600");
    await button("Přidat platbu").click();
    await expect(dialog).toBeHidden();
    await expect(rows).toHaveCount(2);
  }
  await expect(rows.first()).toContainText("Automaticky");
  const history = await payments();
  expect(history).toMatchObject({ settlement: { status: "paid", paymentVersion: 2 } });
  expect(JSON.stringify(history)).not.toContain("test-doplatek");
  await add.click();
  await page.getByLabel("Částka v Kč").fill("10,50");
  await button("Přidat platbu").click();
  await expect(dialog).toBeHidden();
  await page
    .getByRole("navigation", { name: "Stav platby" })
    .getByRole("link", { name: /Ke kontrole/ })
    .click();
  await expect(rows).toHaveCount(1);
  await button("Zkontrolovat").click();
  await button("Vyřadit").click();
  await button("Vyřadit platbu").click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText("Žádné platby ke kontrole")).toBeVisible();
  expect(await payments()).toEqual(history);
});

test("confirms a surplus explicitly and shows a reversed payment in the bank history", async ({
  page,
}) => {
  const { path, id, invoice } = await prepareInvoiceProfile(page);
  const issued = invoiceRecord.parse(
    await invoke(page, "issue_invoice", {
      id,
      version: 0,
      requestId: randomUUID(),
      invoice,
    })
  );
  await page.setViewportSize({ width: 360, height: 720 });
  await page.goto(path + "/faktury/parovani");
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await button("Přidat testovací platbu").click();
  await page.getByLabel("Variabilní symbol").fill(issued.variableSymbol!);
  await page.getByLabel("Částka v Kč").fill("151,02");
  await button("Přidat platbu").click();
  await button("Zkontrolovat").click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: /Šicí dílna/ })
    .click();
  await expect(page.getByRole("dialog")).toContainText(/Vznikne přeplatek 1\s*Kč/);
  await button("Spárovat s přeplatkem").click();
  await expect(page.getByRole("dialog")).toBeHidden();
  const history = await invoke(page, "list_invoice_payments", { id });
  expect(history).toMatchObject({ settlement: { status: "overpaid", overpaidHalere: 100 } });
  const paymentId = (history as { items: { id: string }[] }).items[0].id;
  await invoke(page, "reverse_invoice_payment", {
    id,
    version: issued.version,
    paymentVersion: 1,
    paymentId,
    requestId: randomUUID(),
  });
  await page
    .getByRole("navigation", { name: "Stav platby" })
    .getByRole("link", { name: "Zrušené" })
    .click();
  await expect(page.locator("main li")).toContainText("Úhrada zrušena");
});
