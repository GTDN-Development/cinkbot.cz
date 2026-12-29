import { catalogRecord, customerRecord } from "@cinkbot/core/directory";
import { invoiceRecord } from "@cinkbot/core/invoice";
import { paletteKeys } from "@cinkbot/core/profile-colors";
import { randomUUID } from "node:crypto";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { register } from "./auth.ts";
import { prepareInvoiceProfile } from "./invoice-profile.ts";
import { messagesFor } from "./mailpit.ts";
import { currentProfile } from "./profile.ts";
import { expectTools, installToolManager, invoke } from "./webmcp.ts";

test.use({
  serviceWorkers: "block",
  actionTimeout: 8000,
  extraHTTPHeaders: { "x-test-client": "127.0.0.8" },
});

async function expectPdfDownload(link: Locator, version: number) {
  await expect(link).toHaveAttribute(
    "href",
    new RegExp("/pdf\\?download=1&version=" + version + "$")
  );
  await expect(link).toHaveAttribute("download");
}

async function begin(page: Page, { clearEmail = false } = {}) {
  await installToolManager(page);
  await page.goto("/registrace");
  await register(page, "Lenka Příkladová", `invoices-${randomUUID()}@example.test`);
  await page.getByRole("button", { name: "Pokračovat" }).click();
  await page.getByLabel("IČO", { exact: true }).fill("12345678");
  await page.getByLabel("Ulice a číslo").fill("Testovací 7");
  await page.getByLabel("PSČ").fill("301 00");
  await page.getByLabel("Obec").fill("Plzeň");
  if (clearEmail) await page.getByLabel("E-mail na faktuře").clear();
  await page.getByRole("button", { name: "Pokračovat" }).click();
  await page.getByRole("button", { name: "Uložit bez účtu" }).click();
  await expect(page.getByRole("heading", { name: "Přehled", exact: true })).toBeVisible();
  const { path } = await currentProfile(page);
  await page.goto(path + "/faktury");
  await page.getByRole("link", { name: "Nová faktura" }).click();
  await expect(page).toHaveURL(path + "/faktury/nova");
  await expectTools(page, true);
  return path + "/faktury";
}

test("preview, explicitly save, issue, download, duplicate and delete without changing the original", async ({
  page,
}) => {
  test.setTimeout(60_000);
  const list = await begin(page);
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const modal = page.getByRole("alertdialog");
  await button("Vystavit fakturu").click();
  await expect(page.getByRole("combobox", { name: "Odběratel" })).toHaveAttribute(
    "aria-invalid",
    "true"
  );
  await button("Nový odběratel").click();
  const sheet = page.getByRole("dialog", { name: "Nový odběratel" });
  const name = sheet.getByLabel("Jméno nebo název firmy");
  await sheet.getByLabel("IČO", { exact: true }).fill("00123456");
  await sheet.getByRole("button", { name: "Načíst z ARESu" }).click();
  await expect(name).toHaveValue("Zkušební dílna");
  await expect(sheet.getByLabel("Ulice a číslo")).toHaveValue("Jarní 12");
  await expect(sheet.getByLabel("PSČ")).toHaveValue("60200");
  await expect(sheet.getByLabel("Obec")).toHaveValue("Brno");
  await expect(page.getByRole("dialog", { name: "Údaje z ARESu" })).toHaveCount(0);
  await name.fill("Dílna Žluťoučký kůň");
  await sheet.getByLabel("Obec").fill("Kladno");
  await sheet.getByRole("button", { name: "Použít na faktuře" }).click();
  await expect(page.getByRole("combobox", { name: "Odběratel" })).toContainText("Dílna");
  await page.getByLabel("Způsob úhrady").selectOption("cash");
  await page.getByLabel("Popis položky 1").fill("Přednáška");
  await page.getByLabel("Počet 1").fill("1,5");
  await page.getByLabel("Cena za jednotku 1").fill("200,50");
  await expect(page.getByRole("complementary", { name: "Souhrn faktury" })).toContainText(
    "300,75 Kč"
  );
  await page.getByRole("main").getByRole("link", { name: "Faktury", exact: true }).click();
  await modal.getByRole("button", { name: "Zůstat" }).click();
  const response = page.waitForResponse((r) => r.url().endsWith("/nahled"));
  const preview = page.waitForEvent("popup");
  await button("Náhled").click();
  const result = await response;
  expect(result.status()).toBe(200);
  expect((await result.body()).subarray(0, 5).toString()).toBe("%PDF-");
  await (await preview).close();
  expect(await invoke(page, "list_invoices")).toMatchObject({ total: 0 });
  await button("Uložit koncept").click();
  await expect(page).toHaveURL(/\/faktury\/[\da-f-]+\/upravit$/);
  await expect(button("Uložit koncept")).toBeDisabled();
  const url = page.url().replace(/\/upravit$/, "");
  const id = url.split("/").at(-1)!;
  await page.reload();
  await expectTools(page, true);
  await expect(page.getByLabel("Popis položky 1")).toHaveValue("Přednáška");
  await page.getByLabel("Poznámka").fill("Děkuji za spolupráci.");
  await page.keyboard.press("Control+s");
  await expect(button("Uložit koncept")).toBeDisabled();
  const releaseIssue = Promise.withResolvers<void>();
  await page.route(
    /\/remote\/[^/]+\/issue(\?|$)/,
    async (route) => {
      await releaseIssue.promise;
      await route.continue();
    },
    { times: 1 }
  );
  try {
    await button("Vystavit fakturu").click();
    await expect(button("Vystavuji…")).toBeDisabled();
    await expect(modal).toHaveCount(0);
  } finally {
    releaseIssue.resolve();
  }
  await expect(page).toHaveURL(url);
  await expect(page.getByRole("heading", { name: /^Faktura \d{4}-001$/ })).toBeVisible();
  await expect(page.getByText("Koncept upraven")).toBeVisible();
  await expect(page.getByText("Děkuji za spolupráci.")).toBeVisible();
  await expect(button("Náhled PDF")).toHaveCount(0);
  const releasePdf = Promise.withResolvers<void>();
  await page.route(
    /\/pdf\?download=1(?:&|$)/,
    async (route) => {
      await releasePdf.promise;
      await route.fulfill({ status: 503 });
    },
    { times: 1 }
  );
  try {
    await button("Stáhnout PDF").click();
    await expect(button("Stáhnout PDF")).toHaveAttribute("aria-busy", "true");
    await expect(button("Stáhnout PDF")).toBeDisabled();
    await expect(page.getByText("Připravuji PDF…")).toBeVisible();
  } finally {
    releasePdf.resolve();
  }
  const pdfError = page.getByText("PDF se nepodařilo vytvořit. Zkuste to znovu.");
  await expect(pdfError).toBeVisible();
  await expect(button("Stáhnout PDF")).toBeEnabled();
  const download = page.waitForEvent("download");
  await button("Stáhnout PDF").click();
  expect((await download).suggestedFilename()).toMatch(/^faktura-\d{4}-001\.pdf$/);
  await expect(pdfError).toBeHidden();
  await page.getByRole("link", { name: "Duplikovat" }).click();
  await expect(page).toHaveURL(url + "/kopie");
  await expect(page.getByLabel("Popis položky 1")).toHaveValue("Přednáška");
  await button("Uložit koncept").click();
  await expect(page).toHaveURL(/\/upravit$/);
  await button("Další akce").click();
  await page.getByRole("menuitem", { name: "Smazat koncept" }).click();
  await modal.getByRole("button", { name: "Smazat koncept" }).click();
  await expect(page).toHaveURL(list);
  await page.getByRole("searchbox", { name: "Hledat fakturu" }).fill("zlutoucky");
  await expect(page).toHaveURL(list + "?search=zlutoucky");
  expect(await invoke(page, "list_invoices")).toMatchObject({
    total: 1,
    items: [{ id, status: "issued", version: 3 }],
  });
  await expect(page.getByRole("link", { name: /\d{4}-001/ }).first()).toBeVisible();
});

