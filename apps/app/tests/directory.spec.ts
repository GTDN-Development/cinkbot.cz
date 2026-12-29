import { randomUUID } from "node:crypto";
import { catalogRecord, customerRecord } from "@cinkbot/core/directory";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { register } from "./auth.ts";
import { currentProfile } from "./profile.ts";
import { expectTools, installToolManager, invoke } from "./webmcp.ts";

test.use({ serviceWorkers: "block", extraHTTPHeaders: { "x-test-client": "127.0.0.3" } });

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

async function openDirectory(page: Page, section: "Kontakty" | "Ceník") {
  await page.goto("/registrace");
  await register(page, "Eva Testová", `directory-${randomUUID()}@example.test`);
  await button(page, "Pokračovat").click();
  await expect(button(page, "Hledat v aplikaci")).toBeVisible();
  await page
    .getByRole("navigation", { name: "Hlavní navigace" })
    .getByRole("link", { name: section })
    .click();
  await expect(page.getByRole("tab", { name: /Aktivní\s*0/ })).toBeVisible();
  const { path } = await currentProfile(page);
  await expect(page).toHaveURL(path + (section === "Kontakty" ? "/kontakty" : "/cenik"));
}

async function archiveAndRestore(page: Page, name: string, record: Locator) {
  const actions = button(page, "Akce pro " + name);
  await actions.click();
  await page.getByRole("menuitem", { name: "Archivovat" }).click();
  await expect(record).toBeHidden();
  await button(page, "Vrátit zpět").click();
  await expect(record).toBeVisible();
  await actions.click();
  await page.getByRole("menuitem", { name: "Archivovat" }).click();
  await expect(record).toBeHidden();
  const activeUrl = page.url();
  const archive = page.getByRole("tab", { name: /Archiv\s*1/ });
  await archive.click();
  await expect(page).toHaveURL(activeUrl + "?archived=true");
  await expect(record).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(activeUrl);
  await expect(page.getByRole("tab", { name: /Aktivní/ })).toHaveAttribute("aria-selected", "true");
  await expect(record).toBeHidden();
  await page.goForward();
  await expect(archive).toHaveAttribute("aria-selected", "true");
  await expect(record).toBeVisible();
  await actions.click();
  await page.getByRole("menuitem", { name: "Obnovit" }).click();
  await expect(record).toBeHidden();
  await page.getByRole("tab", { name: /Aktivní\s*1/ }).click();
  await expect(page).toHaveURL(activeUrl);
  await expect(record).toBeVisible();
}

test("retrying a lost creation response keeps one contact or catalog item", async ({ page }) => {
  await page.setExtraHTTPHeaders({ "x-test-client": "127.0.0.98" });
  await openDirectory(page, "Kontakty");
  const dialog = page.getByRole("dialog");
  const name = "Dílna bez IČO";
  for (const customer of [true, false]) {
    if (!customer) {
      await page
        .getByRole("navigation", { name: "Hlavní navigace" })
        .getByRole("link", { name: "Ceník" })
        .click();
    }
    await button(page, customer ? "Nový kontakt" : "Přidat položku").click();
    await dialog.getByLabel(customer ? "Jméno nebo název firmy" : "Název položky").fill(name);
    if (!customer) await dialog.getByLabel("Cena za jednotku").fill("850");
    const save = button(page, customer ? "Uložit kontakt" : "Uložit položku");
    await page.route(
      /\/remote\/[^/]+\/(saveCustomer|saveCatalogItem)(\?|$)/,
      async (route) => {
        expect((await route.fetch({ maxRetries: 0 })).ok()).toBe(true);
        await route.abort();
      },
      { times: 1 }
    );
    await save.click();
    await expect(dialog.getByRole("alert")).toContainText("Nepodařilo se ověřit uložení");
    await save.click();
    await expect(dialog).toBeHidden();
    await expect(page.getByRole("tab", { name: /Aktivní\s*1/ })).toBeVisible();
    await expect(
      customer ? page.getByRole("link", { name, exact: true }) : button(page, name)
    ).toBeVisible();
  }
});

