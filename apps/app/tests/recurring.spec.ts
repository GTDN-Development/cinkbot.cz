import { randomUUID } from "node:crypto";
import { customerRecord } from "@cinkbot/core/directory";
import { invoiceList } from "@cinkbot/core/invoice";
import { billingProfile } from "@cinkbot/core/supplier";
import { expect, test, type Page } from "@playwright/test";
import { prepareInvoiceProfile } from "./invoice-profile.ts";
import { messagesFor } from "./mailpit.ts";
import { expectTools, invoke } from "./webmcp.ts";

test.use({ extraHTTPHeaders: { "x-test-client": "127.0.0.83" } });

const delivery = (page: Page) => page.getByRole("switch", { name: "Odesílat PDF e-mailem" });

async function selectCustomer(page: Page, name: string) {
  await page.getByRole("combobox", { name: "Odběratel", exact: true }).click();
  await page.getByRole("combobox", { name: "Hledat odběratele" }).fill(name);
  await page.getByRole("option", { name }).click();
}

async function fillTemplate(page: Page, customer: string, name: string) {
  await page.getByLabel("Název šablony").fill(name);
  await selectCustomer(page, customer);
  await page.getByLabel("Popis položky 1").fill("Servis {rok}");
  await page.getByLabel("Cena za jednotku 1").fill("450,50");
}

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
  await fillTemplate(page, customer.name, original);
  await expect(delivery(page)).toBeChecked();
  await delivery(page).click();
  await expect(page.getByLabel("Čas odeslání")).toHaveCount(0);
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
  await expect(delivery(page)).not.toBeChecked();
  await item.fill("Rozšířený servis");
  await button("Uložit změny").click();
  await expect(page).toHaveURL(detail);
  await expect(link(first.number!)).toBeVisible();

  await link("Duplikovat").click();
  await expect(page).toHaveURL(detail + "/kopie");
  await expect(delivery(page)).not.toBeChecked();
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
  await expect(delivery(page)).not.toBeChecked();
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
    sendTime: null,
  });
  expect(await invoke(page, "list_invoices")).toMatchObject({ total: 0 });

  const profile = billingProfile.parse(await invoke(page, "read_billing_profile"));
  expect(
    await invoke(page, "update_billing_profile", {
      version: profile.version,
      changes: { email: "" },
    })
  ).toMatchObject({ email: "" });
  await page.goto(list + "/nova");
  await expectTools(page, true);
  await expect(delivery(page)).toBeDisabled();
  await expect(delivery(page)).not.toBeChecked();
  await expect(delivery(page)).toHaveAccessibleDescription(/Doplňte e-mail pro odpovědi/);
  await expect(page.getByRole("button", { name: "Vytvořit pravidelnou fakturu" })).toBeEnabled();
  await fits();
});

test("confirms immediate delivery, queues one PDF and keeps email off on copies", async ({
  page,
}) => {
  test.setTimeout(60_000);
  const { path, customer, recipient, replyTo } = await prepareInvoiceProfile(page);
  const list = path + "/faktury/pravidelne";
  const name = "Pravidelný servis s PDF";
  const time = page.getByLabel("Čas odeslání");
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await page.goto(list + "/nova");
  await expectTools(page, true);
  await fillTemplate(page, customer.name, name);
  await expect(delivery(page)).toBeChecked();
  await expect(time).toHaveValue("08:00");
  await expect(time).toHaveAccessibleDescription("Praha");
  await expect(
    page.getByRole("complementary", { name: "Souhrn pravidelné faktury" })
  ).toContainText(recipient);
  await time.fill("");
  await page.getByRole("button", { name: /Vystavit a odeslat PDF|Naplánovat odesílání/ }).click();
  await expect(time).toHaveAttribute("aria-invalid", "true");
  await time.fill("00:00"); // Already due regardless of the current Prague hour.
  await button("Vystavit a odeslat PDF").click();
  const confirm = page.getByRole("alertdialog", { name: "Vystavit a odeslat fakturu hned?" });
  await expect(confirm).toContainText(recipient);
  await confirm.getByRole("button", { name: "Zrušit" }).click();
  await expect(confirm).toBeHidden();
  expect(await invoke(page, "list_invoices")).toMatchObject({ total: 0 });
  expect(await invoke(page, "list_recurring_invoices")).toMatchObject({ total: 0 });
  await button("Vystavit a odeslat PDF").click();
  await confirm.getByRole("button", { name: "Vystavit a odeslat", exact: true }).click();
  await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
  await expect(page.getByText(recipient, { exact: true })).toBeVisible();
  const issued = invoiceList.parse(await invoke(page, "list_invoices"));
  expect(issued.total).toBe(1);
  const [first] = issued.items;
  // The isolated browser suite delivers only to Mailpit.
  const messages = () => messagesFor(page.request, recipient);
  await expect.poll(async () => (await messages()).length, { timeout: 20_000 }).toBe(1);
  const [message] = await messages();
  const mail = await (await page.request.get(message.url)).json();
  expect(mail).toMatchObject({
    To: [{ Address: recipient }],
    ReplyTo: [{ Address: replyTo }],
    Attachments: [{ ContentType: "application/pdf", FileName: "faktura-" + first.number + ".pdf" }],
  });
  const attachment = await page.request.get(message.url + "/part/" + mail.Attachments[0].PartID);
  expect((await attachment.body()).subarray(0, 5).toString()).toBe("%PDF-");
  expect(await invoke(page, "list_invoice_emails", { id: first.id })).toMatchObject({
    items: [{ recipient, replyTo, subject: mail.Subject }],
  });
  await page.getByRole("link", { name: "Duplikovat" }).click();
  await expect(delivery(page)).not.toBeChecked();
  await expect(time).toHaveCount(0);
  expect(await messages()).toHaveLength(1);
});

