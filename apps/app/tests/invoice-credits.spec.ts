import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { strFromU8, unzipSync } from "fflate";
import { invoiceEmailForm } from "@cinkbot/core/invoice-email";
import { messagesFor } from "./mailpit.ts";
import { invoiceInput, invoiceDetail, invoiceRecord, invoiceExport } from "@cinkbot/core/invoice";
import { prepareInvoiceProfile } from "./invoice-profile.ts";
import { invoke, expectTools } from "./webmcp.ts";

test.use({ extraHTTPHeaders: { "x-test-client": "127.0.0.81" } });

test("credits a paid invoice on mobile, downloads the linked document and records the real refund separately", async ({
  page,
}) => {
  test.setTimeout(60_000);
  const { path, id, invoice } = await prepareInvoiceProfile(page);
  const issued = invoiceRecord.parse(
    await invoke(page, "issue_invoice", { id, version: 0, invoice, requestId: randomUUID() })
  );
  expect(issued.totals.grossHalere).toBe(15002);
  await invoke(page, "record_invoice_payment", {
    id,
    version: 1,
    paymentVersion: 0,
    requestId: randomUUID(),
    amountHalere: 15002,
    paidOn: issued.issueDate,
    method: "bank",
  });
  const url = path + "/faktury/" + id;
  await page.setViewportSize({ width: 375, height: 720 });
  await page.goto(url);
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await button("Stornovat").click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await button("Vystavit storno").click();
  await expect(dialog.getByText("Doplňte důvod opravy.")).toBeVisible();
  await dialog.locator("#credit-reason").fill("Sleva po reklamaci");
  const amount = dialog.locator("input[id^=credit-line-]");
  await amount.fill("151");
  await expect(dialog.getByText(/Zbývá jen/)).toBeVisible();
  await amount.fill("50,02");
  expect(await dialog.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  await button("Vystavit storno").click();
  await expect(page.getByRole("heading", { name: /^Storno faktura .*002$/ })).toBeVisible();
  const creditLine = page.getByRole("list", { name: "Položky faktury" }).getByRole("listitem");
  await expect(creditLine).toContainText("-50,02 Kč");
  await expect(creditLine).not.toContainText("Cena za jednotku");
  await expect(page.getByText("Sleva po reklamaci", { exact: true })).toBeVisible();
  await expect(button("Zapsat úhradu")).toHaveCount(0);
  await expect(button("Stornovat")).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Upravit", exact: true })).toHaveCount(0);
  const download = page.waitForEvent("download");
  await button("Stáhnout PDF").click();
  expect((await download).suggestedFilename()).toMatch(/^storno-.*002\.pdf$/);
  await page.getByRole("link", { name: "Faktura " + issued.number, exact: true }).click();
  await expect(page).toHaveURL(url);
  const payments = page.getByRole("region", { name: "Úhrady" });
  await expect(payments).toContainText("K vrácení");
  await expect(payments).toContainText("50,02");
  await button("Zapsat vratku").click();
  await expect(dialog.getByLabel("Vrácená částka")).toHaveValue("50,02");
  await button("Uložit vratku").click();
  await expect(dialog).toBeHidden();
  await expect(button("Zapsat vratku")).toHaveCount(0);
  await expectTools(page, true);
  const detail = invoiceDetail.parse(await invoke(page, "read_invoice", { id }));
  expect(detail.invoice).toEqual(issued);
  expect(detail.credits).toHaveLength(1);
  expect(detail.settlement).toMatchObject({
    status: "paid",
    creditedHalere: 5002,
    paidHalere: 10000,
    paymentVersion: 3,
  });
  const final = invoiceRecord.parse(
    await invoke(page, "issue_credit_note", {
      id,
      version: 1,
      paymentVersion: 3,
      requestId: randomUUID(),
      reason: "Vrácení zbývající části",
      issueDate: issued.issueDate,
      taxDate: "",
      lines: [{ id: invoice.items[0].id, netHalere: 10000 }],
    })
  );
  expect(final.credit?.originalId).toBe(id);
  await page.reload();
  await expect(button("Stornovat")).toHaveCount(0);
  await expect(page.getByRole("link", { name: /Storno faktura .*00[23]/ })).toHaveCount(2);
  await expect(payments).toContainText("K vrácení");
  await page.goto(path);
  const refunds = page.getByRole("region", { name: "Přeplatky k vrácení" });
  await expect(refunds).toContainText(/100\sKč/);
  await button("Zapsat vratku k faktuře " + issued.number).click();
  await expect(dialog.getByLabel("Vrácená částka")).toHaveValue("100");
  await expect(page).toHaveURL(path);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await page.goto(path + "/faktury");
  await button("Akce pro " + issued.number).click();
  await page.getByRole("menuitem", { name: "Zapsat vratku" }).click();
  await expect(dialog.getByLabel("Vrácená částka")).toHaveValue("100");
  await expect(page).toHaveURL(path + "/faktury");
  await button("Uložit vratku").click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText("Stornováno", { exact: true })).toBeVisible();
  await page.keyboard.press("Control+k");
  const search = dialog.getByRole("searchbox");
  await search.fill(issued.number!);
  await expect(dialog.getByRole("link", { name: /Storno faktura/ })).toHaveCount(2);
  await expect(dialog.getByRole("link").first()).toHaveAttribute("href", url);
  await search.press("Enter");
  await expect(page).toHaveURL(url);
  await page.goto(path);
  await expect(page.getByRole("heading", { name: "Splatnosti" })).toBeVisible();
  await expect(refunds).toHaveCount(0);
});