test("an empty customer lookup passes the name or IČO to a new invoice contact", async ({
  page,
}) => {
  await page.setExtraHTTPHeaders({ "x-test-client": "127.0.0.163" });
  await begin(page);
  await page.setViewportSize({ width: 360, height: 780 });
  const customer = page.getByRole("combobox", { name: "Odběratel", exact: true });
  const search = page.getByRole("combobox", { name: "Hledat odběratele" });
  const add = page.getByRole("option", { name: "Přidat odběratele" });
  const sheet = page.getByRole("dialog", { name: "Nový odběratel" });
  const name = sheet.getByLabel("Jméno nebo název firmy");
  const ico = sheet.getByLabel("IČO", { exact: true });

  await customer.click();
  await search.fill("  Studio Slunečnice  ");
  await expect(add).toBeVisible();
  await search.press("Enter");
  await expect(name).toHaveValue("Studio Slunečnice");
  await expect(ico).toHaveValue("");
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();
  await expect(customer).toBeFocused();
  expect(await invoke(page, "list_customers")).toMatchObject({ total: 0 });

  await customer.click();
  const longName = "Dlouhý název firmy ".repeat(6).trim();
  await search.fill(longName);
  await add.click();
  await expect(name).toHaveValue(longName);
  await expect(name).toHaveAccessibleDescription("Zkraťte název na nejvýše 100 znaků.");
  await sheet.getByRole("button", { name: "Zrušit" }).click();
  await expect(sheet).toBeHidden();

  await customer.click();
  await search.fill("001 23 456");
  await add.click();
  await expect(ico).toHaveValue("00123456");
  await expect(name).toHaveValue("");
  await name.fill("Studio Slunečnice");
  await sheet.getByRole("button", { name: "Použít na faktuře" }).click();
  await expect(customer).toContainText("Studio Slunečnice");
  await expect(customer).toContainText("00123456");
  await customer.click();
  await search.fill("001 23 456");
  await expect(page.getByRole("option", { name: /Studio Slunečnice/ })).toBeVisible();
  await expect(add).toHaveCount(0);
});

test("Back dismisses the invoice contact editor before guarding the invoice itself", async ({
  page,
}) => {
  await page.setExtraHTTPHeaders({ "x-test-client": "127.0.0.247" });
  const { path } = await prepareInvoiceProfile(page);
  await page.setViewportSize({ width: 360, height: 780 });
  await page.getByRole("link", { name: "Nová faktura", exact: true }).click();
  const item = page.getByLabel("Popis položky 1");
  const customer = page.getByRole("combobox", { name: "Odběratel", exact: true });
  const sheet = page.getByRole("dialog", { name: "Nový odběratel" });
  const name = sheet.getByLabel("Jméno nebo název firmy");
  const confirm = page.getByRole("alertdialog");

  await item.fill("Rozpracovaná položka");
  await customer.click();
  await page.getByRole("combobox", { name: "Hledat odběratele" }).fill("Studio Slunečnice");
  await page.getByRole("option", { name: "Přidat odběratele" }).click();
  await name.fill("Nový název");
  await page.goBack({ waitUntil: "commit" });
  await expect(confirm).toHaveAccessibleName("Zahodit změny?");
  await confirm.getByRole("button", { name: "Pokračovat v úpravách" }).click();
  await expect(confirm).toHaveCount(0);
  await expect(name).toHaveValue("Nový název");

  await page.goBack({ waitUntil: "commit" });
  await confirm.getByRole("button", { name: "Zahodit změny" }).click();
  await expect(customer).toBeFocused();
  await expect(page).toHaveURL(path + "/faktury/nova");
  await expect(item).toHaveValue("Rozpracovaná položka");

  const add = page.getByRole("button", { name: "Nový odběratel" });
  await add.click();
  await expect(sheet).toBeVisible();
  await page.goBack({ waitUntil: "commit" });
  // Focus can return before the sheet has completed its exit animation.
  await expect(page.locator("#customer-name")).toHaveCount(0);
  await expect(add).toBeFocused();

  await page.goBack({ waitUntil: "commit" });
  await expect(confirm).toHaveAccessibleName("Odejít bez uložení?");
  await confirm.getByRole("button", { name: "Zůstat" }).click();
  await expect(item).toHaveValue("Rozpracovaná položka");
});