test("manual customer entry works without ARES, and stale edits never overwrite newer details", async ({
  page,
}) => {
  await openDirectory(page, "Kontakty");
  const name = "Železářství U Klíče";
  const record = page.getByRole("link", { name, exact: true });
  const edit = async () => {
    await button(page, "Akce pro " + name).click();
    await page.getByRole("menuitem", { name: "Upravit" }).click();
  };
  const dialog = page.getByRole("dialog");
  const search = page.getByRole("searchbox", { name: "Hledat kontakt" });

  await button(page, "Nový kontakt").click();
  await expect(dialog).toHaveAttribute("data-slot", "sheet-content");
  await dialog.getByLabel("IČO").fill("12345678");
  await button(page, "Načíst z ARESu").click();
  await expect(dialog).toContainText("Údaje z ARESu se nepodařilo načíst");
  await dialog.getByLabel("Jméno nebo název firmy").fill(name);
  const email = dialog.getByLabel("Kontaktní e-mail", { exact: true });
  await expect(email).toHaveAccessibleDescription("Výchozí adresa pro zasílání faktur a upomínek.");
  await email.fill("objednavky@example.test");
  await dialog.getByLabel("Telefon").fill("+420 123 456 789");
  await dialog.getByLabel("Obec").fill("Plzeň");
  await dialog.getByLabel("Poznámka").fill("Domluvit termín předem.");
  await page.keyboard.press("Escape");
  await button(page, "Pokračovat v úpravách").click();
  await expect(dialog.getByLabel("Obec")).toHaveValue("Plzeň");
  await button(page, "Uložit kontakt").click();
  await expect(record).toBeVisible();
  const detail = await record.getAttribute("href");
  expect(detail).toMatch(/\/kontakty\/[\da-f-]+$/);
  await page.setViewportSize({ width: 320, height: 760 });
  const contacts = page.getByRole("list", { name: "Kontakty" });
  await expect(contacts.getByRole("link", { name: "objednavky@example.test" })).toHaveAttribute(
    "href",
    "mailto:objednavky@example.test"
  );
  await expect(contacts.getByRole("link", { name: "+420 123 456 789" })).toHaveAttribute(
    "href",
    "tel:+420 123 456 789"
  );
  await expect(contacts.getByRole("term").filter({ hasText: "IČO" })).toBeVisible();
  await expect(page.getByRole("table")).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await page.setViewportSize({ width: 1280, height: 840 });
  await expect(page.getByRole("table", { name: "Kontakty" })).toContainText(name);
  await expect(page.getByRole("columnheader", { name: "Kontaktní údaje" })).toBeVisible();
  await page.reload();
  await expect(button(page, "Účet a odhlášení")).toBeVisible();
  await expect(record).toBeVisible();
  const directory = page.url();
  await search.fill("chybějící");
  await expect(record).toBeHidden();
  await search.fill("zelezarstvi");
  await expect(record).toBeVisible();
  await expect(page).toHaveURL(directory + "?search=zelezarstvi");
  await page.reload();
  await expect(button(page, "Účet a odhlášení")).toBeVisible();
  await expect(search).toHaveValue("zelezarstvi");
  await search.clear();
  await expect(page).toHaveURL(directory);
  await button(page, "Nový kontakt").click();
  await dialog.getByLabel("IČO").fill("12345678");
  await dialog.getByLabel("Jméno nebo název firmy").fill("Tentýž kontakt");
  const duplicate = dialog.getByRole("link", { name: /Železářství U Klíče/ });
  await expect(duplicate).toHaveAttribute("href", detail!);
  await expect(duplicate).toHaveAttribute("target", "_blank");
  await button(page, "Uložit kontakt").click();
  await expect(dialog.getByRole("alert")).toContainText("Toto IČO už je v kontaktech");
  await button(page, "Zrušit").click();
  await button(page, "Zahodit změny").click();
  await expect(button(page, "Nový kontakt")).toBeFocused();

  const stale = await page.context().newPage();
  try {
    await stale.setViewportSize({ width: 320, height: 680 });
    await stale.goto(page.url());
    await expect(button(stale, "Hledat v aplikaci")).toBeVisible();
    await stale.getByRole("link", { name, exact: true }).click();
    await expect(stale).toHaveURL(detail!);
    await button(stale, "Upravit").click();
    await expect(stale.getByLabel("Obec")).toHaveValue("Plzeň");
    await edit();
    await expect(dialog.getByLabel("Poznámka")).toHaveValue("Domluvit termín předem.");
    await dialog.getByLabel("Obec").fill("Olomouc");
    await dialog.getByLabel("Ulice a číslo").fill("Nová 14");
    await button(page, "Uložit změny").click();
    await expect(dialog).toBeHidden();
    await stale.getByLabel("Obec").fill("Brno");
    await stale.getByLabel("Poznámka").fill("Domluvit telefonicky.");
    await button(stale, "Uložit změny").click();
    await expect(stale.getByRole("alert")).toContainText("Údaje mezitím někdo změnil");
    await button(stale, "Porovnat změny").click();
    const review = stale.getByRole("dialog", { name: "Porovnat změny" });
    await expect(review).toContainText("Nová 14");
    await expect(review).toContainText("Olomouc");
    await expect(review).toContainText("Brno");
    const accept = button(stale, "Použít ve formuláři");
    await expect(accept).toBeDisabled();
    await review.getByRole("radio", { name: /Moje úprava/ }).click();
    await accept.click();
    await expect(review).toBeHidden();
    await expect(stale.getByLabel("Ulice a číslo")).toHaveValue("Nová 14");
    await expect(stale.getByLabel("Obec")).toHaveValue("Brno");
    await expect(stale.getByLabel("Poznámka")).toHaveValue("Domluvit telefonicky.");
    await page.reload();
    await edit();
    await expect(dialog.getByLabel("Obec")).toHaveValue("Olomouc");
    await button(page, "Zrušit").click();
    await button(stale, "Uložit změny").click();
    await expect(stale.getByRole("dialog")).toBeHidden();
    await page.reload();
    await edit();
    await expect(dialog.getByLabel("Obec")).toHaveValue("Brno");
    await expect(dialog.getByLabel("Ulice a číslo")).toHaveValue("Nová 14");
    await button(page, "Zrušit").click();
  } finally {
    await stale.close();
  }
  await archiveAndRestore(page, name, record);
});