test("the VAT credit agrees with the exported invoice, CSV, ISDOC and mailed PDF", async ({
  page,
}) => {
  test.setTimeout(60_000);
  const { path, invoice, id, recipient } = await prepareInvoiceProfile(page);
  await page.goto(path + "/nastaveni/fakturacni-udaje");
  await expectTools(page, true);
  await page.getByRole("radio", { name: /^Plátce DPH/ }).click();
  await page.getByLabel("DIČ", { exact: true }).fill("CZ12345678");
  await page.getByRole("button", { name: "Uložit fakturační profil" }).click();
  await expect(page.getByRole("status")).toContainText("Uloženo v");
  const supplier = invoiceInput.parse(await invoke(page, "prepare_invoice"));
  const line = { ...invoice.items[0], quantity: "1", priceHalere: 10000, vatRate: 21 };
  const source = invoiceRecord.parse(
    await invoke(page, "issue_invoice", {
      id,
      version: 0,
      requestId: randomUUID(),
      invoice: {
        ...supplier,
        customer: invoice.customer,
        paymentMethod: "cash",
        note: "Vzor pro zkoušku importu. Nehraďte.",
        items: [
          line,
          { ...line, id: randomUUID(), name: "Materiál", priceHalere: 20000, vatRate: 12 },
        ],
      },
    })
  );
  expect(source.totals.grossHalere).toBe(34500);
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto(path + "/faktury/" + id);
  const lines = page.getByRole("list", { name: "Položky faktury" }).getByRole("listitem");
  await expect(page.getByText("Částky bez DPH", { exact: true })).toBeVisible();
  await expect(lines.first()).toContainText("DPH 21 %");
  await expect(lines.last()).toContainText("DPH 12 %");
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.getByRole("button", { name: "Vystavit dobropis", exact: true }).click();
  const dialog = page.getByRole("dialog");
  const date = dialog.getByRole("textbox", { name: "Datum vystavení" });
  const tax = dialog.getByRole("textbox", { name: "DUZP opravy" });
  await date.fill("20. 2. 2024");
  await expect(tax).toHaveValue("20. 2. 2024");
  await tax.fill("2. 2. 2024");
  await date.focus();
  await date.evaluate((n: HTMLInputElement) => n.setSelectionRange(0, 2));
  await date.pressSequentially("21");
  await expect(date).toHaveValue("21. 2. 2024");
  await expect(tax).toHaveValue("2. 2. 2024");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await page.getByRole("button", { name: "Vystavit dobropis", exact: true }).click();
  await expect(tax).toHaveValue(await date.inputValue());
  await dialog.locator("#credit-reason").fill("Reklamace části zakázky");
  await expect(dialog.getByText("Celá faktura")).toBeVisible();
  await expect(dialog).toContainText("-345 Kč");
  await dialog.getByRole("button", { name: /Upravit částky/ }).click();
  await dialog.getByRole("button", { name: "Vynulovat vše" }).click();
  const amounts = dialog.locator("input[id^=credit-line-]");
  await expect(amounts.first()).toHaveValue("0");
  await amounts.first().fill("50");
  await amounts.last().fill("25");
  await dialog.getByRole("button", { name: /Skrýt rozpis/ }).click();
  await expect(dialog.getByText("Částečná oprava")).toBeVisible();
  await expect(dialog).toContainText("-88,50 Kč");
  await dialog.getByRole("button", { name: "Vystavit dobropis" }).click();
  await expect(page.getByRole("heading", { name: /^Opravný daňový doklad .*002$/ })).toBeVisible();
  await expectTools(page, true);
  const period = { from: source.issueDate, to: source.issueDate };
  const result = invoiceExport.parse(await invoke(page, "export_invoices", period));
  expect(result.grossHalere).toBe("25650");
  const [original, credit] = result.items;
  expect(original.settlement.outstandingHalere).toBe(25650);
  expect(credit.credit?.originalNumber).toBe(original.number);
  expect(credit.totals).toEqual({ netHalere: -7500, vatHalere: -1350, grossHalere: -8850 });
  const response = await page.request.post(path + "/faktury/export?format=bundle", {
    headers: { origin: new URL(page.url()).origin },
    data: { ...period, snapshot: result.snapshot },
  });
  expect(response.status()).toBe(200);
  const files = unzipSync(await response.body());
  const name = "002-dobropis-" + credit.number + "-v1";
  expect(strFromU8(files["PDF/" + name + ".pdf"].slice(0, 5))).toBe("%PDF-");
  const xml = strFromU8(files["ISDOC/" + name + ".isdoc"]);
  expect(xml).toContain("<DocumentType>2</DocumentType>");
  expect(xml).toContain("<PayableAmount>88.50</PayableAmount>");
  expect(xml).not.toContain("<PaymentMeans>");
  const invoiceXml = strFromU8(files["ISDOC/001-faktura-" + source.number + "-v1.isdoc"]);
  const uuid = invoiceXml.match(/<UUID>[^<]+<\/UUID>/)?.[0];
  expect(uuid).toBeTruthy();
  expect(xml).toContain(uuid);
  const csv = strFromU8(files["prehled.csv"]);
  expect(csv).toContain('"-75,00";"-13,50";"-88,50"');
  expect(csv).toContain(
    '"Opravný daňový doklad";"' + source.number + '";"1";"Reklamace části zakázky"'
  );

  const { fromAddress, ...form } = invoiceEmailForm.parse(
    await invoke(page, "prepare_invoice_email", { id: credit.id })
  );
  expect(form.message).toContain(source.number);
  const delivery = await invoke(page, "send_invoice_email", {
    ...form,
    id: credit.id,
    requestId: randomUUID(),
    expectedFromAddress: fromAddress,
  });
  expect(delivery).toMatchObject({ status: "queued" });
  const messages = () => messagesFor(page.request, recipient);
  await expect.poll(async () => (await messages()).length, { timeout: 15000 }).toBe(1);
  const mail = await (await page.request.get((await messages())[0].url)).json();
  expect(mail.Attachments[0].FileName).toEqual("dobropis-" + credit.number + ".pdf");
  await page.keyboard.press("Control+k");
  const search = page.getByRole("dialog", { name: "Hledat v aplikaci" });
  const field = search.getByRole("searchbox");
  await field.fill(credit.number!);
  await expect(search.getByRole("link").first()).toContainText(
    "Opravný daňový doklad " + credit.number
  );
  await field.fill(source.number!);
  // Enter before the debounce timer finishes must use the new query's exact invoice.
  await field.press("Enter");
  await expect(page).toHaveURL(path + "/faktury/" + id);
});
