import { once } from "node:events";
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { buffer, text } from "node:stream/consumers";
import { expect, test } from "@playwright/test";
import { invoiceExport, invoiceRecord } from "@cinkbot/core/invoice";
import { unzipSync, strFromU8 } from "fflate";
import { periodDates } from "../src/lib/invoices/export.ts";
import { host, localApp } from "./local-app.ts";
import { prepareInvoiceProfile } from "./invoice-profile.ts";
import { expectTools, installToolManager, invoke } from "./webmcp.ts";

test.use({ extraHTTPHeaders: { "x-test-client": "127.0.0.54" } });

test("accounting periods include their last day when crossing a year or leap day", () => {
  expect(periodDates("previousQuarter", "2024-01-03")).toEqual({
    from: "2023-10-01",
    to: "2023-12-31",
  });
  expect(periodDates("previousMonth", "2024-03-31")).toEqual({
    from: "2024-02-01",
    to: "2024-02-29",
  });
});

test("export an accounting bundle and a filtered CSV without changing any invoices", async ({
  page,
}) => {
  test.setTimeout(60_000);
  const { id, path, invoice, customer, bankAccount } = await prepareInvoiceProfile(page);
  const issued = invoiceRecord.parse(
    await invoke(page, "issue_invoice", {
      id,
      invoice,
      version: 0,
      requestId: randomUUID(),
    })
  );
  const trigger = page.getByRole("button", { name: "Exportovat faktury" });
  await trigger.click();
  const dialog = page.getByRole("dialog", { name: "Export faktur" });
  const button = dialog.getByRole("button", { name: "Stáhnout ZIP" });
  const summary = dialog.getByRole("status");
  await expect(summary).toContainText("1 faktura");
  await expect(summary).toContainText("150,02 Kč");
  await expect(dialog.getByRole("textbox", { name: "Datum od" })).toHaveCount(0);
  await expect(button).toBeEnabled();
  await dialog.getByLabel("Období", { exact: true }).selectOption("previousMonth");
  await expect(summary).toContainText("žádná vystavená faktura");
  await expect(button).toBeDisabled();
  await dialog.getByLabel("Období", { exact: true }).selectOption("month");
  await dialog.getByLabel("Podle data").selectOption("tax");
  await expect(dialog).toContainText("U faktur bez DUZP");
  await expect(button).toBeEnabled();

  // A payment recorded in another tab must invalidate the preview, even
  // though the number of invoices and their gross total stay the same.
  const second = await page.context().newPage();
  await installToolManager(second);
  await second.goto(path + "/faktury");
  await expectTools(second, true);
  expect(
    await invoke(second, "record_invoice_payment", {
      id,
      version: issued.version,
      paymentVersion: 0,
      requestId: randomUUID(),
      amountHalere: 5002,
      paidOn: issued.issueDate,
      method: "bank",
      note: "Interní záznam",
    })
  ).toMatchObject({ amountHalere: 5002 });
  await second.close();
  await button.click();
  await expect(dialog.getByRole("alert")).toContainText("Zkontrolujte nový souhrn");
  await expect(button).toBeEnabled();
  const download = page.waitForEvent("download");
  await button.click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^cinkbot-podklady-.*\.zip$/);
  const zipped = await buffer(await file.createReadStream());
  const files = unzipSync(zipped);
  const name = "001-faktura-" + issued.number + "-v1";
  expect(Object.keys(files).sort()).toEqual([
    "ISDOC/" + name + ".isdoc",
    "PDF/" + name + ".pdf",
    "prehled.csv",
  ]);
  expect(strFromU8(files["PDF/" + name + ".pdf"]!.slice(0, 5))).toBe("%PDF-");
  const xml = strFromU8(files["ISDOC/" + name + ".isdoc"]!);
  expect(xml).toContain("<ID>" + issued.number + "</ID>");
  expect(xml).toContain("<PayableAmount>150.02</PayableAmount>");
  expect(xml).toContain(customer.name);
  expect(xml).not.toContain(customer.note);
  const csv = Buffer.from(files["prehled.csv"]!).toString("utf8");
  expect(csv).toContain('\uFEFF"Číslo faktury";');
  expect(csv).toContain('"150,02"');
  expect(csv).toContain(bankAccount);
  expect(csv).toContain('"50,02";"100,00"');
  expect(csv).not.toContain("Interní záznam");
  expect(csv).not.toContain(customer.note);
  await expect(dialog).toBeHidden();

  await page.setViewportSize({ width: 360, height: 780 });
  await page.goto(path + "/faktury?search=sici&status=unpaid");
  await expectTools(page, true);
  await trigger.click();
  await expect(summary).toContainText("1 faktura");
  await expect(dialog).toContainText("Hledaný výraz „sici“");
  await expect(dialog.getByLabel("Stav faktur")).toHaveValue("unpaid");
  expect(await dialog.evaluate((el) => el.scrollWidth)).toBeLessThanOrEqual(360);
  await dialog.getByLabel("Období", { exact: true }).selectOption("custom");
  await dialog.getByRole("button", { name: "Vybrat datum od", exact: true }).click();
  await expect(page.getByRole("button", { name: "Další měsíc" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeVisible();
  await dialog.getByLabel("Formát", { exact: true }).selectOption("csv");
  const csvButton = dialog.getByRole("button", { name: "Stáhnout CSV" });
  const from = dialog.getByRole("textbox", { name: "Datum od", exact: true });
  await from.clear();
  await from.fill("1. 1. 2999");
  await expect(dialog.getByRole("alert")).toContainText("Konec období");
  await expect(csvButton).toBeDisabled();
  await dialog.getByLabel("Období", { exact: true }).selectOption("year");
  await expect(from).toHaveCount(0);
  await expect(summary).toContainText("1 faktura");
  const csvFile = page.waitForEvent("download");
  await csvButton.click();
  const standard = await csvFile;
  expect(standard.suggestedFilename()).toMatch(/\.csv$/);
  expect(await text(await standard.createReadStream())).toContain('"150.02"');
  expect(await invoke(page, "read_invoice", { id })).toMatchObject({ invoice: issued });
});

test("a complete export spans multiple pages and refuses an oversized PDF batch", async ({
  page,
}) => {
  test.setTimeout(60_000);
  const { invoice, path } = await prepareInvoiceProfile(page);
  const numbers = [];
  for (let i = 0; i < 101; i++) {
    const issued = invoiceRecord.parse(
      await invoke(page, "issue_invoice", {
        id: randomUUID(),
        version: 0,
        invoice,
        requestId: randomUUID(),
      })
    );
    numbers.push(issued.number!);
  }
  await page.getByRole("button", { name: "Exportovat faktury" }).click();
  const dialog = page.getByRole("dialog", { name: "Export faktur" });
  await expect(dialog.getByRole("status")).toContainText("101 faktur");
  await expect(dialog.getByRole("alert")).toContainText("nejvýše 100 faktur");
  const button = dialog.getByRole("button", { name: "Stáhnout ZIP" });
  await expect(button).toBeDisabled();

  const from = invoice.issueDate;
  const { snapshot } = invoiceExport.parse(
    await invoke(page, "export_invoices", { from, to: from, limit: 1 })
  );
  const tooLarge = await page.request.post(path + "/faktury/export?format=pdf", {
    headers: { origin: new URL(page.url()).origin },
    data: { from, to: from, snapshot },
  });
  expect(tooLarge.status()).toBe(413);
  expect(await tooLarge.json()).toMatchObject({ error: { code: "too_large" } });

  await dialog.getByLabel("Formát", { exact: true }).selectOption("isdoc");
  const download = page.waitForEvent("download");
  await button.click();
  const file = await download;
  const entries = unzipSync(await buffer(await file.createReadStream()));
  expect(Object.keys(entries)).toHaveLength(numbers.length);
  for (const [index, number] of numbers.entries()) {
    const name = String(index + 1).padStart(3, "0") + "-faktura-" + number + "-v1.isdoc";
    expect(strFromU8(entries[name]!)).toContain("<ID>" + number + "</ID>");
  }
});

test("a payment during PDF rendering invalidates a filtered export", async ({ page }) => {
  await page.setExtraHTTPHeaders({ "x-test-client": "127.0.5.248" });
  const { path, id, invoice } = await prepareInvoiceProfile(page);
  const issued = invoiceRecord.parse(
    await invoke(page, "issue_invoice", { id, version: 0, requestId: randomUUID(), invoice })
  );
  const selection = { from: issued.issueDate, to: issued.issueDate, status: "unpaid" };
  const { snapshot, total } = invoiceExport.parse(await invoke(page, "export_invoices", selection));
  expect(total).toBe(1);

  // Hold the renderer after the server has read the reviewed selection.
  // No sleeps and no assumptions about how long a real PDF takes to render.
  const rendering = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  await using renderer = createServer(async (request, response) => {
    request.resume();
    rendering.resolve();
    await release.promise;
    response.setHeader("Content-Type", "application/pdf");
    response.end("%PDF-1.7\n%%EOF");
  });
  renderer.listen(0, host);
  await once(renderer, "listening");
  const address = renderer.address();
  if (!address || typeof address === "string") throw new Error("Missing renderer address");
  await using app = await localApp({
    env: { GOTENBERG_URL: "http://" + host + ":" + address.port },
  });
  const download = page.request.post(app.origin + path + "/faktury/export?format=pdf", {
    headers: { origin: app.origin },
    data: { ...selection, snapshot },
  });
  try {
    await Promise.race([
      rendering.promise,
      download.then((r) => {
        throw new Error("Unexpected early export response " + r.status());
      }),
    ]);
    expect(
      await invoke(page, "record_invoice_payment", {
        id,
        version: issued.version,
        paymentVersion: 0,
        requestId: randomUUID(),
        amountHalere: issued.totals.grossHalere,
        paidOn: issued.issueDate,
        method: "bank",
      })
    ).toMatchObject({ amountHalere: issued.totals.grossHalere });
  } finally {
    release.resolve();
  }
  const response = await download;
  expect(response.status()).toBe(409);
  expect(await response.json()).toMatchObject({ error: { code: "conflict" } });
});