test("a delayed quick search result cannot replace a new form, and the directory is readable without scripts", async ({
  page,
  browser,
}) => {
  await installToolManager(page);
  await openDirectory(page, "Ceník");
  await expectTools(page, true);
  const { path } = await currentProfile(page);
  const name = "Půjčovna lodí";
  const customer = customerRecord.parse(
    await invoke(page, "create_customer", { name, phone: "+420 123 456 789" })
  );
  const item = catalogRecord.parse(
    await invoke(page, "create_catalog_item", {
      name: "Půjčovné",
      priceHalere: 8500,
      unit: "hod",
    })
  );
  await expect(button(page, item.name)).toBeVisible();
  const ready = Promise.withResolvers<void>();
  const delayed = Promise.withResolvers<void>();
  await page.route(/\/remote\/[^/]+\/openCatalogItem(\?|$)/, async (route) => {
    const response = await route.fetch();
    ready.resolve();
    await delayed.promise;
    await route.fulfill({ response });
  });
  const link = page.url() + "?record=" + item.id;
  await page.goto(link);
  await ready.promise;
  await button(page, "Přidat položku").click();
  const field = page.getByRole("dialog").getByLabel("Název položky");
  await field.fill("Rozepsaná položka");
  const result = page.waitForResponse(/\/openCatalogItem(\?|$)/);
  delayed.resolve();
  await result;
  await expect(page).not.toHaveURL(/record=/);
  await expect(field).toHaveValue("Rozepsaná položka");
  await expect(button(page, "Uložit položku")).toBeVisible();

  const native = await browser.newPage({
    storageState: await page.context().storageState(),
    javaScriptEnabled: false,
    viewport: { width: 320, height: 680 },
  });
  try {
    await native.goto(new URL(path + "/kontakty", page.url()).href);
    await expect(native.getByRole("heading", { name })).toBeVisible();
    await expect(native.getByRole("link", { name, exact: true })).toHaveAttribute(
      "href",
      path + "/kontakty/" + customer.id
    );
    await native.getByRole("searchbox").fill("pujcovna");
    await button(native, "Hledat").click();
    await expect(native.getByRole("link", { name: "+420 123 456 789" })).toBeVisible();
    const url = new URL(native.url());
    expect(url.pathname).toBe(path + "/kontakty");
    expect(url.searchParams.get("search")).toBe("pujcovna");
    expect(url.searchParams.has("view") || url.searchParams.has("business")).toBe(false);
    await native.getByRole("link", { name, exact: true }).click();
    await expect(native.getByRole("heading", { name, level: 1 })).toBeVisible();
    await expect(native.getByRole("region", { name: "Faktury kontaktu" })).toContainText(
      "Zatím tu nejsou žádné faktury",
      { useInnerText: true }
    );
    await native.goBack();
    await native.getByRole("link", { name: "Archiv", exact: true }).click();
    await expect(native).toHaveURL(/archived=true/);
    await expect(native.locator("main")).toContainText("Žádné záznamy.", { useInnerText: true });
  } finally {
    await native.close();
  }
});