test("mobile directory and catalog selection, draft guard and stale writes", async ({ page }) => {
  test.setTimeout(60_000);
  const list = await begin(page);
  await page.setViewportSize({ width: 360, height: 780 });
  await invoke(page, "create_customer", { name: "Dřevěné hračky" });
  const { archived: _, ...item } = catalogRecord.parse(
    await invoke(page, "create_catalog_item", { name: "Montáž", unit: "hod", priceHalere: 60000 })
  );
  const issued = page.getByRole("textbox", { name: "Datum vystavení" });
  const days = page.getByRole("spinbutton", { name: "Splatnost ve dnech" });
  const terms = page.getByRole("button", { name: "Vybrat splatnost z nabídky" });
  const due = page.locator("#invoice-due-date");
  await issued.fill("");
  await issued.fill("29. 1. 2027");
  await page.getByRole("button", { name: "Vybrat datum vystavení" }).click();
  await expect(page.getByRole("button", { name: "Další měsíc" })).toBeVisible();
  await expect(page.locator('[data-bits-day][data-value="2027-01-29"]')).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Enter");
  await expect(issued).toHaveValue("30. 1. 2027");
  await expect(days).toHaveValue("14");
  await expect(due).toHaveText("Vychází na 13. 2. 2027");
  await terms.press("Enter");
  await expect(page.getByRole("menuitemradio")).toHaveText([
    "V den vystavení",
    "7 dní",
    "10 dní",
    "14 dní",
    "30 dní",
  ]);
  await expect(page.getByRole("menuitemradio", { name: "14 dní" })).toBeChecked();
  await page.keyboard.press("Home");
  await expect(page.getByRole("menuitemradio", { name: "V den vystavení" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(days).toHaveValue("0");
  await expect(page.getByRole("menuitemradio")).toHaveCount(0);
  await expect(terms).toBeFocused();
  await expect(due).toHaveText("Vychází na 30. 1. 2027");
  await terms.click();
  await page.getByRole("menuitemradio", { name: "30 dní" }).click();
  await expect(due).toHaveText("Vychází na 1. 3. 2027");
  await days.fill("9");
  await expect(due).toHaveText("Vychází na 8. 2. 2027");
  await issued.fill("2027-02-01");
  await expect(due).toHaveText("Vychází na 10. 2. 2027");
  await issued.fill("2027-01-30");
  await terms.click();
  await page.getByRole("menuitemradio", { name: "14 dní" }).click();
  await expect(days).toHaveValue("14");
  await page.getByRole("combobox", { name: "Odběratel" }).click();
  await page.getByRole("combobox", { name: "Hledat odběratele" }).fill("drevene");
  await page.getByRole("option", { name: /Dřevěné/ }).click();
  await page.getByRole("button", { name: "Vybrat z ceníku" }).click();
  await page.getByRole("option", { name: /Montáž/ }).click();
  await expect(page.getByLabel("Popis položky 1")).toHaveValue("Montáž");
  await expect(page.getByLabel("Jednotka 1")).toHaveValue("hod");
  await page.getByLabel("Cena za jednotku 1").fill("450");
  expect(
    await invoke(page, "update_catalog_item", {
      ...item,
      name: "Odborná montáž",
      priceHalere: 80000,
    })
  ).toMatchObject({ version: 2 });
  await page.getByRole("button", { name: "Porovnat změny" }).click();
  const review = page.getByRole("dialog", { name: "Porovnat změny" });
  await review.getByRole("checkbox", { name: /Název/ }).click();
  await review.getByRole("button", { name: "Použít na faktuře" }).click();
  await expect(page.getByLabel("Popis položky 1")).toHaveValue("Odborná montáž");
  await expect(page.getByLabel("Cena za jednotku 1")).toHaveValue("450");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  const save = page.getByRole("button", { name: "Uložit koncept" });
  await save.click();
  await expect(page).toHaveURL(/\/upravit$/);
  expect(await invoke(page, "list_invoices")).toMatchObject({
    items: [
      {
        dueDate: "2027-02-13",
        items: [{ name: "Odborná montáž", sourceVersion: 2, priceHalere: 45000 }],
      },
    ],
  });
  const other = await page.context().newPage();
  await other.goto(page.url());
  await page.getByLabel("Poznámka").fill("První verze");
  await save.click();
  await expect(save).toBeDisabled();
  await other.getByLabel("Poznámka").fill("Moje změna");
  await other.getByRole("button", { name: "Uložit koncept" }).click();
  await expect(other.getByText(/mezitím změnily/)).toBeVisible();
  await expect(other.getByLabel("Poznámka")).toHaveValue("Moje změna");
  await other.close();
  await page.getByRole("main").getByRole("link", { name: "Faktury", exact: true }).click();
  await expect(page).toHaveURL(list);
  await page.getByRole("button", { name: "Stav faktur" }).click();
  await page.getByRole("menuitemradio", { name: "Koncepty" }).click();
  await expect(page).toHaveURL(list + "?status=draft");
  await page
    .getByRole("link", { name: /Dřevěné/ })
    .first()
    .click();
  await expect(page.getByLabel("Poznámka")).toHaveValue("První verze");
});

test("updating the directory only changes selected fields after review and save", async ({
  page,
}) => {
  const list = await begin(page);
  const { archived: _, ...customer } = customerRecord.parse(
    await invoke(page, "create_customer", {
      name: "Jan Novák",
      city: "Rakovník",
      email: "stary@example.test",
    })
  );
  const buyer = page.getByRole("combobox", { name: "Odběratel", exact: true });
  await buyer.click();
  await page.getByRole("option", { name: /Jan Novák/ }).click();
  const save = page.getByRole("button", { name: "Uložit koncept" });
  await save.click();
  await expect(page).toHaveURL(/\/upravit$/);
  await expectTools(page, true);
  const id = page.url().split("/").at(-2);
  expect(
    await invoke(page, "update_customer", {
      ...customer,
      city: "Kladno",
      email: "novy@example.test",
    })
  ).toMatchObject({ version: 2 });
  const compare = page.getByRole("button", { name: "Porovnat změny" });
  await page.getByRole("button", { name: "Ponechat původní" }).click();
  await expect(compare).toBeHidden();
  await page.getByRole("button", { name: "Další akce" }).click();
  await page.getByRole("menuitem", { name: "Zkontrolovat údaje" }).click();
  await compare.click();
  const review = page.getByRole("dialog", { name: "Porovnat změny" });
  await expect(review.getByRole("checkbox", { name: /Obec/ })).toBeChecked();
  await expect(review.getByRole("checkbox", { name: /E-mail/ })).toBeChecked();
  await review.getByRole("checkbox", { name: /E-mail/ }).click();
  await review.getByRole("button", { name: "Použít na faktuře" }).click();
  await expect(page.getByText("Kladno · stary@example.test")).toBeVisible();
  expect(await invoke(page, "read_invoice", { id })).toMatchObject({
    invoice: { version: 1, customer: { fields: { city: "Rakovník" } } },
  });
  await save.click();
  await expect(save).toBeDisabled();
  await page.goto(list + "/" + id);
  await expect(page.getByText("Kladno", { exact: true })).toBeVisible();
  await expect(page.getByText("stary@example.test", { exact: true })).toBeVisible();
  await expect(page.getByText("novy@example.test")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Stáhnout PDF" })).toHaveCount(0);
  const preview = page.waitForEvent("popup");
  const pdf = page.waitForResponse((response) => response.url().endsWith("/" + id + "/pdf"));
  await page.getByRole("button", { name: "Náhled PDF" }).click();
  expect((await pdf).headers()["content-disposition"]).toContain("inline");
  await (await preview).close();
  const { path } = await currentProfile(page);
  const contact = page.getByRole("link", { name: "Jan Novák", exact: true });
  await expect(contact).toHaveAttribute("href", path + "/kontakty/" + customer.id);
  await contact.click();
  await expect(page.getByRole("heading", { name: "Jan Novák", exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "novy@example.test" })).toHaveAttribute(
    "href",
    "mailto:novy@example.test"
  );
  const contactDetail = page.url();
  await page.getByRole("button", { name: "Akce pro Jan Novák" }).click();
  await expect(page.getByRole("menuitem", { name: "Stáhnout PDF" })).toHaveCount(0);
  const listPreview = page.waitForEvent("popup");
  const draftPdf = page.waitForResponse((response) => response.url().endsWith("/" + id + "/pdf"));
  await page.getByRole("menuitem", { name: "Náhled PDF" }).click();
  expect((await draftPdf).headers()["content-disposition"]).toContain("inline");
  await (await listPreview).close();
  await expect(page).toHaveURL(contactDetail);
});

test("choosing a named account keeps only its number on the invoice and preserves the default for new invoices and copies", async ({
  page,
}) => {
  await page.setExtraHTTPHeaders({ "x-test-client": "127.0.0.11" });
  const list = await begin(page);
  const { path } = await currentProfile(page);
  const primary = "123456796/0100";
  const selected = "19-7654322/0300";
  const internalName = "Provoz e-shopu";
  const namedAccount = internalName + " · " + selected;
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await page.goto(path + "/nastaveni/banka");
  await expectTools(page, true);
  await page.getByLabel("Číslo účtu a kód banky").fill(primary);
  await button("Přidat účet").click();
  await page.getByLabel("Další účet 1", { exact: true }).fill(selected);
  await page.getByLabel("Název účtu 1 (nepovinné)", { exact: true }).fill(internalName);
  await button("Uložit změny").click();
  await expect(page.getByRole("status")).toContainText("Uloženo v");
  expect(await invoke(page, "list_invoice_bank_accounts")).toEqual({
    bankAccount: primary,
    additionalBankAccounts: [selected],
  });
  await invoke(page, "create_customer", { name: "Knihkupectví" });

  await page.goto(list + "/nova");
  await expectTools(page, true);
  await expect(page.getByText(primary, { exact: true })).toBeVisible();
  await page.getByRole("combobox", { name: "Odběratel", exact: true }).click();
  await page.getByRole("option", { name: /Knihkupectví/ }).click();
  await page.getByLabel("Popis položky 1").fill("Korektura");
  await page.getByLabel("Cena za jednotku 1").fill("950");
  await button("Změnit").click();
  const account = page.getByLabel("Bankovní účet", { exact: true });
  await account.selectOption({ label: namedAccount });
  await expect(account).toHaveValue(selected);
  await button("Uložit koncept").click();
  await expect(page).toHaveURL(/\/upravit$/);
  const detail = page.url().replace(/\/upravit$/, "");
  await page.reload();
  await expectTools(page, true);
  await expect(account).toHaveValue(selected);
  await expect(account.locator("option:checked")).toHaveText(namedAccount);
  const draft = await invoke(page, "read_invoice", { id: detail.split("/").at(-1) });
  expect(JSON.stringify(draft)).not.toContain(internalName);
  expect(draft).toMatchObject({
    invoice: {
      status: "draft",
      bankAccountOverride: selected,
      supplier: { fields: { bankAccount: primary } },
    },
  });
  await button("Vystavit fakturu").click();
  await expect(page).toHaveURL(detail);
  await expect(page.getByText(namedAccount, { exact: true })).toBeVisible();
  await expect(page.getByText(primary, { exact: true })).toHaveCount(0);

  await page.goto(list + "/nova");
  await expect(page.getByText(primary, { exact: true })).toBeVisible();
  await page.goto(detail);
  await page.getByRole("link", { name: "Duplikovat" }).click();
  await expect(page).toHaveURL(detail + "/kopie");
  await expect(page.getByText(primary, { exact: true })).toBeVisible();
  await expect(page.getByLabel("Popis položky 1")).toHaveValue("Korektura");

  await test.step("a removed account cannot silently carry over into a new transfer", async () => {
    await button("Změnit").click();
    await account.selectOption(selected);
    const opened = page.waitForEvent("popup");
    await page.getByRole("link", { name: "Spravovat účty" }).click();
    const settings = await opened;
    await settings.getByRole("button", { name: "Odebrat účet 1" }).click();
    await settings.getByRole("button", { name: "Uložit změny" }).click();
    await expect(settings.getByRole("status")).toContainText("Uloženo v");
    await settings.close();
    await page.bringToFront();
    await expect(page.getByText("Účet " + selected + " už v profilu není")).toBeVisible();
    await button("Uložit koncept").click();
    await expect(account).toBeFocused();
    await page.getByLabel("Způsob úhrady").selectOption("cash");
    await expect(account).toHaveCount(0);
    await button("Uložit koncept").click();
    await expect(page).toHaveURL(/\/upravit$/);
    const id = page.url().split("/").at(-2);
    expect(await invoke(page, "read_invoice", { id })).toMatchObject({
      invoice: { paymentMethod: "cash", bankAccountOverride: null },
    });
    await page.goto(detail);
    await expect(page.getByText(selected, { exact: true })).toBeVisible();
  });
});

test("preview a template before saving and override it for one invoice on a phone", async ({
  page,
}) => {
  await page.setExtraHTTPHeaders({ "x-test-client": "127.0.0.17" });
  const list = await begin(page);
  const { path } = await currentProfile(page);
  const settings = path + "/nastaveni/vzhled-faktur";
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const radio = (name: string) => page.getByRole("radio", { name, exact: true });
  const qr = page.getByRole("switch", { name: "QR platba" });
  await page.goto(path + "/nastaveni/banka");
  await expectTools(page, true);
  await page.getByLabel("Číslo účtu a kód banky").fill("123457/0710");
  await button("Uložit změny").click();
  await expect(page.getByRole("status")).toContainText("Uloženo v");
  await page.getByRole("link", { name: "Vzhled faktur" }).click();
  await expect(page).toHaveURL(settings);
  await expect(radio("Klasická")).toBeChecked();
  const templates = page.getByRole("radiogroup", { name: "Šablona faktury" });
  await expect(templates.getByRole("radio")).toHaveCount(3);
  const swatches = page.getByRole("radiogroup", { name: "Barva" });
  await expect(swatches.getByRole("radio")).toHaveCount(paletteKeys.length);
  await expect(radio("Švestka")).toBeChecked();
  await expect(radio("Švestková")).toHaveCount(0);
  await expect(radio("Klasická – původní")).toHaveCount(0);
  await expect(qr).toBeChecked();
  await radio("Úsporná").click();
  await expect(radio("Úsporná")).toBeChecked();
  await radio("Mono").click();
  await expect(radio("Mono")).toBeChecked();
  await expect(templates.locator('text[fill="#000000"]').first()).toHaveText("12 500 Kč");
  await radio("Limetka").click();
  const lime = swatches.locator('input[value="fruit-lime"] + span');
  await expect(lime).toHaveCSS("background-color", "rgb(188, 249, 47)");
  await expect(lime).toHaveCSS("outline-style", "solid");
  await expect(templates.locator('rect[fill="#578900"]')).toHaveCount(3);
  await expect(templates.locator('text[fill="#3c6300"]')).toHaveCount(3);
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(lime).toHaveCSS("background-color", "rgb(187, 251, 60)");
  await expect(templates.locator('text[fill="#3c6300"]')).toHaveCount(3);
  await qr.click();
  const response = page.waitForResponse((result) => result.url().endsWith(settings + "/nahled"));
  const preview = page.waitForEvent("popup");
  await button("Náhled PDF").click();
  const pdf = await response;
  expect(pdf.status()).toBe(200);
  expect((await pdf.body()).subarray(0, 5).toString()).toBe("%PDF-");
  await (await preview).close();
  expect(await invoke(page, "prepare_invoice")).toMatchObject({
    appearance: { template: "classic-v3", color: "fruit-plum", qrPayment: true },
  });
  expect(await invoke(page, "list_invoices")).toMatchObject({ total: 0 });
  await button("Zrušit změny").click();
  await expect(radio("Klasická")).toBeChecked();
  await expect(qr).toBeChecked();
  await page.setViewportSize({ width: 320, height: 800 });
  expect(await templates.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  expect(await swatches.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await radio("Výrazná").click();
  await radio("Borůvka").click();
  await qr.click();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await button("Uložit změny").click();
  await expect(page.getByRole("status")).toContainText("Uloženo v");
  await page.goto(list + "/nova");
  await expectTools(page, true);
  await page.getByText("Další možnosti", { exact: true }).click();
  const template = page.getByLabel("Šablona faktury", { exact: true });
  await expect(template).toHaveValue("bold-v2");
  await expect(template.locator("option")).toHaveText(["Klasická", "Úsporná", "Výrazná"]);
  await expect(radio("Borůvka")).toBeChecked();
  await expect(qr).not.toBeChecked();
  await qr.click();
  await template.selectOption("compact-v2");
  await radio("Malina").click();
  await page.getByLabel("Způsob úhrady").selectOption("cash");
  await expect(qr).toHaveCount(0);
  await page.getByLabel("Způsob úhrady").selectOption("bank");
  await expect(qr).toBeChecked();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await button("Uložit koncept").click();
  await expect(page).toHaveURL(/\/upravit$/);
  await page.reload();
  await expectTools(page, true);
  await page.getByText("Další možnosti", { exact: true }).click();
  await expect(template).toHaveValue("compact-v2");
  await expect(radio("Malina")).toBeChecked();
  await expect(qr).toBeChecked();
  expect(await invoke(page, "prepare_invoice")).toMatchObject({
    appearance: { template: "bold-v2", color: "fruit-blue", qrPayment: false },
  });
});

test("keeps the original classic template available only on older invoices and names both revisions", async ({
  page,
}) => {
  await page.setExtraHTTPHeaders({ "x-test-client": "127.0.0.174" });
  const { path, id, invoice } = await prepareInvoiceProfile(page);
  invoiceRecord.parse(
    await invoke(page, "issue_invoice", {
      id,
      version: 0,
      requestId: randomUUID(),
      invoice: {
        ...invoice,
        appearance: { template: "classic-v1", color: "forest", qrPayment: true },
      },
    })
  );
  const url = path + "/faktury/" + id;
  await page.setViewportSize({ width: 320, height: 800 });
  await page.goto(url + "/upravit");
  await expectTools(page, true);
  await page.getByText("Další možnosti", { exact: true }).click();
  const template = page.getByLabel("Šablona faktury", { exact: true });
  const save = page.getByRole("button", { name: "Uložit změny", exact: true });
  await expect(template).toHaveValue("classic-v1");
  await expect(template.locator("option:checked")).toHaveText("Klasická – původní");
  await expect(template.locator("option")).toHaveCount(4);
  const forest = page.getByRole("radio", { name: "Tmavě zelená", exact: true });
  await expect(forest).toBeChecked();
  await page.getByRole("radio", { name: "Fík", exact: true }).click();
  await forest.click();
  await template.selectOption("compact-v2");
  await template.selectOption("classic-v1");
  await expect(save).toBeDisabled();
  await template.selectOption("classic-v3");
  await page.getByRole("radio", { name: "Fík", exact: true }).click();
  await save.click();
  await expect(page).toHaveURL(url);
  await page.getByRole("button", { name: "Zobrazit změny" }).click();
  const changes = page.getByRole("dialog", { name: /Změny faktury/ });
  await expect(changes.getByText("Klasická – původní", { exact: true })).toBeVisible();
  await expect(changes.getByText("Klasická", { exact: true })).toBeVisible();
  await expect(changes.getByText("Tmavě zelená", { exact: true })).toBeVisible();
  await expect(changes.getByText("Fík", { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  expect(await invoke(page, "read_invoice", { id, version: 1 })).toMatchObject({
    invoice: { appearance: { template: "classic-v1", color: "forest" } },
  });
  await page.goto(url + "/upravit");
  await expectTools(page, true);
  await page.getByText("Další možnosti", { exact: true }).click();
  await expect(template).toHaveValue("classic-v3");
  await expect(template.locator("option[value=classic-v1]")).toHaveCount(0);
  await expect(forest).toHaveCount(0);
  await expect(page.getByRole("radio", { name: "Fík", exact: true })).toBeChecked();
});

test("preview, replace and remove a private logo and stamp without changing an issued invoice", async ({
  page,
  request,
}) => {
  test.setTimeout(60_000);
  await page.setExtraHTTPHeaders({ "x-test-client": "127.0.0.19" });
  const list = await begin(page);
  const { path } = await currentProfile(page);
  const settings = path + "/nastaveni/vzhled-faktur";
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const upload = page.locator("input[name=logo]");
  const thumbnail = page.getByAltText("Logo na faktuře");
  const stampUpload = page.locator("input[name=stamp]");
  const stamp = page.getByAltText("Razítko a podpis na faktuře");
  const save = button("Uložit změny");
  const image = (color: string) => ({
    name: "studio.svg",
    mimeType: "image/svg+xml",
    buffer: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 80">
        <path fill="${color}" d="M0 72L40 8L80 72H60L40 40L20 72Z"/>
        <path fill="#292443" d="M88 8H110V52H142V72H88ZM150 8H174V72H150ZM182 8H240V28H222V72H200V28H182Z"/>
      </svg>`),
  });
  await page.goto(settings);
  await expectTools(page, true);
  await upload.setInputFiles({ name: "bad.txt", mimeType: "text/plain", buffer: Buffer.from("x") });
  await expect(page.getByText(/Vyberte obrázek ve formátu/)).toBeVisible();
  await expect(save).toBeHidden();
  await upload.setInputFiles(image("#0a9999"));
  await expect(thumbnail).toBeVisible();
  const logos = page.getByRole("radiogroup", { name: "Šablona faktury" }).locator("image");
  await expect(logos).toHaveCount(3);
  await button("Zrušit změny").click();
  await expect(thumbnail).toHaveCount(0);
  await expect(logos).toHaveCount(0);
  await upload.setInputFiles(image("#0a9999"));
  await expect(thumbnail).toHaveAttribute("src", /^data:/);
  await stampUpload.setInputFiles(image("#2327ab"));
  await expect(stamp).toHaveAttribute("src", /^data:/);
  await expect(logos).toHaveCount(6);
  const desktop = page.viewportSize()!;
  const logoBox = (await thumbnail.boundingBox())!;
  const stampBox = (await stamp.boundingBox())!;
  expect(stampBox.x).toBeGreaterThan(logoBox.x + logoBox.width);
  expect(stampBox.y).toBeCloseTo(logoBox.y, 0);
  await page.setViewportSize({ width: 375, height: 720 });
  const mobileLogo = (await thumbnail.boundingBox())!;
  const mobileStamp = (await stamp.boundingBox())!;
  expect(mobileStamp.x).toBeCloseTo(mobileLogo.x, 0);
  expect(mobileStamp.y).toBeGreaterThan(mobileLogo.y + mobileLogo.height);
  await page.setViewportSize(desktop);
  const response = page.waitForResponse((result) => result.url().endsWith(settings + "/nahled"));
  const preview = page.waitForEvent("popup");
  await button("Náhled PDF").click();
  const pdf = await response;
  expect(pdf.status()).toBe(200);
  expect((await pdf.body()).subarray(0, 5).toString()).toBe("%PDF-");
  await (await preview).close();
  const before = await invoke(page, "prepare_invoice");
  expect(before).not.toHaveProperty("appearance.logoId");
  expect(before).not.toHaveProperty("appearance.stampId");
  await save.click();
  await expect(thumbnail).toHaveAttribute("src", /\/logo\/[a-f0-9]{64}$/);
  const src = (await thumbnail.getAttribute("src"))!;
  const logoId = src.split("/").at(-1)!;
  const logo = await page.request.get(src);
  expect(logo.headers()["content-type"]).toBe("image/png");
  expect((await logo.body()).subarray(1, 4).toString()).toBe("PNG");
  expect((await request.get(src)).status()).toBe(401);
  expect((await page.request.get(src.replace(logoId, "f".repeat(64)))).status()).toBe(404);
  await expect(stamp).toHaveAttribute("src", /\/razitko\/[a-f0-9]{64}$/);
  const stampSrc = (await stamp.getAttribute("src"))!;
  const stampId = stampSrc.split("/").at(-1)!;
  expect(stampId).not.toBe(logoId);
  expect((await request.get(stampSrc)).status()).toBe(401);
  expect((await page.request.get(stampSrc.replace(stampId, logoId))).status()).toBe(404);
  expect((await page.request.get(stampSrc)).headers()["cache-control"]).toContain("no-store");
  expect(await invoke(page, "prepare_invoice")).toMatchObject({ appearance: { logoId, stampId } });

  await invoke(page, "create_customer", { name: "Dílna" });
  await page.goto(list + "/nova");
  await expectTools(page, true);
  await page.getByRole("combobox", { name: "Odběratel", exact: true }).click();
  await page.getByRole("option", { name: /Dílna/ }).click();
  await page.getByLabel("Způsob úhrady").selectOption("cash");
  await page.getByLabel("Popis položky 1").fill("Návrh plakátu");
  await page.getByLabel("Cena za jednotku 1").fill("950");
  await page.getByText("Další možnosti", { exact: true }).click();
  const include = page.getByRole("switch", { name: "Razítko a podpis" });
  await expect(include).toBeChecked();
  await include.click();
  await expect(include).not.toBeChecked();
  await include.click();
  await button("Uložit koncept").click();
  await expect(page).toHaveURL(/\/faktury\/[\da-f-]+\/upravit$/);
  const draftUrl = page.url();
  await page.goto(settings);
  await expectTools(page, true);
  await stampUpload.setInputFiles(image("#115477"));
  await expect(stamp).toHaveAttribute("src", /^data:/);
  await save.click();
  await expect(stamp).toHaveAttribute("src", /\/razitko\/[a-f0-9]{64}$/);
  const currentStamp = (await stamp.getAttribute("src"))!;
  const currentId = currentStamp.split("/").at(-1)!;
  await page.goto(draftUrl);
  await expectTools(page, true);
  await page.getByText("Další možnosti", { exact: true }).click();
  const choice = page.getByLabel("Razítko a podpis", { exact: true });
  await expect(choice).toHaveValue(stampId);
  await choice.selectOption({ label: "Převzít z nastavení" });
  await expect(choice).toHaveValue(currentId);
  await choice.selectOption(stampId);
  await button("Vystavit fakturu").click();
  await expect(page).toHaveURL(/\/faktury\/[\da-f-]+$/);
  const url = page.url();
  const id = url.split("/").at(-1);
  await page.goto(settings);
  await expectTools(page, true);
  await page.setViewportSize({ width: 360, height: 800 });
  await expect(thumbnail).toHaveAttribute("src", src);
  await expect(stamp).toHaveAttribute("src", currentStamp);
  // Two valid uploads can exceed the old 3 MiB limit after base64 encoding.
  const large = image("#ed6025");
  large.buffer = Buffer.concat([large.buffer, Buffer.alloc(1_250_000, " ")]);
  await upload.setInputFiles(large);
  await expect(thumbnail).toHaveAttribute("src", /^data:/);
  const replacement = image("#4555c1");
  replacement.buffer = Buffer.concat([replacement.buffer, Buffer.alloc(1_250_000, " ")]);
  await stampUpload.setInputFiles(replacement);
  await expect(stamp).toHaveAttribute("src", /^data:/);
  await save.click();
  await expect(thumbnail).toHaveAttribute("src", /\/logo\/[a-f0-9]{64}$/);
  await expect(thumbnail).not.toHaveAttribute("src", src);
  await expect(stamp).toHaveAttribute("src", /\/razitko\/[a-f0-9]{64}$/);
  await expect(stamp).not.toHaveAttribute("src", currentStamp);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  // On narrow screens the saved status replaces the inactive save button.
  const saved = page.getByRole("status").filter({ hasText: "Uloženo v" });
  await button("Odebrat logo").click();
  await button("Vrátit logo").click();
  await expect(saved).toBeVisible();
  await expect(save).toBeHidden();
  await button("Odebrat razítko a podpis").click();
  await button("Vrátit razítko a podpis").click();
  await expect(saved).toBeVisible();
  await expect(save).toBeHidden();
  await button("Odebrat logo").click();
  await save.click();
  await expect(button("Nahrát logo")).toBeVisible();
  await expect(saved).toBeVisible();
  expect((await page.request.get(src)).status()).toBe(404);
  const withoutLogo = await invoke(page, "prepare_invoice");
  expect(withoutLogo).not.toHaveProperty("appearance.logoId");
  expect(withoutLogo).toHaveProperty("appearance.stampId");
  await button("Odebrat razítko a podpis").click();
  await save.click();
  await expect(saved).toBeVisible();
  await expect(stamp).toHaveCount(0);
  expect((await page.request.get(stampSrc)).status()).toBe(404);
  expect(await invoke(page, "prepare_invoice")).not.toHaveProperty("appearance.stampId");
  expect(await invoke(page, "read_invoice", { id })).toMatchObject({
    invoice: { appearance: { logoId, stampId } },
  });
  const original = await page.request.get(url + "/pdf");
  expect(original.status()).toBe(200);
  expect((await original.body()).subarray(0, 5).toString()).toBe("%PDF-");
});

test("edit an issued invoice in place and compare its revisions on a phone", async ({ page }) => {
  test.setTimeout(60_000);
  await page.setExtraHTTPHeaders({ "x-test-client": "127.0.0.27" });
  await begin(page);
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const edit = page.getByRole("link", { name: "Upravit", exact: true });
  await invoke(page, "create_customer", { name: "Dílna" });
  await invoke(page, "create_customer", { name: "Studio" });
  const buyer = page.getByRole("combobox", { name: "Odběratel", exact: true });
  await buyer.click();
  await page.getByRole("option", { name: /Dílna/ }).click();
  await page.getByLabel("Způsob úhrady").selectOption("cash");
  await page.getByLabel("Popis položky 1").fill("Školení");
  const price = page.getByLabel("Cena za jednotku 1");
  await price.fill("700");
  await page.getByLabel("Počet 1").fill("18");
  await button("Vystavit fakturu").click();
  await expect(page).toHaveURL(/\/faktury\/[\da-f-]+$/);
  const url = page.url();
  const id = url.split("/").at(-1);
  const title = page.getByRole("heading", { name: /^Faktura \d{4}-001$/ });
  const number = await title.innerText();
  await edit.click();
  await expect(page).toHaveURL(url + "/upravit");
  await expect(page.getByRole("heading", { name: /Upravit fakturu/ })).toBeVisible();
  await expect(button("Uložit změny")).toBeDisabled();
  await expect(button("Vystavit fakturu")).toHaveCount(0);
  await expect(button("Uložit koncept")).toHaveCount(0);
  await button("Další akce").click();
  await expect(page.getByRole("menuitem", { name: "Detail faktury" })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Smazat koncept" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await price.fill("800");
  const summary = page.getByRole("complementary", { name: "Souhrn faktury" });
  await expect(summary).toContainText("12 600 Kč");
  await expect(summary).toContainText("14 400 Kč");
  await buyer.click();
  await page.getByRole("option", { name: /Studio/ }).click();
  await page.getByLabel("Poznámka").fill("Po dohodě se zákazníkem.");
  const response = page.waitForResponse((r) => r.url().endsWith("/nahled"));
  const preview = page.waitForEvent("popup");
  await button("Náhled").click();
  const pdf = await response;
  expect(pdf.status()).toBe(200);
  expect(pdf.headers()["content-disposition"]).toContain("nahled-faktura-");
  await (await preview).close();
  expect(await invoke(page, "read_invoice", { id })).toMatchObject({
    invoice: { version: 1, totals: { grossHalere: 1260000 } },
  });
  await page.setViewportSize({ width: 360, height: 800 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  await button("Uložit změny").click();
  await expect(page).toHaveURL(url);
  await expect(title).toHaveText(number);
  const history = page.locator("#historie");
  await expect(history).toContainText("Faktura upravena");
  await expect(history).toContainText("12 600 Kč");
  await expect(history).toContainText("14 400 Kč");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  await button("Zobrazit změny").click();
  const dialog = page.getByRole("dialog", { name: /Změny faktury/ });
  await expect(dialog).toContainText("Dílna");
  await expect(dialog).toContainText("Studio");
  await expect(dialog).toContainText("Cena za jednotku");
  await expect(dialog).toContainText("Po dohodě se zákazníkem.");
  await expectPdfDownload(dialog.getByRole("link", { name: /Před úpravou/ }), 1);
  await expectPdfDownload(dialog.getByRole("link", { name: /Po úpravě/ }), 2);
  expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await page.setViewportSize({ width: 1366, height: 850 });
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  const original = history.getByRole("link", { name: "Původní PDF" });
  await expectPdfDownload(original, 1);
  const downloading = page.waitForEvent("download");
  await original.click();
  const download = await downloading;
  expect(download.suggestedFilename()).toMatch(/-v1\.pdf$/);
  expect(await download.failure()).toBeNull();
  expect((await page.request.get(url + "/pdf?version=3")).status()).toBe(404);
  expect((await page.request.get(url + "/pdf?version=abc")).status()).toBe(400);
  expect((await page.request.get(url + "/pdf?version=1&version=2")).status()).toBe(400);

  await edit.click();
  await expect(price).toHaveValue("800");
  const other = await page.context().newPage();
  await other.goto(page.url());
  await expect(other.getByRole("button", { name: "Účet a odhlášení" })).toBeVisible();
  await expect(other.getByLabel("Poznámka")).toHaveValue("Po dohodě se zákazníkem.");
  await other.getByLabel("Poznámka").fill("Rozpracovaná úprava");
  await expect(other.getByLabel("Poznámka")).toHaveValue("Rozpracovaná úprava");
  await page.bringToFront();
  await button("Odebrat položku 1").click();
  await button("Přidat položku").click();
  const replacement = page.getByLabel("Popis položky 1");
  await expect(replacement).toBeFocused();
  await replacement.fill("Workshop");
  await price.click();
  await price.fill("14400");
  const note = page.getByLabel("Poznámka (uvidí odběratel)", { exact: true });
  await note.click();
  await expect(note).toBeFocused();
  await note.fill("Nová poznámka");
  await expect(note).toHaveValue("Nová poznámka");
  await note.press("Control+s");
  await expect(page).toHaveURL(url);
  await expect(button("Zobrazit změny")).toHaveCount(2);
  await expect(history).toContainText("Poznámka");
  await button("Zobrazit změny").first().click();
  await expect(dialog.locator("dt")).toHaveText([
    "Poznámka",
    "Přidaná položka 1",
    "Odebraná položka 1",
  ]);
  await expect(dialog).toContainText("Workshop");
  await expect(dialog).toContainText("1 ks × 14 400 Kč");
  await expect(dialog).toContainText("Školení");
  await expect(dialog).toContainText("18 ks × 800 Kč");
  await button("Zavřít").click();
  await expect(dialog).toBeHidden();
  await other.bringToFront();
  await other.getByRole("button", { name: "Uložit změny" }).click();
  await expect(other.getByText(/mezitím změnily/)).toBeVisible();
  await expect(other.getByLabel("Poznámka")).toHaveValue("Rozpracovaná úprava");
  await other.close();
  await expectTools(page, true);
  expect(await invoke(page, "read_invoice", { id, version: 2 })).toMatchObject({
    latestVersion: 3,
    invoice: { note: "Po dohodě se zákazníkem.", version: 2 },
  });
  expect(await invoke(page, "list_invoices")).toMatchObject({
    total: 1,
    items: [{ id, version: 3, note: "Nová poznámka" }],
  });
});

test("send a specific invoice PDF to a one-off recipient and keep the email after a correction", async ({
  page,
  request,
}) => {
  test.setTimeout(60_000);
  await page.setExtraHTTPHeaders({ "x-test-client": "127.0.0.28" });
  const list = await begin(page, { clearEmail: true });
  const recipient = "customer-" + randomUUID() + "@example.test";
  const billing = "billing@example.test";
  const original = "team@example.test";
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const { archived: _, ...customer } = customerRecord.parse(
    await invoke(page, "create_customer", { name: "Studio", email: original })
  );
  await page.getByRole("combobox", { name: "Odběratel", exact: true }).click();
  await page.getByRole("option", { name: /Studio/ }).click();
  await page.getByLabel("Způsob úhrady").selectOption("cash");
  await page.getByLabel("Popis položky 1").fill("Kurz");
  await page.getByLabel("Cena za jednotku 1").fill("1200");
  await button("Vystavit fakturu").click();
  await expect(page).toHaveURL(/\/faktury\/[\da-f-]+$/);
  const detail = page.url();
  const id = detail.split("/").at(-1);
  const number = (
    await page.getByRole("heading", { name: /^Faktura \d{4}-001$/ }).innerText()
  ).slice(8);
  const open = button("Odeslat e-mailem");
  const dialog = page.getByRole("dialog", { name: "Odeslat fakturu e-mailem" });
  const to = dialog.getByLabel("Příjemce");
  const subject = dialog.getByLabel("Předmět");
  const message = dialog.getByLabel("Zpráva");
  const send = button("Odeslat e-mail");
  const releaseForm = Promise.withResolvers<void>();
  await page.route(
    /\/remote\/[^/]+\/getInvoiceEmailForm(\?|$)/,
    async (route) => {
      await releaseForm.promise;
      await route.continue();
    },
    { times: 1 }
  );
  try {
    await open.click();
    await expect(dialog.getByText("Připravuji e-mail…")).toBeVisible();
    await expect(send).toBeDisabled();
  } finally {
    releaseForm.resolve();
  }
  await expect(to).toHaveValue(original);
  await expect(subject).toHaveValue("Faktura " + number + " – Lenka Příkladová");
  await expect(message).toHaveValue(/1\s200\sKč/);
  await expect(dialog).toContainText("invoices@example.test");
  await expect(send).toBeDisabled();
  await expect(dialog.getByRole("link", { name: /Doplnit e-mail v nastavení/ })).toHaveAttribute(
    "href",
    list.replace("/faktury", "/nastaveni/fakturacni-udaje")
  );
  await to.fill(recipient);
  const settings = await page.context().newPage();
  await settings.goto(list.replace("/faktury", "/nastaveni/fakturacni-udaje"));
  await settings.getByLabel("E-mail na faktuře").fill(billing);
  await settings.getByRole("button", { name: "Uložit fakturační profil" }).click();
  await expect(settings.getByRole("status")).toContainText("Uloženo v");
  await settings.getByRole("link", { name: "Fakturace a číslování" }).click();
  await settings
    .getByLabel("Text e-mailu s fakturou")
    .fill("Doklad {číslo} na {částka}, splatnost {splatnost}.");
  await settings.getByRole("button", { name: "Uložit změny" }).click();
  await expect(settings.getByRole("status")).toContainText("Uloženo v");
  await settings.close();
  await expect(dialog).toContainText(billing);
  await expect(to).toHaveValue(recipient);
  await expectPdfDownload(dialog.getByRole("link", { name: "PDF · verze 1" }), 1);
  await expect(send).toBeEnabled();
  await page.setViewportSize({ width: 360, height: 800 });
  expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await to.fill("a@example.test, b@example.test");
  await send.click();
  await expect(to).toHaveAttribute("aria-invalid", "true");
  expect(await invoke(page, "list_invoice_emails", { id })).toEqual({ items: [] });
  await to.fill(recipient);
  const title = "Faktura za školení";
  const text = "Dobrý den,\n\nposílám slíbený doklad.\nLenka";
  await subject.fill(title);
  await message.fill(text);
  await send.click();
  await expect(dialog).toBeHidden();
  const history = page.locator("#emaily");
  await expect(history).toContainText("Odesláno", { timeout: 20_000 });
  await expect(history).toContainText(recipient);
  await history.getByText("Zobrazit e-mail").click();
  await expect(history).toContainText(billing);
  await expect(history).toContainText(title);
  await expect(history).toContainText(text);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  const matches = await messagesFor(request, recipient);
  expect(matches).toHaveLength(1);
  const mailUrl = matches[0].url;
  const mail = await (await request.get(mailUrl)).json();
  expect(mail).toMatchObject({
    From: { Address: "invoices@example.test" },
    ReplyTo: [{ Address: billing }],
    To: [{ Address: recipient }],
    Subject: title,
    Attachments: [{ ContentType: "application/pdf", FileName: "faktura-" + number + ".pdf" }],
  });
  expect(mail.Text.replaceAll("\r\n", "\n").trim()).toBe(text);
  const attachment = await request.get(mailUrl + "/part/" + mail.Attachments[0].PartID);
  expect((await attachment.body()).subarray(0, 5).toString()).toBe("%PDF-");
  await page.getByRole("link", { name: "Upravit", exact: true }).click();
  await page.getByLabel("Cena za jednotku 1").fill("1400");
  await button("Uložit změny").click();
  await expect(page).toHaveURL(detail);
  await expect(page.getByText("Faktura se od posledního odeslání změnila.")).toBeVisible();
  await expectPdfDownload(history.getByRole("link", { name: "PDF · verze 1" }), 1);
  await page.setViewportSize({ width: 1366, height: 850 });
  await expectTools(page, true);
  await invoke(page, "update_customer", { ...customer, email: "corrected@example.test" });
  await page.goto(list);
  // The row is server-rendered, but the actions menu needs the hydrated page.
  await expectTools(page, true);
  await button("Akce pro " + number).click();
  await page.getByRole("menuitem", { name: "Odeslat e-mailem" }).click();
  await expect(dialog).toBeVisible();
  await expect(page).toHaveURL(list);
  await expect(to).toHaveValue(original);
  await button("Použít adresu z kontaktu").click();
  await expect(to).toHaveValue("corrected@example.test");
  await expect(message).toHaveValue(
    /Doklad \d{4}-001 na 1\s400\sKč, splatnost \d{1,2}\. \d{1,2}\. \d{4}\./
  );
  await expectPdfDownload(dialog.getByRole("link", { name: "PDF · verze 2" }), 2);
  // The isolated SMTP server explicitly rejects this recipient.
  await to.fill("reject@example.invalid");
  await send.click();
  await expect(dialog).toBeHidden();
  await expect(page).toHaveURL(list);
  await page.getByRole("link", { name: number, exact: true }).click();
  await expect(page).toHaveURL(detail);
  await expect(history.getByText("Odeslání selhalo", { exact: true })).toHaveCount(1, {
    timeout: 15000,
  });
  await button("Zkusit znovu").click();
  await expect(history.getByText("Odeslání selhalo", { exact: true })).toHaveCount(2, {
    timeout: 15000,
  });
  await expect(button("Zkusit znovu")).toHaveCount(1);
  expect(await invoke(page, "list_invoice_emails", { id })).toMatchObject({
    items: [
      {
        recipient: "reject@example.invalid",
        status: "failed",
        version: 2,
        retryOf: expect.any(String),
      },
      { recipient: "reject@example.invalid", status: "failed", version: 2, retryOf: null },
      { recipient, status: "sent", version: 1 },
    ],
  });
});

test("record partial and final payments, review the balance and reverse an entry on a phone", async ({
  page,
}) => {
  test.setTimeout(60_000);
  await page.setExtraHTTPHeaders({ "x-test-client": "127.0.0.41" });
  const list = await begin(page);
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await invoke(page, "create_customer", { name: "Studio" });
  await page.getByRole("combobox", { name: "Odběratel", exact: true }).click();
  await page.getByRole("option", { name: /Studio/ }).click();
  await page.getByLabel("Způsob úhrady").selectOption("cash");
  await page.getByLabel("Popis položky 1").fill("Návrh interiéru");
  await page.getByLabel("Cena za jednotku 1").fill("9600");
  await button("Vystavit fakturu").click();
  await expect(page).toHaveURL(/\/faktury\/[\da-f-]+$/);
  const detail = page.url();
  const id = detail.split("/").at(-1)!;
  const card = page.getByRole("region", { name: "Úhrady" });
  const dialog = page.getByRole("dialog", { name: "Zapsat úhradu" });
  const amount = dialog.getByLabel("Přijatá částka");
  const save = button("Uložit úhradu");
  const add = button("Zapsat úhradu");
  await expect(card).toContainText("9 600 Kč");
  await page.setViewportSize({ width: 320, height: 780 });
  await expect(button("Odeslat e-mailem")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await page.setViewportSize({ width: 1280, height: 840 });
  await add.click();
  await expect(amount).toHaveValue("9600");
  await expect(dialog.getByLabel("Způsob úhrady")).toHaveValue("cash");
  await amount.fill("0");
  await save.click();
  await expect(amount).toHaveAttribute("aria-invalid", "true");
  await expect(amount).toBeFocused();
  await amount.fill("9600,01");
  await expect(dialog).toContainText("Zbývá uhradit jen 9 600 Kč");
  await amount.fill("9 000,50");
  await expect(dialog).toContainText("Po úhradě zbývá 599,50 Kč");
  const date = dialog.getByLabel("Datum úhrady", { exact: true });
  await date.fill("31. 12. 2999");
  await save.click();
  await expect(date).toHaveAttribute("aria-invalid", "true");
  await expect(date).toBeFocused();
  await date.fill("15. 4. 2025");
  await dialog.getByLabel("Způsob úhrady").selectOption("bank");
  const paymentNote = dialog.getByLabel(/Interní poznámka/);
  const initialHeight = await paymentNote.evaluate((el) => el.clientHeight);
  await paymentNote.fill("První splátka\nPřipsána ráno");
  await expect
    .poll(() => paymentNote.evaluate((el) => el.clientHeight))
    .toBeGreaterThan(initialHeight);
  await save.click();
  await expect(card).toContainText("První splátka");
  await expect(card).toContainText("15. 4. 2025 · Převodem");
  await expect(card).toContainText("599,50 Kč");
  await button("Odeslat e-mailem").click();
  await expect(page.getByRole("dialog", { name: "Odeslat fakturu e-mailem" })).toContainText(
    "Zbývá uhradit 599,50 Kč"
  );
  await page.keyboard.press("Escape");
  await page.goto(list + "?status=unpaid");
  await expect(page.getByText("Zbývá 599,50 Kč")).toBeVisible();
  const actions = page.getByRole("button", { name: /^Akce pro / });
  await actions.click();
  await page.getByRole("menuitem", { name: "Zapsat úhradu" }).click();
  await expect(amount).toHaveValue("599,50");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(actions).toBeFocused();
  await expect(page).toHaveURL(list + "?status=unpaid");
  await actions.click();
  await expect(page.getByRole("menuitem", { name: "Náhled PDF" })).toHaveCount(0);
  const download = page.waitForEvent("download");
  await page.getByRole("menuitem", { name: "Stáhnout PDF" }).click();
  expect((await download).suggestedFilename()).toMatch(/^faktura-.*\.pdf$/);
  await expect(page).toHaveURL(list + "?status=unpaid");
  await page.setViewportSize({ width: 360, height: 800 });
  await expect(page.getByText("Zbývá 599,50 Kč")).toBeVisible();
  await actions.click();
  await page.getByRole("menuitem", { name: "Zapsat úhradu" }).click();
  await expect(amount).toHaveValue("599,50");
  await expect(page).toHaveURL(list + "?status=unpaid");
  await dialog.getByRole("button", { name: "Vybrat datum úhrady" }).click();
  await expect(page.locator("[data-bits-day]").first()).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeVisible();
  await save.click();
  await expect(dialog).toBeHidden();
  await expect(page).toHaveURL(list + "?status=unpaid");
  await expect(page.getByText("Žádné neuhrazené faktury")).toBeVisible();
  const statusFilter = page.getByRole("button", { name: "Stav faktur" });
  await expect(statusFilter).toContainText("Neuhrazené");
  await expect(statusFilter).toHaveText("Neuhrazené (0)");
  await expect(statusFilter).toBeFocused();
  await statusFilter.click();
  await page.getByRole("menuitemradio", { name: /^Uhrazené/ }).click();
  await expect(statusFilter).toContainText("Uhrazené");
  await page.getByRole("link", { name: / · Studio$/ }).click();
  await expect(page).toHaveURL(detail);
  await expect(add).toHaveCount(0);
  await expect(card.getByRole("listitem")).toHaveCount(2);
  await expect(card).toContainText("Uhrazeno");
  await page.reload();
  await expect(card.getByRole("listitem")).toHaveCount(2);
  await expect(page.locator("header").getByText("Uhrazeno", { exact: true })).toBeVisible();
  const undo = card.getByRole("button", { name: /Zrušit úhradu 599/ });
  await undo.click();
  await button("Ponechat").click();
  await expect(add).toHaveCount(0);
  await undo.click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Zrušit úhradu" }).click();
  await expect(card).toContainText("Zrušeno");
  await expect(add).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  await expectTools(page, true);
  expect(await invoke(page, "read_invoice", { id })).toMatchObject({
    invoice: { version: 1 },
    settlement: {
      status: "partial",
      paidHalere: 900050,
      outstandingHalere: 59950,
      paymentVersion: 3,
    },
  });

  await page.getByRole("link", { name: "Upravit", exact: true }).click();
  await page.getByLabel("Cena za jednotku 1").fill("8500");
  await expect(page.getByRole("complementary", { name: "Souhrn faktury" })).toContainText(
    "Přeplatek 500,50 Kč"
  );
  // The extra balance and correction notices make this footer taller than
  // the default one. The final field and the shell links must remain usable.
  const panel = page.locator("[data-invoice-actions]");
  const note = page.locator("#invoice-note");
  await expect
    .poll(() =>
      panel.evaluate((el) => {
        const shell = el.closest("[data-app-shell]")!;
        return (
          parseFloat(getComputedStyle(shell).paddingBottom) >= el.getBoundingClientRect().height
        );
      })
    )
    .toBe(true);
  await note.evaluate((el) => el.scrollIntoView({ block: "end" }));
  const bounds = await note.boundingBox();
  expect(bounds!.y + bounds!.height).toBeLessThanOrEqual((await panel.boundingBox())!.y);
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  const help = await page
    .getByRole("contentinfo")
    .getByRole("button", { name: "Nápověda" })
    .boundingBox();
  expect(help!.y + help!.height).toBeLessThanOrEqual((await panel.boundingBox())!.y);
  await button("Uložit změny").click();
  await expect(page).toHaveURL(detail);
  await expect(card).toContainText("Přeplatek");
  await expect(card).toContainText("500,50 Kč");
  await expect(card.getByRole("listitem")).toHaveCount(2);
  await expect(add).toHaveCount(0);
});

test("an overdue reminder requires an up-to-date balance and records only the reviewed text", async ({
  page,
  request,
}) => {
  test.setTimeout(60_000);
  await page.setExtraHTTPHeaders({ "x-test-client": "127.0.0.52" });
  const list = await begin(page);
  const recipient = "reminder-" + randomUUID() + "@example.test";
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await invoke(page, "create_customer", { name: "Ateliér", email: recipient });
  const issued = page.getByRole("textbox", { name: "Datum vystavení" });
  await issued.clear();
  await issued.fill("1. 3. 2020");
  await expect(page.locator("#invoice-due-date")).toHaveText("Vychází na 15. 3. 2020");
  await page.getByRole("combobox", { name: "Odběratel", exact: true }).click();
  await page.getByRole("option", { name: /Ateliér/ }).click();
  await page.getByLabel("Způsob úhrady").selectOption("cash");
  await page.getByLabel("Popis položky 1").fill("Návrh");
  await page.getByLabel("Cena za jednotku 1").fill("1200");
  await button("Vystavit fakturu").click();
  await expect(page).toHaveURL(/\/faktury\/[\da-f-]+$/);
  const id = page.url().split("/").at(-1);
  const other = await page.context().newPage();
  await installToolManager(other);
  await other.goto(list.replace("/faktury", "/nastaveni/fakturacni-udaje"));
  await expectTools(other, true);
  await expect(other.getByLabel("E-mail na faktuře")).toHaveValue(
    /^invoices-[\da-f-]+@example\.test$/
  );
  await other.getByLabel("E-mail na faktuře").fill("billing@example.test");
  await expect(other.getByRole("status")).toContainText("Neuložené změny");
  await other.getByRole("button", { name: "Uložit fakturační profil" }).click();
  await expect(other.getByRole("status")).toContainText("Uloženo v");
  const pay = (paymentVersion: number, amountHalere: number) =>
    invoke(other, "record_invoice_payment", {
      id,
      version: 1,
      paymentVersion,
      amountHalere,
      paidOn: "2020-04-01",
      method: "cash",
      requestId: randomUUID(),
    });

  await page.goto(list + "?status=overdue");
  await button("Akce pro 2020-001").click();
  await page.getByRole("menuitem", { name: "Poslat upomínku" }).click();
  const dialog = page.getByRole("dialog", { name: "Upomínka po splatnosti" });
  const message = dialog.getByLabel("Zpráva");
  const send = button("Odeslat upomínku");
  await expect(message).toHaveValue(/1\s200\sKč/);
  await expect(page).toHaveURL(list + "?status=overdue");
  await expect(dialog.getByLabel("Příjemce")).toHaveValue(recipient);
  expect(await pay(0, 40000)).toMatchObject({ amountHalere: 40000 });
  await send.click();
  await expect(dialog.getByRole("alert")).toContainText("Upomínka neodešla.");
  await expect(send).toBeDisabled();
  await dialog.getByRole("button", { name: "Zavřít a obnovit přehled" }).click();
  await expect(dialog).toBeHidden();
  await expect(page).toHaveURL(list + "?status=overdue");
  await expect(page.getByText("Zbývá 800 Kč")).toBeVisible();
  await page.setViewportSize({ width: 360, height: 780 });
  await button("Akce pro 2020-001").click();
  await page.getByRole("menuitem", { name: "Poslat upomínku" }).click();
  await expect(dialog).toContainText("Zbývá uhradit 800 Kč");
  await expect(message).toHaveValue(/800\sKč/);
  await expect(message).not.toHaveValue(/1\s200/);
  await expect(dialog).toContainText("bez přílohy");
  expect(await dialog.evaluate((element) => element.scrollWidth)).toBeLessThanOrEqual(360);
  const title = "Doplatek za návrh";
  const text = (await message.inputValue()) + "\nDěkujeme za první platbu.";
  await dialog.getByLabel("Předmět").fill(title);
  await message.fill(text);
  await send.click();
  await expect(dialog).toBeHidden();
  await expect(page).toHaveURL(list + "?status=overdue");
  await expect(page.getByText(/Poslední upomínka.*celkem 1/)).toBeVisible({ timeout: 20000 });
  await page.getByRole("link", { name: "Historie odeslání" }).click();
  const history = page.locator("#emaily");
  await expect(history).toContainText("Odesláno", { timeout: 20_000 });
  await expect(history).toContainText("Upomínka");
  await expect(history).toContainText("800 Kč");
  await expect(history.getByRole("link", { name: /PDF/ })).toHaveCount(0);

  const matches = await messagesFor(request, recipient);
  expect(matches).toHaveLength(1);
  const mail = await (await request.get(matches[0].url)).json();
  expect(mail).toMatchObject({
    From: { Address: "invoices@example.test" },
    ReplyTo: [{ Address: "billing@example.test" }],
    Subject: title,
  });
  expect(mail.Text.replaceAll("\r\n", "\n").trim()).toBe(text);
  expect(mail.Attachments ?? []).toHaveLength(0);
  await button("Poslat upomínku").click();
  await expect(dialog).toContainText("Poslední upomínka odešla");
  await expect(dialog).toContainText("Celkem odesláno 1.");
  await dialog.getByRole("button", { name: "Zrušit" }).click();
  await page.goto(list);
  await expect(page.getByText(/Poslední upomínka.*celkem 1/)).toBeVisible();
  expect(await pay(1, 80000)).toMatchObject({ amountHalere: 80000 });
  await other.close();
  await page.goto(list + "/" + id);
  await expect(page.locator("#emaily")).toContainText(title);
  await expect(button("Poslat upomínku")).toHaveCount(0);
});
