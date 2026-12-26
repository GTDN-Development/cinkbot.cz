import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { prepareInvoiceProfile } from "./invoice-profile.ts";
import { expectTools, invoke } from "./webmcp.ts";

test("historical account and signed rounding survive preview, correction and copying", async ({
  page,
}) => {
  test.setTimeout(60_000);
  await page.setExtraHTTPHeaders({ "x-test-client": "127.0.0.83" });
  const { path, id, invoice, bankAccount } = await prepareInvoiceProfile(page);
  const oldAccount = "111222/0800";
  const request = {
    id,
    requestId: randomUUID(),
    number: "ARCH-0009",
    source: "archivace",
    externalId: "archive-9",
    expectedGrossHalere: 14958,
    invoice: {
      ...invoice,
      supplier: {
        ...invoice.supplier,
        fields: { ...invoice.supplier.fields, bankAccount: oldAccount },
      },
      items: [
        ...invoice.items,
        {
          ...invoice.items[0],
          id: randomUUID(),
          name: "Zaokrouhlení",
          quantity: "1",
          priceHalere: -44,
        },
      ],
    },
  };
  expect(await invoke(page, "preview_invoice_import", request)).toMatchObject({
    number: request.number,
    totals: { grossHalere: 14958 },
    invoice: { supplier: { fields: { bankAccount: oldAccount } } },
  });
  expect(await invoke(page, "list_invoices")).toMatchObject({ total: 0 });
  expect(await invoke(page, "import_invoice", request)).toMatchObject({
    number: request.number,
    totals: { grossHalere: 14958 },
  });
  const detail = path + "/faktury/" + id;
  await page.goto(detail);
  await expect(page.getByText(oldAccount, { exact: true })).toBeVisible();
  await expect(page.getByText(/zatím nelze vystavit dobropis ani ji stornovat/)).toBeVisible();
  await page.getByRole("link", { name: "Upravit", exact: true }).click();
  const price = page.getByLabel("Cena za jednotku 2");
  await expect(price).toHaveValue("-0,44");
  await page.getByTitle("Změnit bankovní účet pro tuto fakturu").click();
  await expect(page.locator("#invoice-account")).toHaveValue(oldAccount);
  await expect(page.locator("#invoice-account-note")).toContainText("Původní účet");
  await price.fill("−150,02");
  const save = page.getByRole("button", { name: "Uložit změny", exact: true });
  await save.click();
  await expect(page.getByText(/Po odečtení slev/)).toBeVisible();
  await price.fill("−0,44");
  await page.getByLabel("Poznámka").fill("Historická oprava");
  const preview = page.waitForEvent("popup");
  const response = page.waitForResponse((r) => r.url().endsWith("/nahled"));
  await page.getByRole("button", { name: "Náhled", exact: true }).click();
  expect((await response).status()).toBe(200);
  await (await preview).close();
  await save.click();
  await expect(page).toHaveURL(detail);
  await expectTools(page, true);
  expect(await invoke(page, "read_invoice", { id })).toMatchObject({
    invoice: {
      version: 2,
      supplier: { fields: { bankAccount: oldAccount } },
      totals: { grossHalere: 14958 },
    },
  });
  expect(await invoke(page, "prepare_invoice")).toMatchObject({
    supplier: { fields: { bankAccount } },
  });
  await page.getByRole("link", { name: "Duplikovat", exact: true }).click();
  await expect(price).toHaveValue("-0,44");
  await expect(page.getByText("odstraňte záporné položky")).toBeVisible();
  await expect(page.getByText(bankAccount, { exact: true }).first()).toBeVisible();
  await page.getByRole("button", { name: "Uložit koncept", exact: true }).click();
  await expect(price).toHaveAttribute("aria-invalid", "true");
});

test("historical VAT rates remain available when correcting a line and adding a discount", async ({
  page,
}) => {
  test.setTimeout(60_000);
  await page.setExtraHTTPHeaders({ "x-test-client": "127.0.0.84" });
  const { path, id, invoice } = await prepareInvoiceProfile(page);
  const historical = {
    ...invoice,
    issueDate: "2022-10-01",
    taxDate: "2022-10-01",
    dueDate: "2022-10-15",
    supplier: {
      ...invoice.supplier,
      fields: { ...invoice.supplier.fields, vatStatus: "payer", dic: "CZ12345678" },
    },
    items: [{ ...invoice.items[0], quantity: "1", priceHalere: 10000, vatRate: 15 }],
  };
  expect(
    await invoke(page, "import_invoice", {
      id,
      requestId: randomUUID(),
      source: "archivace",
      externalId: "archive-vat",
      number: "ARCH-2022-15",
      invoice: historical,
    })
  ).toMatchObject({ version: 1, totals: { grossHalere: 11500 } });

  const detail = path + "/faktury/" + id;
  await page.goto(detail + "/upravit");
  await expectTools(page, true);
  const rate = page.getByLabel("DPH 1", { exact: true });
  await rate.selectOption({ label: "21 %" });
  await rate.selectOption({ label: "15 %" });
  await page.getByRole("button", { name: "Přidat položku", exact: true }).click();
  await page.getByLabel("Popis položky 2").fill("Sleva");
  const discount = page.getByLabel("Cena za jednotku 2");
  await discount.fill("-10");
  await expect(discount).toBeFocused();
  await expect(page.getByLabel("Popis položky 2")).toHaveValue("Sleva");
  await page.getByLabel("DPH 2", { exact: true }).selectOption({ label: "15 %" });
  await page.getByRole("button", { name: "Uložit změny", exact: true }).click();
  await expect(page).toHaveURL(detail);
  await expectTools(page, true);
  expect(await invoke(page, "read_invoice", { id })).toMatchObject({
    invoice: {
      version: 2,
      items: [{ vatRate: 15 }, { priceHalere: -1000, vatRate: 15 }],
      totals: { netHalere: 9000, vatHalere: 1350, grossHalere: 10350 },
    },
  });
});