test.describe("phone directory", () => {
  test.use({ extraHTTPHeaders: { "x-test-client": "127.0.0.6" } });

  test("ARES fills the customer form directly and keeps fields missing from the registry", async ({
    page,
  }) => {
    await openDirectory(page, "Kontakty");
    await page.setViewportSize({ width: 320, height: 680 });
    await button(page, "Nový kontakt").click();
    const name = page.getByLabel("Jméno nebo název firmy");
    const lookup = button(page, "Načíst z ARESu");
    await page.getByLabel("IČO", { exact: true }).fill("00123456");
    await name.fill("Ručně zadáno");
    await page.getByLabel("DIČ", { exact: true }).fill("CZ00123456");
    const email = page.getByLabel("Kontaktní e-mail", { exact: true });
    await email.fill("test@example.test");
    const release = Promise.withResolvers<void>();
    await page.route(/lookupCustomer/, async (route) => {
      await release.promise;
      await route.continue();
    });
    const city = page.getByLabel("Obec");
    const save = button(page, "Uložit kontakt");
    try {
      await lookup.click();
      await expect(lookup).toHaveAttribute("aria-busy", "true");
      await expect(save).toBeDisabled();
      await city.fill("Plzeň");
      await city.press("Enter");
      await expect(save).toBeDisabled();
    } finally {
      release.resolve();
    }
    await expect(save).toBeEnabled();
    await expect(name).toHaveValue("Zkušební dílna");
    await expect(city).toHaveValue("Plzeň");
    await expect(page.getByRole("dialog")).toHaveCount(1);
    await expect(page.getByLabel("Ulice a číslo")).toHaveValue("Jarní 12");
    await expect(page.getByLabel("DIČ", { exact: true })).toHaveValue("CZ00123456");
    await expect(email).toHaveValue("test@example.test");
    await save.click();
    await expect(page.getByRole("link", { name: "Zkušební dílna", exact: true })).toBeVisible();
  });

  test("catalog supports exact Czech prices, free items and recovery from the archive", async ({
    page,
  }) => {
    await installToolManager(page);
    await openDirectory(page, "Ceník");
    await page.setViewportSize({ width: 360, height: 800 });
    const name = "Školení zaměstnanců";
    const record = button(page, name);
    const dialog = page.getByRole("dialog");
    const price = dialog.getByLabel("Cena za jednotku");
    const search = page.getByRole("searchbox", { name: "Hledat položku" });

    await button(page, "Přidat položku").click();
    await expect(dialog).toHaveAttribute("data-slot", "sheet-content");
    await expect(dialog).toHaveAttribute("data-side", "bottom");
    const title = dialog.getByLabel("Název položky");
    const unit = dialog.getByLabel("Jednotka");
    await title.fill(name);
    await title.press("Tab");
    await expect(unit).toBeFocused();
    await expect(unit).toHaveValue("ks");
    await unit.press("Tab");
    await expect(price).toBeFocused();
    await price.press("Tab");
    await expect(dialog.getByLabel("Popis")).toBeFocused();
    await page.setViewportSize({ width: 900, height: 800 });
    await expect(dialog).toHaveAttribute("data-side", "right");
    await expect(dialog.getByLabel("Název položky")).toHaveValue(name);
    await page.setViewportSize({ width: 360, height: 800 });
    await expect(dialog).toHaveAttribute("data-side", "bottom");
    await dialog.getByLabel("Popis").fill("Vstupní kurz");
    await dialog.getByLabel("Jednotka").fill("osoba");
    await price.focus();
    await page.setViewportSize({ width: 360, height: 420 });
    await expect(price).toBeInViewport({ ratio: 1 });
    await expect(dialog.getByText("Pro položku zdarma zadejte 0.")).toBeInViewport({ ratio: 1 });
    await price.fill("700,295");
    await button(page, "Uložit položku").click();
    await expect(price).toHaveAttribute("aria-invalid", "true");
    await expect(price).toBeFocused();
    await page.setViewportSize({ width: 360, height: 800 });
    await price.fill("1 700,29");
    await button(page, "Uložit položku").click();
    await expect(record).toBeVisible();
    await page.reload();
    await expect(button(page, "Hledat v aplikaci")).toBeVisible();
    await expect(record).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      360
    );
    await search.fill("nenalezeno");
    await expect(record).toBeHidden();
    await search.fill("vstupni");
    await expect(record).toBeVisible();
    await search.clear();
    await record.click();
    await expect(price).toHaveValue("1700,29");
    await expect(dialog.getByLabel("Jednotka")).toHaveValue("osoba");
    await price.fill("0");
    // A browser agent changes another field while the form is open.
    await expectTools(page, true);
    const {
      items: [item],
    } = (await invoke(page, "list_catalog_items")) as { items: { id: string; version: number }[] };
    const changeDescription = (version: number, description: string) =>
      invoke(page, "update_catalog_item", {
        id: item.id,
        version,
        name,
        description,
        unit: "osoba",
        priceHalere: 170029,
      });
    expect(await changeDescription(item.version, "Nový popis")).toMatchObject({ version: 2 });
    await button(page, "Uložit změny").click();
    await button(page, "Porovnat změny").click();
    const review = page.getByRole("dialog", { name: "Porovnat změny" });
    await expect(review).toContainText("Nový popis");
    await expect(review.getByRole("radio")).toHaveCount(0);
    // A third change during review must still cause a conflict at the next save.
    expect(await changeDescription(2, "Poslední popis")).toMatchObject({ version: 3 });
    await button(page, "Použít ve formuláři").click();
    await expect(review).toBeHidden();
    await expect(dialog.getByLabel("Popis")).toHaveValue("Nový popis");
    await expect(price).toHaveValue("0");
    await button(page, "Uložit změny").click();
    await button(page, "Porovnat změny").click();
    await expect(review).toContainText("Poslední popis");
    await button(page, "Použít ve formuláři").click();
    await expect(review).toBeHidden();
    await expect(dialog.getByLabel("Popis")).toHaveValue("Poslední popis");
    await button(page, "Uložit změny").click();
    const prices = page.getByRole("list", { name: "Ceník" });
    await expect(prices.getByRole("definition").filter({ hasText: "zdarma" })).toBeVisible();
    await expect(prices.getByRole("definition").filter({ hasText: "osoba" })).toBeVisible();
    await archiveAndRestore(page, name, record);
  });
});
