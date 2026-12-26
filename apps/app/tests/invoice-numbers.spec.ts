import { randomUUID } from "node:crypto";
import { invoiceRecord } from "@cinkbot/core/invoice";
import { expect, test } from "@playwright/test";
import { prepareInvoiceProfile } from "./invoice-profile.ts";
import { invoke } from "./webmcp.ts";

test.use({ extraHTTPHeaders: { "x-test-client": "127.0.0.162" } });

test("repair invoice numbers and symbols after a payment, with explicit conflict review", async ({
  page,
}) => {
  test.setTimeout(60_000);
  const { id, invoice } = await prepareInvoiceProfile(page);
  const issue = async (id: string) =>
    invoiceRecord.parse(
      await invoke(page, "issue_invoice", { id, invoice, version: 0, requestId: randomUUID() })
    );
  const first = await issue(id);
  const second = await issue(randomUUID());
  await invoke(page, "record_invoice_payment", {
    id,
    version: first.version,
    paymentVersion: 0,
    requestId: randomUUID(),
    amountHalere: 5002,
    paidOn: first.issueDate,
    method: "bank",
    note: "Přijatá platba",
  });

  async function edit(number: string) {
    await page.getByRole("button", { name: "Akce pro " + number, exact: true }).click();
    await page.getByRole("menuitem", { name: "Číslo a VS" }).click();
  }
  const dialog = page.getByRole("dialog");
  const check = dialog.getByRole("button", { name: "Zkontrolovat změny" });
  const confirm = dialog.getByRole("button", { name: "Potvrdit změny" });
  const number = dialog.getByRole("textbox", { name: /Číslo faktury/ });
  const symbol = dialog.getByRole("textbox", { name: /Variabilní symbol/ });
  await edit(first.number!);
  await number.fill(second.number!);
  await check.click();
  await expect(dialog).toContainText("Číslo faktury už je použité");
  await expect(confirm).toBeDisabled();
  await dialog.getByRole("button", { name: "Zpět" }).click();
  await number.fill(first.number!);
  await symbol.fill("12345678901");
  await expect(symbol).toHaveAccessibleDescription("VS může mít nejvýše 10 číslic.");
  await expect(check).toBeDisabled();
  await symbol.fill("0000042");
  await check.click();
  await expect(dialog).toContainText("0000042");
  expect(await invoke(page, "read_invoice", { id })).toMatchObject({ invoice: first });
  await confirm.click();
  await expect(dialog).toBeHidden();
  expect(await invoke(page, "read_invoice", { id })).toMatchObject({
    invoice: { version: 2, number: first.number, variableSymbol: "0000042" },
  });

  // Target by current invoice number, even when the pasted order differs.
  await page.getByRole("checkbox", { name: "Vybrat všechny faktury na stránce" }).click();
  await page
    .getByRole("group", { name: "Vybrané faktury" })
    .getByRole("button", { name: "Hromadné akce" })
    .click();
  await page.getByRole("menuitem", { name: "Číslo a VS" }).click();
  await dialog.getByText("Vložit z tabulky").click();
  const table = dialog.getByLabel("Současné číslo · nové číslo · VS");
  const fill = dialog.getByRole("button", { name: "Vyplnit pole" });
  await table.fill(first.number + ";20210021\nchybí;20210022");
  await fill.click();
  await expect(dialog.getByRole("alert")).toContainText("Řádek 2");
  await expect(table).toHaveAccessibleDescription(/Řádek 2/);
  await expect(dialog.getByRole("textbox", { name: "Číslo faktury " + first.number })).toHaveValue(
    first.number!
  );
  await table.fill(first.number + "\t20210021\n" + second.number + "\tFB20250001\t0000042");
  await fill.click();
  await check.click();
  await expect(dialog).toContainText("Stejný VS má nebo měla i jiná faktura");
  await expect(confirm).toBeEnabled();
  await confirm.click();
  await expect(dialog).toBeHidden();
  expect(await invoke(page, "read_invoice", { id })).toMatchObject({
    invoice: { version: 3, number: "20210021", variableSymbol: "0000042" },
  });
  expect(await invoke(page, "read_invoice", { id: second.id })).toMatchObject({
    invoice: { version: 2, number: "FB20250001", variableSymbol: "0000042" },
  });

  await page.setViewportSize({ width: 360, height: 780 });
  await expect(page.getByRole("table", { name: "Faktury" })).toBeHidden();
  await edit("20210021");
  await symbol.clear();
  await check.click();
  await expect(dialog).toContainText("Bez VS");
  expect(await dialog.evaluate((el) => el.scrollWidth)).toBeLessThanOrEqual(360);
  await confirm.click();
  await expect(dialog).toBeHidden();
  expect(await invoke(page, "read_invoice", { id })).toMatchObject({
    invoice: { version: 4, number: "20210021", variableSymbol: null },
  });
  expect(await invoke(page, "read_invoice", { id, version: first.version })).toMatchObject({
    invoice: first,
  });
  expect(await invoke(page, "list_invoice_payments", { id })).toMatchObject({
    items: [{ amountHalere: 5002, note: "Přijatá platba" }],
  });
});