test("reviews the current recipient when scheduling, changing contacts and resuming on mobile", async ({
  page,
}) => {
  test.setTimeout(60_000);
  // Keep this signup independent of the other templates' registration limit.
  await page.setExtraHTTPHeaders({ "x-test-client": "127.0.0.198" });
  const { path, customer, invoice, recipient } = await prepareInvoiceProfile(page);
  const list = path + "/faktury/pravidelne";
  const name = "Dlouhodobá správa";
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const { archived: _, ...original } = customer;
  const alternate = customerRecord.parse(
    await invoke(page, "create_customer", {
      name: "Druhý odběratel",
      email: "alternate-" + randomUUID() + "@example.test",
    })
  );
  expect(await invoke(page, "update_customer", { ...original, email: "" })).toMatchObject({
    email: "",
  });
  await page.setViewportSize({ width: 320, height: 740 });
  await page.goto(list + "/nova");
  await expectTools(page, true);
  await fillTemplate(page, customer.name, name);
  await page.getByRole("textbox", { name: "Kdy začít" }).fill(invoice.dueDate);
  await expect(delivery(page)).not.toBeChecked();
  await expect(delivery(page)).toHaveAccessibleDescription(/Odběratel nemá e-mail/);
  await button("Doplnit e-mail").click();
  const edit = page.getByRole("dialog", { name: "Upravit kontakt" });
  await edit.getByLabel("Kontaktní e-mail").fill(recipient);
  await edit.getByRole("button", { name: "Uložit změny" }).click();
  await expect(edit).toBeHidden();
  await expect(delivery(page)).toBeChecked();
  await page.getByLabel("Čas odeslání").fill("14:35");
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  const saved = customerRecord.parse(await invoke(page, "get_customer", { id: customer.id }));
  expect(saved).toMatchObject({ email: recipient, note: customer.note });
  const replacement = "updated-" + randomUUID() + "@example.test";
  expect(
    await invoke(page, "update_customer", {
      ...original,
      version: saved.version,
      email: replacement,
    })
  ).toMatchObject({ email: replacement });
  await button("Naplánovat odesílání").click();
  await expect(page.getByText(/E-mail odběratele se změnil/)).toBeVisible();
  expect(await invoke(page, "list_recurring_invoices")).toMatchObject({ total: 0 });
  await selectCustomer(page, customer.name);
  await expect(
    page.getByRole("complementary", { name: "Souhrn pravidelné faktury" })
  ).toContainText(replacement);
  await button("Naplánovat odesílání").click();
  await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
  await expect(page.getByText(replacement, { exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Upravit", exact: true }).click();
  await expect(page.getByLabel("Čas odeslání")).toHaveValue("14:35");
  await selectCustomer(page, alternate.name);
  await button("Uložit a odesílat PDF").click();
  const confirm = page.getByRole("alertdialog", { name: "Změnit příjemce faktur?" });
  await expect(confirm).toContainText(alternate.email);
  await confirm.getByRole("button", { name: "Uložit nového příjemce" }).click();
  await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
  await expect(page.getByText(alternate.email, { exact: true })).toBeVisible();
  await button("Pozastavit").click();
  await expect(button("Obnovit odesílání")).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await button("Obnovit odesílání").click();
  await expect(button("Pozastavit")).toBeVisible();
  expect(await invoke(page, "list_invoices")).toMatchObject({ total: 0 });
  await page.goto(list);
  await expect(page.getByText("PDF v 14:35", { exact: true })).toBeVisible();
  expect(await messagesFor(page.request, alternate.email)).toEqual([]);
});
