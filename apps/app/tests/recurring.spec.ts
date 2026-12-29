import { invoiceList } from "@cinkbot/core/invoice";
import { expect, test } from "@playwright/test";
import { prepareInvoiceProfile } from "./invoice-profile.ts";
import { messagesFor } from "./mailpit.ts";
import { expectTools, invoke } from "./webmcp.ts";

test.use({ extraHTTPHeaders: { "x-test-client": "127.0.0.83" } });

test("issues once today without email and preserves the invoice after template changes and deletion", async ({
  page,
}) => {
  test.setTimeout(60_000);
  const { path, customer, invoice, recipient } = await prepareInvoiceProfile(page);
  const list = path + "/faktury/pravidelne";
  const schedules = page
    .getByRole("navigation", { name: "Faktury" })
    .getByRole("link", { name: "Pravidelné faktury" });
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const link = (name: string) => page.getByRole("link", { name, exact: true });
  const name = page.getByLabel("Název šablony");
  const item = page.getByLabel("Popis položky 1");
  const buyer = page.getByRole("combobox", { name: "Odběratel", exact: true });
  const original = "Údržba dílny";
  const copy = "Pronájem strojů";

  await schedules.click();
  await expect(page).toHaveURL(list);
  await link("Nová pravidelná faktura").click();
  await expect(page).toHaveURL(list + "/nova");
  await name.fill(original);
  await buyer.click();
  await page.getByRole("combobox", { name: "Hledat odběratele" }).fill(customer.name);
  await page.getByRole("option", { name: customer.name }).click();
  await item.fill("Servis {rok}");
  await page.getByLabel("Cena za jednotku 1").fill("450,50");
  const preview = page.waitForResponse((response) =>
    response.url().endsWith(path + "/faktury/nahled")
  );
  const tab = page.waitForEvent("popup");
  await button("Náhled PDF").click();
  const pdf = await preview;
  expect(pdf.status()).toBe(200);
  expect((await pdf.body()).subarray(0, 5).toString()).toBe("%PDF-");
  await (await tab).close();
  expect(await invoke(page, "list_invoices")).toMatchObject({ total: 0 });
  expect(await invoke(page, "list_recurring_invoices")).toMatchObject({ total: 0 });
  await button("Vytvořit pravidelnou fakturu").click();
  await expect(page).toHaveURL(/\/pravidelne\/[\da-f-]+$/);
  const detail = page.url();
  await expect(page.getByRole("heading", { name: original, exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Faktury ze šablony" })).toBeVisible();
  await expectTools(page, true);
  const issued = invoiceList.parse(await invoke(page, "list_invoices"));
  expect(issued.total).toBe(1);
  const [first] = issued.items;
  expect(first).toMatchObject({
    number: expect.stringMatching(/^\d{4}-001$/),
    status: "issued",
    issueDate: invoice.issueDate,
    dueDate: invoice.dueDate,
    customer: { sourceId: customer.id },
    items: [{ name: "Servis " + invoice.issueDate.slice(0, 4), priceHalere: 45050 }],
    totals: { grossHalere: 45050 },
  });
  const invoicePath = path + "/faktury/" + first.id;
  await expect(link(first.number!)).toHaveAttribute("href", invoicePath);
  const title = page.getByRole("columnheader", { name: "První položka" });
  await title.getByRole("link").click();
  await expect(page).toHaveURL(detail + "?sort=description&direction=asc#faktury");
  await expect(title).toHaveAttribute("aria-sort", "ascending");

  await button("Pozastavit").click();
  await expect(page.getByText("Pozastavená", { exact: true })).toBeVisible();
  await page.reload();
  await expectTools(page, true);
  await button("Obnovit").click();
  await expect(button("Pozastavit")).toBeVisible();
  await link("Upravit").click();
  await expect(page).toHaveURL(detail + "/upravit");
  await item.fill("Rozšířený servis");
  await button("Uložit změny").click();
  await expect(page).toHaveURL(detail);
  await expect(link(first.number!)).toBeVisible();

  await link("Duplikovat").click();
  await expect(page).toHaveURL(detail + "/kopie");
  await expect(buyer).toContainText(customer.name);
  await expect(item).toHaveValue("Rozšířený servis");
  await name.fill(copy);
  // The profile's default due date is two weeks after today.
  await page.getByRole("textbox", { name: "Kdy začít" }).fill(invoice.dueDate);
  await button("Vytvořit pravidelnou fakturu").click();
  await expect(page.getByRole("heading", { name: copy, exact: true })).toBeVisible();
  await expect(link(first.number!)).toHaveCount(0);

  await schedules.click();
  await expect(link(copy)).toBeVisible();
  await expect(link(original)).toBeVisible();
  await page.getByRole("searchbox", { name: "Hledat pravidelnou fakturu" }).fill("údržba");
  await expect(link(copy)).toHaveCount(0);
  await link(original).click();
  await expect(page).toHaveURL(detail);
  await button("Smazat").click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Smazat šablonu" }).click();
  await expect(page).toHaveURL(list);
  await expect(link(copy)).toBeVisible();
  await expect(link(original)).toHaveCount(0);

  await page.goto(invoicePath);
  await expect(page.getByRole("heading", { name: "Faktura " + first.number })).toBeVisible();
  await expectTools(page, true);
  const remaining = invoiceList.parse(await invoke(page, "list_invoices"));
  expect(remaining.items).toEqual([first]);
  expect(await invoke(page, "list_invoice_emails", { id: first.id })).toEqual({ items: [] });
  expect(await messagesFor(page.request, recipient)).toEqual([]);
});

test("a future month-end schedule fits on a phone and does not issue early", async ({ page }) => {
  const { path, customer, invoice, id } = await prepareInvoiceProfile(page);
  const list = path + "/faktury/pravidelne";
  const name = "Servis a provoz webových stránek";
  const year = Number(invoice.issueDate.slice(0, 4)) + 1;
  expect(
    await invoke(page, "save_recurring_invoice", {
      id,
      version: 0,
      name,
      customerId: customer.id,
      items: invoice.items,
      note: "",
      orderNumber: "",
      previousMonthTax: false,
      dueDays: 7,
      bankAccountOverride: null,
      paymentMethod: "bank",
      unit: "months",
      every: 1,
      monthEnd: true,
      nextDate: year + "-01-15",
      endDate: year + "-03-31",
    })
  ).toMatchObject({ nextDate: year + "-01-31", status: "active" });
  const fits = async () =>
    expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto(list);
  await expect(page.getByRole("radio")).toHaveCount(12);
  await fits();
  await expect(page.getByRole("link", { name, exact: true })).toBeInViewport();
  await page.getByRole("link", { name: "Plánovaná fakturace" }).click();
  await expect(page.getByRole("heading", { name: /Plánovaná fakturace bez DPH/ })).toBeInViewport();
  const largerText = await page.addStyleTag({ content: "html { font-size: 125% }" });
  await page.getByText("Zobrazit čísla v tabulce").click();
  const forecast = page.getByRole("table", { name: "Plánovaná fakturace po měsících" });
  await expect(forecast.locator("tbody tr")).toHaveCount(12);
  // The invoice amounts should fit even when the table has its own scroll container.
  await expect
    .poll(() => forecast.evaluate((table) => table.clientWidth <= table.parentElement!.clientWidth))
    .toBe(true);
  await largerText.evaluate((style) => {
    style.parentNode?.removeChild(style);
  });
  await page.getByRole("link", { name, exact: true }).click();
  await expect(page.getByText("Z této šablony se zatím nevystavila žádná faktura.")).toBeVisible();
  await fits();
  await page.getByRole("link", { name: "Upravit", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "Další vystavení" })).toHaveValue(
    "31. 1. " + year
  );
  await expect(page.locator("time[datetime='" + year + "-03-31']")).toBeVisible();
  await fits();
  const days = page.getByRole("spinbutton", { name: "Splatnost ve dnech" });
  await expect(days).toHaveValue("7");
  await days.fill("366");
  await page.getByRole("button", { name: "Uložit změny" }).click();
  await expect(days).toHaveAccessibleDescription("Zadejte celý počet dní od 0 do 365.");
  await page.getByRole("button", { name: "Vybrat splatnost z nabídky" }).click();
  await page.getByRole("menuitemradio", { name: "14 dní" }).click();
  await expect(days).toHaveAccessibleDescription("Vychází na 14. 2. " + year);
  await page.getByLabel("Perioda", { exact: true }).selectOption("custom");
  await page.getByLabel("Jednotka opakování").selectOption("days");
  await page.getByLabel("Interval opakování").fill("10");
  await expect(page.locator("time[datetime='" + year + "-02-10']")).toBeVisible();
  await fits();
  await page.getByRole("button", { name: "Uložit změny" }).click();
  await expect(page).toHaveURL(list + "/" + id);
  await expectTools(page, true);
  expect(await invoke(page, "read_recurring_invoice", { id })).toMatchObject({
    interval: { unit: "days", every: 10, monthEnd: false },
    dueDays: 14,
  });
  expect(await invoke(page, "list_invoices")).toMatchObject({ total: 0 });
});
