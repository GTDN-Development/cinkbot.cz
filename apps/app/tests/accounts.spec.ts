import { register } from "./auth.ts";
import { messagesFor } from "./mailpit.ts";
import { checkSupplier, checkNativeSettings } from "./settings.ts";
import { currentProfile } from "./profile.ts";
import { installToolManager, expectTools, invoke } from "./webmcp.ts";
import { randomUUID } from "node:crypto";
import { customerRecord } from "@cinkbot/core/directory";
import { expect, test, type Page } from "@playwright/test";

test.use({ serviceWorkers: "block", extraHTTPHeaders: { "x-test-client": "127.0.0.2" } });

async function createBusiness(page: Page, name: string) {
  await page.getByLabel("Jméno nebo název firmy").fill(name);
  await page.getByRole("button", { name: /^(Pokračovat|Vytvořit profil)$/ }).click();
  await expect(page.getByRole("banner").getByText(name, { exact: true }).first()).toBeVisible();
  const { path } = await currentProfile(page);
  await expect(page).toHaveURL(path + "/zacit");
  await page
    .getByRole("navigation", { name: "Hlavní navigace" })
    .getByRole("link", { name: "Nastavení", exact: true })
    .click();
  await expect(page).toHaveURL(path + "/nastaveni/fakturacni-udaje");
}

function profileButton(page: Page, name: string) {
  return page.getByRole("button", { name: name + " · Přepnout fakturační profil" });
}

async function openTeam(page: Page) {
  const settings = page.getByRole("navigation", { name: "Nastavení" });
  await settings.getByRole("link", { name: "Tým a přístupy" }).click();
  await expect(page.getByText("Pozvat uživatele", { exact: true })).toBeVisible();
}

async function checkNavigation(page: Page) {
  const { path } = await currentProfile(page);
  await expect(page).toHaveURL(path + "/nastaveni/fakturacni-udaje");
  await expect(page.getByRole("button", { name: "Hledat v aplikaci" })).toBeVisible();
  // The keyboard shortcut is registered when the shell replaces its native switcher.
  await expect(
    page.locator("header button[aria-label*='Přepnout fakturační profil']")
  ).toBeVisible();
  await page.keyboard.press("Control+k");
  const dialog = page.getByRole("dialog", { name: "Hledat v aplikaci" });
  const search = dialog.getByRole("searchbox", { name: "Hledat stránku" });
  await expect(search).toBeFocused();
  await page.route(/\/remote\/[^/]+\/searchDirectory(\?|$)/, (route) => route.abort(), {
    times: 1,
  });
  await search.fill("nenalezeny zaznam");
  const retry = dialog.getByRole("button", { name: "Zkusit znovu" });
  await expect(retry).toBeVisible();
  await search.press("ArrowDown");
  await expect(retry).toBeFocused();
  await retry.press("Enter");
  await expect(search).toBeFocused();
  await expect(dialog.getByRole("status")).toContainText("Nic jsme nenašli.");
  await search.fill("faktury");
  await expect(dialog.getByRole("link").first()).toHaveAttribute("href", path + "/faktury");
  await search.fill("MCP");
  await expect(dialog.getByRole("link").first()).toHaveAttribute(
    "href",
    path + "/nastaveni/propojene-aplikace"
  );
  await expect(dialog.getByRole("status")).toContainText("Počet výsledků 1");
  await search.fill("prehled faktur");
  await search.press("ArrowDown");
  await expect(dialog.getByRole("link", { name: "Přehled faktur" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(dialog).toBeHidden();
  await expect(page).toHaveURL(path + "/faktury");

  const invoices = page.getByRole("navigation", { name: "Faktury" });
  await expect(invoices.getByRole("link", { name: "Přehled faktur" })).toHaveAttribute(
    "aria-current",
    "page"
  );
  const recurring = invoices.getByRole("link", { name: "Pravidelné faktury" });
  await recurring.click();
  await expect(recurring).toHaveAttribute("aria-current", "page");
  await expect(page).toHaveURL(path + "/faktury/pravidelne");

  const main = page.getByRole("navigation", { name: "Hlavní navigace" });
  await main.getByRole("link", { name: "Nastavení" }).click();
  await expect(invoices).toBeHidden();
  await openTeam(page);
  await expect(page).toHaveURL(path + "/nastaveni/tym");
}

test("the app root opens the last selected profile's overview across sign-ins", async ({
  page,
}) => {
  await page.setExtraHTTPHeaders({ "x-test-client": "127.0.0.217" });
  const email = `overview-${randomUUID()}@example.test`;
  await page.goto("/registrace");
  const password = await register(page, "Eva Testová", email);
  await expect(page).toHaveURL("/novy-profil");
  await createBusiness(page, "Zahrada");
  const garden = await currentProfile(page);
  await page.goto("/novy-profil/" + garden.slug);
  await createBusiness(page, "Ateliér");
  const studio = await currentProfile(page);
  const saved = (await page.context().cookies()).find(({ name }) =>
    name.startsWith("cb-profile-")
  )!;
  expect(saved.httpOnly).toBe(true);

  await page.goto("/");
  await expect(page).toHaveURL(studio.path);
  await profileButton(page, "Ateliér").click();
  await page.getByRole("button", { name: "Zahrada Vlastník" }).click();
  await expect(page).toHaveURL(garden.path);
  const latest = (await page.context().cookies()).find(({ name }) => name === saved.name)!;
  expect(latest.value).not.toBe(saved.value);
  // An old browser preference must never override a live session.
  await page.context().addCookies([saved]);
  await page.goto("/");
  await expect(page).toHaveURL(garden.path);
  await page.context().addCookies([latest]);
  await page.goto(studio.path + "/kontakty");
  await expect(page).toHaveURL(studio.path + "/kontakty");

  async function signInAgain() {
    await page.getByRole("button", { name: "Účet a odhlášení" }).click();
    await page.getByRole("menuitem", { name: "Odhlásit se" }).click();
    await page.getByLabel("E-mail").fill(email);
    await page.getByLabel("Heslo").fill(password);
    await page.getByRole("button", { name: "Přihlásit se", exact: true }).click();
  }
  await signInAgain();
  await expect(page).toHaveURL(garden.path);
  await expect(page.getByRole("heading", { name: "Přehled", exact: true })).toBeVisible();
  // No usable preference: fall back to the first accessible profile.
  await page.context().addCookies([{ ...latest, value: "invalid" }]);
  await signInAgain();
  await expect(page).toHaveURL(studio.path);
});

test("bookmarks and legacy links keep the requested profile after a rename and a switch", async ({
  page,
}) => {
  await page.setExtraHTTPHeaders({ "x-test-client": "127.0.0.7" });
  await page.goto("/registrace");
  const email = `paths-${randomUUID()}@example.test`;
  const password = await register(page, "Eva Testová", email);
  await createBusiness(page, "Účetní dílna");
  const first = await currentProfile(page);
  expect(first.slug).toBe("ucetni-dilna");
  const bookmark = first.path + "/nastaveni/fakturacni-udaje";
  await expect(page).toHaveURL(bookmark);
  await page.goto(first.path + "/nastaveni");
  await expect(page).toHaveURL(bookmark);
  await page.getByLabel("Jméno a příjmení nebo název firmy").fill("Nový název");
  await page.getByRole("button", { name: "Uložit fakturační profil" }).click();
  await expect(profileButton(page, "Nový název")).toBeVisible();
  await expect(page).toHaveURL(bookmark);

  await page.goto("/novy-profil/" + first.slug);
  await createBusiness(page, "Jiný profil");
  const second = await currentProfile(page);
  expect(second.id).not.toBe(first.id);
  await page.goto(bookmark);
  await expect(profileButton(page, "Nový název")).toBeVisible();
  expect(await currentProfile(page)).toEqual(first);
  await page.goto("/?business=" + first.id + "&view=customers&search=zkouska");
  await expect(page).toHaveURL(first.path + "/kontakty?search=zkouska");
  await expect(page.getByRole("searchbox", { name: "Hledat kontakt" })).toHaveValue("zkouska");
  expect(await currentProfile(page)).toEqual(first);
  const desktop = page.viewportSize()!;
  const company = (name: string) => page.getByRole("main").getByText(name, { exact: true });
  await expect(company("Nový název")).toBeHidden();
  await page.setViewportSize({ width: 375, height: 812 });
  await expect(company("Nový název")).toBeInViewport();
  await page.goto(second.path);
  await expect(page).toHaveURL(second.path);
  expect(await currentProfile(page)).toEqual(second);
  await expect(company("Jiný profil")).toBeInViewport();
  await page.setViewportSize(desktop);

  const recordId = randomUUID();
  const filters = "?search=A%26B&archived=true&offset=25&record=" + recordId;
  const legacy = await page.request.get(first.path + "/klienti" + filters, { maxRedirects: 0 });
  expect(legacy.status()).toBe(308);
  expect(legacy.headers().location).toBe(first.path + "/kontakty" + filters);
  const record = await page.request.get(legacy.headers().location, { maxRedirects: 0 });
  expect(record.status()).toBe(303);
  expect(record.headers().location).toBe(first.path + "/kontakty/" + recordId);

  async function signInFrom(url: string) {
    await page.context().clearCookies();
    await page.goto(url);
    await page.getByLabel("E-mail").fill(email);
    await page.getByLabel("Heslo").fill(password);
    await page.getByRole("button", { name: "Přihlásit se", exact: true }).click();
  }

  await signInFrom(first.path + "/cenik");
  await expect(page).toHaveURL(first.path + "/cenik");
  await expect(page.getByRole("heading", { name: "Ceník" })).toBeVisible();
  expect(await currentProfile(page)).toEqual(first);
  await signInFrom(first.path + "/klienti?search=A%26B&archived=true");
  await expect(page).toHaveURL(first.path + "/kontakty?search=A%26B&archived=true");
  await expect(page.getByRole("searchbox")).toHaveValue("A&B");
  expect(await currentProfile(page)).toEqual(first);
  await signInFrom("/?business=" + second.id + "&view=customers&archived=true&limit=50");
  await expect(page).toHaveURL(second.path + "/kontakty?archived=true&limit=50");
  expect(await currentProfile(page)).toEqual(second);

  // With scripting enabled, the server-rendered settings should already look
  // like an unchanged form while the browser is still downloading JavaScript.
  const scripts = /\.js(\?|$)/;
  const hydrate = Promise.withResolvers<void>();
  await page.route(scripts, async (route) => {
    await hydrate.promise;
    await route.continue();
  });
  try {
    await page.goto(bookmark, { waitUntil: "commit" });
    await expect(page.getByRole("radiogroup", { name: "Režim DPH" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Načíst z ARESu" })).toBeDisabled();
    await expect(page.getByRole("button", { name: "Uložit fakturační profil" })).toBeHidden();
  } finally {
    hydrate.resolve();
    await page.unrouteAll({ behavior: "wait" });
  }
  await expect(profileButton(page, "Nový název")).toBeVisible();
  const address = page.getByLabel("Adresa profilu", { exact: true });
  const changeAddress = page.getByRole("button", { name: "Uložit fakturační profil" });
  await expect(address).toHaveValue(first.slug);
  await address.fill("nedokoncena-zmena");
  await page.getByRole("link", { name: "Kontakty", exact: true }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Zůstat" }).click();
  await expect(page).toHaveURL(bookmark);
  await expect(address).toHaveValue("nedokoncena-zmena");
  await page.setViewportSize({ width: 360, height: 800 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  const city = page.getByLabel("Obec");
  await city.fill("Plzeň");
  await address.fill(second.slug);
  await changeAddress.click();
  await expect(page.getByText("Tato adresa je už obsazená. Zvolte jinou.")).toBeVisible();
  await expect(address).toBeFocused();
  await expect(page).toHaveURL(bookmark);
  await expect(city).toHaveValue("Plzeň");
  // An unavailable slug must not partially commit other changes in the same form.
  const check = await page.context().newPage();
  await check.goto(bookmark);
  await expect(check.getByLabel("Obec")).toHaveValue("");
  await check.close();
  const slug = "nova-ucetni-dilna";
  await address.fill(slug);
  await changeAddress.click();
  const path = "/p/" + slug;
  await expect(page).toHaveURL(path + "/nastaveni/fakturacni-udaje");
  await page.reload();
  await expect(address).toHaveValue(slug);
  await expect(city).toHaveValue("Plzeň");
  await page.goto(first.path + "/klienti?search=zkouska&archived=true");
  await expect(page).toHaveURL(path + "/kontakty?search=zkouska&archived=true");
  expect(await currentProfile(page)).toEqual({ id: first.id, path, slug });
  await page.goto("/novy-profil/" + first.slug);
  await expect(page).toHaveURL("/novy-profil/" + slug);
});

test("settings keep the active section across profile switches on desktop and mobile", async ({
  page,
}) => {
  await page.setExtraHTTPHeaders({ "x-test-client": "127.0.0.93" });
  await page.goto("/registrace");
  await register(page, "Eva Nová", `navigation-${randomUUID()}@example.test`);
  await createBusiness(page, "Dílna");
  const first = await currentProfile(page);
  await page.goto("/novy-profil/" + first.slug);
  await createBusiness(page, "Ateliér");
  const second = await currentProfile(page);
  const settings = page.getByRole("navigation", { name: "Nastavení" });
  const mainSettings = page
    .getByRole("navigation", { name: "Hlavní navigace" })
    .getByRole("link", { name: "Nastavení" });
  const section = (name: string) => settings.getByRole("link", { name, exact: true });
  const bank = page.getByLabel("Číslo účtu a kód banky");
  await section("Banka a platby").click();
  await bank.fill("123456796/0100");
  await page.getByRole("button", { name: "Uložit změny" }).click();
  await expect(page.getByRole("status")).toContainText("Uloženo v");
  await profileButton(page, "Ateliér").click();
  await page.getByRole("button", { name: /Dílna.*Vlastník/ }).click();
  await expect(page).toHaveURL(first.path + "/nastaveni/banka");
  await expect(section("Banka a platby")).toHaveAttribute("aria-current", "page");
  await expect(bank).toHaveValue("");
  await profileButton(page, "Dílna").click();
  await page.getByRole("link", { name: "Upravit fakturační profil" }).click();
  await expect(page).toHaveURL(first.path + "/nastaveni/fakturacni-udaje");
  await expect(mainSettings).toHaveAttribute("aria-current", "page");
  await expect(section("Fakturační profil")).toHaveAttribute("aria-current", "page");
  await expect(page.getByLabel("Adresa profilu")).toHaveValue(first.slug);
  await expect(page.getByLabel("Současné heslo")).toHaveCount(0);
  await section("Osobní účet").click();
  await expect(mainSettings).toHaveAttribute("aria-current", "page");
  await expect(section("Osobní účet")).toHaveAttribute("aria-current", "page");
  await expect(page.getByLabel("Současné heslo")).toBeVisible();
  await expect(page.getByLabel("Adresa profilu")).toHaveCount(0);

  await page.setViewportSize({ width: 375, height: 800 });
  const picker = settings.locator("summary");
  await expect(picker).toContainText("Osobní účet");
  await profileButton(page, "Dílna").click();
  await page.getByRole("button", { name: /Ateliér.*Vlastník/ }).click();
  await expect(page).toHaveURL(second.path + "/nastaveni/ucet");
  await expect(picker).toContainText("Osobní účet");
  await expect(page.getByLabel("Jméno a příjmení")).toHaveValue("Eva Nová");
  await picker.click();
  await section("Banka a platby").click();
  await expect(picker).toContainText("Banka a platby");
  await expect(bank).toHaveValue("123456796/0100");
  await profileButton(page, "Ateliér").click();
  await page.getByRole("link", { name: "Upravit fakturační profil" }).click();
  await expect(page).toHaveURL(second.path + "/nastaveni/fakturacni-udaje");
  await expect(picker).toContainText("Fakturační profil");
  const address = page.getByLabel("Adresa profilu");
  await expect(address).toHaveValue(second.slug);
  await address.fill("rozpracovano");
  await profileButton(page, "Ateliér").click();
  await page.getByRole("button", { name: /Dílna.*Vlastník/ }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Zůstat" }).click();
  await expect(page.getByRole("dialog", { name: "Fakturační profily" })).toHaveCount(0);
  await expect(address).toHaveValue("rozpracovano");
  await page.getByRole("button", { name: "Zrušit změny" }).click();
  await page.getByLabel("DIČ (nepovinné)").scrollIntoViewIfNeeded();
  await expect(picker).toBeInViewport();
  await picker.click();
  await section("Osobní účet").click();
  await expect(picker).toContainText("Osobní účet");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
});

test("settings finish an in-flight save before switching profiles or sections", async ({
  page,
}) => {
  await page.setExtraHTTPHeaders({ "x-test-client": "127.0.0.94" });
  await page.goto("/registrace");
  await register(page, "Eva Nová", `save-switch-${randomUUID()}@example.test`);
  await createBusiness(page, "Dílna");
  const first = await currentProfile(page);
  await page.goto("/novy-profil/" + first.slug);
  await createBusiness(page, "Ateliér");

  async function hold(pattern: RegExp) {
    const release = Promise.withResolvers<void>();
    await page.route(
      pattern,
      async (route) => {
        await release.promise;
        await route.continue();
      },
      { times: 1 }
    );
    return release.resolve;
  }
  const save = await hold(/saveSupplierSettings/);
  const switchProfile = await hold(/switchBusiness/);
  const address = page.getByLabel("Adresa profilu");
  try {
    await address.fill("novy-atelier");
    await page.getByRole("button", { name: "Uložit fakturační profil" }).click();
    await profileButton(page, "Ateliér").click();
    await page.getByRole("button", { name: /Dílna.*Vlastník/ }).click();
    await expect(page.getByRole("button", { name: /Přepínám profil/ })).toBeVisible();
    save();
    await expect(page).toHaveURL("/p/novy-atelier/nastaveni/fakturacni-udaje");
  } finally {
    save();
    switchProfile();
  }
  await expect(page).toHaveURL(first.path + "/nastaveni/fakturacni-udaje");
  await expect(address).toHaveValue(first.slug);

  const settings = page.getByRole("navigation", { name: "Nastavení" });
  await settings.getByRole("link", { name: "Osobní účet" }).click();
  await expect(page).toHaveURL(first.path + "/nastaveni/ucet");
  const savePersonal = await hold(/saveProfile/);
  try {
    await page.getByLabel("Jméno a příjmení", { exact: true }).fill("Eva Zelená");
    await page.getByRole("button", { name: "Uložit profil" }).click();
    await settings.getByRole("link", { name: "Banka a platby" }).click();
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
  } finally {
    savePersonal();
  }
  await expect(page).toHaveURL(first.path + "/nastaveni/banka");
  await expect(
    settings.getByText("Eva Zelená", { exact: true }).filter({ visible: true })
  ).toHaveCount(1);
});

test("manual edits and ARES imports stay local until the user saves", async ({ page }) => {
  await page.setExtraHTTPHeaders({ "x-test-client": "127.0.0.6" });
  await page.clock.install();
  await page.goto("/registrace");
  await register(page, "Eva Testová", `settings-${randomUUID()}@example.test`);
  await createBusiness(page, "Původní firma");
  let saves = 0;
  page.on("request", (request) => {
    if (request.method() === "POST" && request.url().includes("saveSupplierSettings")) saves++;
  });
  const city = page.getByLabel("Obec");
  const status = page.getByRole("status");
  await page.getByLabel("IČO", { exact: true }).fill("00123456");
  await page.getByRole("button", { name: "Načíst z ARESu" }).click();
  await expect(city).toHaveValue("Brno");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.clock.fastForward(5000);
  await expect(status).toContainText(/neuložené změny/i);
  await page.getByRole("button", { name: "Zrušit změny" }).click();
  await expect(city).toHaveValue("");
  await city.fill("Olomouc");
  await page.clock.fastForward(5000);
  await expect(status).toContainText(/neuložené změny/i);
  expect(saves).toBe(0);

  // Hold the first save open while the user continues editing.
  const release = Promise.withResolvers<void>();
  await page.route(
    /saveSupplierSettings/,
    async (route) => {
      await release.promise;
      await route.continue();
    },
    { times: 1 }
  );
  await page.getByRole("button", { name: "Uložit fakturační profil" }).click();
  await expect(status).toContainText("Ukládám");
  await city.fill("Praha");
  release.resolve();
  await expect(status).toContainText(/neuložené změny/i);
  await page.clock.fastForward(5000);
  await expect(city).toHaveValue("Praha");
  await page.getByRole("button", { name: "Zrušit změny" }).click();
  await expect(status).toContainText("Uloženo v");
  await expect(city).toHaveValue("Olomouc");
  expect(saves).toBe(1);
  await page.reload();
  await expect(city).toHaveValue("Olomouc");
  await expect(page.getByLabel("IČO", { exact: true })).toHaveValue("");
});

test("membership is limited to the invited business and ends on the next request", async ({
  page: owner,
  browser,
}) => {
  // This includes two accounts, several profiles and mobile sharing in a second tab.
  test.slow();
  const id = randomUUID().slice(0, 8);
  const memberEmail = `member-${id}@example.test`;
  const shared = `Tiskárna ${id}`;
  const other = "Jana Majitelka";
  const sharedCustomer = "Kontakt tiskárny";
  const privateCustomer = "Osobní kontakt";

  await installToolManager(owner);
  await owner.goto("/registrace");
  await register(owner, "Jana Majitelka", `owner-${id}@example.test`);
  await expect(owner.getByLabel("Jméno nebo název firmy")).toHaveValue("Jana Majitelka");
  await owner.getByRole("button", { name: "Pokračovat" }).click();
  await expect(profileButton(owner, other)).toBeVisible();
  await expectTools(owner, true);
  const personal = await currentProfile(owner);
  const privateContact = customerRecord.parse(
    await invoke(owner, "create_customer", { name: privateCustomer, ico: "00123456" })
  );
  expect(privateContact.version).toBe(1);
  await profileButton(owner, other).click();
  await owner.getByRole("link", { name: "Přidat profil" }).click();
  await expect(owner).toHaveURL("/novy-profil/" + personal.slug);
  await createBusiness(owner, shared);
  await expect(profileButton(owner, shared)).toBeVisible();
  await expectTools(owner, true);
  const company = await currentProfile(owner);
  const sharedContact = customerRecord.parse(
    await invoke(owner, "create_customer", {
      name: sharedCustomer,
      ico: "00123456",
      email: "billing@example.test",
      note: "Čtvrtletní vyúčtování",
    })
  );
  expect(sharedContact.version).toBe(1);
  const item = "Příprava tisku";
  expect(
    await invoke(owner, "create_catalog_item", { name: item, unit: "hod", priceHalere: 85000 })
  ).toMatchObject({ name: item });
  const secondTab = await owner.context().newPage();
  await secondTab.goto(owner.url());
  await expect(profileButton(secondTab, shared)).toBeVisible();
  await secondTab.getByLabel("Obec").fill("Neuložená obec");
  await profileButton(secondTab, shared).click();
  await secondTab.getByRole("button", { name: other + " Vlastník" }).click();
  await secondTab.getByRole("alertdialog").getByRole("button", { name: "Zahodit změny" }).click();
  await expect(profileButton(secondTab, other)).toBeVisible();
  await owner.reload();
  await expect(profileButton(owner, shared)).toBeVisible();
  await expect(owner.getByLabel("Obec")).toHaveValue("");
  await checkSupplier(owner, secondTab);
  await checkNavigation(owner);
  await checkMobileSharing(secondTab);
  await secondTab.close();
  await owner.getByText("Pozvat uživatele", { exact: true }).click();
  await owner.getByLabel("E-mail").fill(memberEmail);
  const rolePicker = owner.getByRole("combobox", { name: "Role v profilu" });
  const hints = owner.locator("#roles-hint");
  await rolePicker.selectOption("clerk");
  await expect(hints.getByText(/Fakturant může vystavovat/)).toBeVisible();
  await rolePicker.selectOption("accountant");
  await expect(hints.getByText(/Fakturant může vystavovat/)).toBeHidden();
  await expect(hints.getByText(/Účetní může zamykat/)).toBeVisible();
  const releaseInvite = Promise.withResolvers<void>();
  await owner.route(
    (url) => url.searchParams.has("/inviteMember"),
    async (route) => {
      await releaseInvite.promise;
      await route.abort();
    },
    { times: 1 }
  );
  try {
    await owner.getByRole("button", { name: "Odeslat pozvánku" }).click();
    await expect(owner.getByRole("button", { name: "Odesílám pozvánku…" })).toBeDisabled();
  } finally {
    releaseInvite.resolve();
  }
  await expect(owner.getByRole("alert")).toContainText("Změnu přístupu se nepodařilo ověřit");
  await expect(owner.getByLabel("E-mail")).toHaveValue(memberEmail);
  await expect(owner.getByRole("combobox", { name: "Role v profilu" })).toHaveValue("accountant");
  await owner.getByRole("button", { name: "Odeslat pozvánku" }).click();
  const link = await owner.getByLabel("Odkaz na pozvánku").inputValue();
  await expect(owner.getByText("Pozvánka odeslána", { exact: true })).toBeVisible();
  const [delivery] = await messagesFor(owner.request, memberEmail);
  expect(delivery!.subject).toBe("Pozvánka k fakturaci v Cinkbotu");
  const { Text } = await (await owner.request.get(delivery!.url)).json();
  expect(Text).toContain(link);
  expect(Text).toContain(shared);
  expect(new URL(link).origin).toBe(new URL(owner.url()).origin);
  expect(new URL(link).pathname).toMatch(/^\/pozvanka\/[\w-]+$/);

  const member = await browser.newPage({ viewport: { width: 390, height: 844 } });
  try {
    await installToolManager(member);
    await member.goto(link);
    await member.getByRole("link", { name: "Vytvořit účet" }).click();
    await register(member, "Eva Účetní", memberEmail);
    await expect(member.getByRole("heading", { name: "Pozvánka k fakturaci" })).toBeVisible();
    await expect(member.getByText(shared, { exact: true })).toBeVisible();
    await expect(member.getByText("Účetní", { exact: true })).toBeVisible();
    await expect(member.getByText(/Kontakty a ceník můžete prohlížet a exportovat/)).toBeVisible();
    await member.getByRole("button", { name: "Přijmout pozvánku" }).click();
    await expect(profileButton(member, shared)).toBeVisible();
    await expect(member.getByRole("heading", { name: "Váš přístup" })).toBeVisible();
    await expect(member).toHaveURL(company.path + "/nastaveni/tym");
    expect(await currentProfile(member)).toEqual(company);
    await member.goto("/");
    await expect(member).toHaveURL(company.path);
    await expect(member.getByRole("heading", { name: "Přehled", exact: true })).toBeVisible();
    await member.goto(company.path + "/zacit");
    await expect(member).toHaveURL(company.path + "/nastaveni/tym");
    await expect(member.getByRole("progressbar")).toHaveCount(0);
    const appearance = company.path + "/nastaveni/vzhled-faktur";
    await member.goto(appearance);
    await expect(member).toHaveURL(company.path + "/nastaveni/tym");
    await expect(member.getByRole("link", { name: "Vzhled faktur" })).toHaveCount(0);
    await expectTools(member, false);
    await member.getByRole("button", { name: "Hledat v aplikaci" }).click();
    const palette = member.getByRole("dialog", { name: "Hledat v aplikaci" });
    await expect(palette.getByRole("link", { name: "Váš přístup" })).toBeVisible();
    await expect(
      palette.getByRole("link", { name: /Nov[áý] |Vzhled faktur|Historie plateb/ })
    ).toHaveCount(0);
    await palette.getByRole("searchbox").fill("nova pravidelna faktura");
    await expect(palette.getByRole("status")).toContainText("Nic jsme nenašli.");
    await member.keyboard.press("Escape");
    await expect(palette).toBeHidden();
    const sample = await member.request.post(appearance + "/nahled", {
      headers: { origin: new URL(member.url()).origin },
      data: { template: "classic-v1", color: "plum", qrPayment: true },
    });
    expect(sample.status()).toBe(403);
    for (const url of [
      personal.path + "/kontakty",
      personal.path + "/kontakty/" + privateContact.id,
      company.path + "/kontakty/" + privateContact.id,
      personal.path + "/klienti",
      "/?business=" + personal.id + "&view=customers",
    ]) {
      const forbidden = await member.request.get(url);
      expect(forbidden.status()).toBe(404);
      expect(await forbidden.text()).not.toContain(privateCustomer);
    }
    await expectTools(member, false);
    expect(await member.evaluate(() => window.testTools.has("set_invoice_lock"))).toBe(true);
    expect(await invoke(member, "list_customers")).toMatchObject({
      total: 1,
      items: [{ name: sharedCustomer }],
    });
    await member.getByRole("main").getByRole("link", { name: "Kontakty", exact: true }).click();
    await expect(member.getByRole("heading", { name: "Kontakty" })).toBeVisible();
    await expect(member.getByRole("button", { name: "Nový kontakt" })).toHaveCount(0);
    await member.getByRole("link", { name: sharedCustomer, exact: true }).click();
    await expect(member).toHaveURL(company.path + "/kontakty/" + sharedContact.id);
    const details = member.getByRole("main");
    await expect(details.getByRole("heading", { name: sharedCustomer, exact: true })).toBeVisible();
    await expect(details).toContainText("Jen pro čtení");
    await expect(details).toContainText("Čtvrtletní vyúčtování");
    await expect(details.getByRole("link", { name: "billing@example.test" })).toHaveAttribute(
      "href",
      "mailto:billing@example.test"
    );
    await expect(details.getByRole("button", { name: "Upravit" })).toHaveCount(0);
    await expect(details.getByRole("link", { name: "Nová faktura" })).toHaveCount(0);
    await member.goto(company.path + "/cenik");
    await member.getByRole("button", { name: item, exact: true }).click();
    const sheet = member.getByRole("dialog", { name: item });
    await expect(sheet).toHaveAttribute("data-slot", "sheet-content");
    await expect(sheet).toContainText("Jen pro čtení");
    await expect(sheet).toContainText("850 Kč");
    await expect(sheet.getByRole("textbox")).toHaveCount(0);
    await sheet.getByRole("button", { name: "Zavřít" }).click();
    await expect(sheet).toBeHidden();
    const csv = await member.request.get("/directory.csv?view=customers&business=" + company.id);
    expect(csv.ok()).toBe(true);
    expect(await csv.text()).toContain(sharedCustomer);
    expect(await csv.text()).not.toContain(privateCustomer);
    expect(await csv.text()).not.toContain("Čtvrtletní vyúčtování");
    await expect(member.getByText(other, { exact: true })).toHaveCount(0);
    await expect(member.getByText("Pozvat uživatele", { exact: true })).toHaveCount(0);
    const response = await member.goto(company.path + "/nastaveni/banka");
    await expect(member).toHaveURL(company.path + "/nastaveni/tym");
    expect(await response?.text()).not.toContain("123456796/0100");
    await expect(member.getByRole("heading", { name: "Váš přístup" })).toBeVisible();

    await owner.reload();
    await expect(profileButton(owner, shared)).toBeVisible();
    const teammate = owner.getByRole("listitem").filter({ hasText: memberEmail });
    const role = teammate.getByRole("combobox");
    const saveRole = teammate.getByRole("button", { name: /^Uložit roli pro/ });
    await expect(role).toHaveValue("accountant");
    await expect(saveRole).toBeHidden();
    await role.selectOption("clerk");
    await expect(saveRole).toBeVisible();
    await role.selectOption("accountant");
    await expect(saveRole).toBeHidden();
    await role.selectOption("clerk");
    await owner.route(
      (url) => url.searchParams.has("/changeRole"),
      (route) => route.abort(),
      { times: 1 }
    );
    await saveRole.click();
    await expect(owner.getByRole("alert")).toContainText("Změnu přístupu se nepodařilo ověřit");
    await expect(role).toHaveValue("clerk");
    await saveRole.click();
    await expect(owner.getByRole("status")).toContainText("Role byla změněna");
    await expect(role).toHaveValue("clerk");
    await expect(saveRole).toBeHidden();
    // A role change in a different session must reach the shell on SPA navigation.
    await member.getByRole("button", { name: "Otevřít nabídku" }).click();
    await member
      .getByRole("navigation", { name: "Hlavní navigace" })
      .getByRole("link", { name: "Kontakty" })
      .click();
    await expect(member.getByRole("button", { name: "Nový kontakt" })).toBeVisible();
    await expectTools(member, true);
    expect(await member.evaluate(() => window.testTools.has("set_invoice_lock"))).toBe(false);
    await member.goto(company.path + "/nastaveni/tym");
    await expect(member.getByText("Fakturant", { exact: true }).first()).toBeVisible();
    await expectTools(member, true);
    expect(await invoke(member, "create_customer", { name: "Kontakt fakturanta" })).toMatchObject({
      version: 1,
    });
    await teammate.getByRole("button", { name: "Odebrat přístup" }).click();
    const confirmation = owner.getByRole("alertdialog");
    await expect(confirmation).toContainText(memberEmail);
    await confirmation.getByRole("button", { name: "Odebrat přístup" }).click();
    await expect(teammate).toHaveCount(0);
    expect(await invoke(member, "create_customer", { name: "Bez přístupu" })).toEqual({
      code: "access_denied",
    });

    const revoked = await member.reload();
    expect(revoked?.status()).toBe(404);
    await expect(member.locator("#main[data-profile-id]")).toHaveCount(0);
    await member.getByRole("link", { name: "Zpět do aplikace" }).click();
    await expect(
      member.getByRole("button", { name: /^(Pokračovat|Vytvořit profil)$/ })
    ).toBeVisible();
    await expect(member.getByText(shared, { exact: true })).toHaveCount(0);
  } finally {
    await member.close();
  }
});

test("sign-in recovery and invitations pinned to a tab work without JavaScript", async ({
  browser,
  baseURL,
}) => {
  const context = await browser.newContext({ javaScriptEnabled: false, baseURL });
  const page = await context.newPage();
  const email = `signin-${randomUUID()}@example.test`;
  try {
    await page.goto("/registrace");
    const password = await register(page, "Test přihlášení", email);
    await createBusiness(page, "Zahradnictví Test");
    await checkNativeSettings(page);
    const first = await currentProfile(page);
    const logout = page.getByRole("button", { name: "Odhlásit se" });
    await expect(logout).toBeVisible();
    const desktop = page.viewportSize()!;
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(logout).toBeInViewport();
    await logout.click();
    await page.setViewportSize(desktop);
    await page.getByLabel("E-mail").fill(email);
    await page.getByLabel("Heslo").fill(randomUUID());
    await page.getByRole("button", { name: "Přihlásit se" }).click();
    await expect(page.getByRole("alert")).toContainText("E-mail nebo heslo nesouhlasí");
    await expect(page.getByLabel("E-mail")).toHaveValue(email);
    await page.getByLabel("Heslo").fill(password);
    await page.getByRole("button", { name: "Přihlásit se" }).click();
    const switcher = (tab: Page) =>
      tab.getByRole("banner").locator("summary").filter({ hasText: "Zahradnictví Test" });
    const firstProfile = switcher(page);
    await expect(firstProfile).toBeVisible();
    await expect(page).toHaveURL(first.path);
    await page.goto(first.path + "/nastaveni");
    await expect(page).toHaveURL(first.path + "/nastaveni/fakturacni-udaje");
    const anotherTab = await page.context().newPage();
    await anotherTab.goto(page.url());
    await switcher(anotherTab).click();
    await anotherTab.getByRole("link", { name: "Přidat profil" }).click();
    await createBusiness(anotherTab, "Druhá firma");
    await anotherTab.close();
    await openTeam(page);
    await page.getByText("Pozvat uživatele").click();
    await page.getByLabel("E-mail").fill("team@example.test");
    await page.getByRole("combobox").selectOption("accountant");
    await page.getByRole("button", { name: "Odeslat pozvánku" }).click();
    await expect(firstProfile).toBeVisible();
    await expect(page.getByLabel("Odkaz na pozvánku")).toBeVisible();
    await page.locator("summary").filter({ hasText: "Zrušit pozvánku" }).click();
    await page.getByRole("button", { name: "Zrušit pozvánku", exact: true }).click();
    await expect(page.getByRole("status")).toContainText("Pozvánka byla zrušena");
  } finally {
    await context.close();
  }
});

test("a delayed failed sign-in keeps the form and allows a retry", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 680 });
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Zobrazit znaky" })).toBeEnabled();
  const email = page.getByLabel("E-mail");
  const password = page.getByLabel("Heslo");
  const signIn = page.getByRole("button", { name: "Přihlásit se", exact: true });
  await email.fill("retry@example.test");
  await password.fill("short");
  const held = Promise.withResolvers<void>();
  await page.route(
    (url) => url.searchParams.has("/signIn"),
    async (route) => {
      await held.promise;
      await route.abort();
    },
    { times: 1 }
  );
  try {
    await signIn.click();
    await expect(page.getByRole("button", { name: "Přihlašuji…" })).toBeDisabled();
    await expect(email).not.toBeEditable();
  } finally {
    held.resolve();
  }
  await expect(page.getByRole("alert")).toContainText("Zkontrolujte připojení");
  await expect(email).toHaveValue("retry@example.test");
  await expect(password).toHaveValue("short");
  await signIn.click();
  await expect(password).toBeFocused();
  await expect(password).toHaveAccessibleDescription("Heslo musí mít 10 až 128 znaků.");
});

test("the password label and recovery link have separate click targets", async ({ page }) => {
  await page.goto("/");
  const label = page.getByText("Heslo", { exact: true });
  const recovery = page.getByRole("link", { name: "Zapomněli jste heslo?" });
  await expect(recovery).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  for (const width of [320, 427, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    const left = await label.boundingBox();
    const right = await recovery.boundingBox();
    expect(left!.x + left!.width).toBeLessThan(right!.x);
    await label.click();
    await expect(page.getByLabel("Heslo", { exact: true })).toBeFocused();
  }
  await recovery.click();
  await expect(page).toHaveURL("/zapomenute-heslo");
});

test("keyboard focus follows the input and password group, errors describe the right field", async ({
  page,
  browserName,
}) => {
  await page.goto("/");
  const email = page.getByLabel("E-mail");
  const password = page.getByLabel("Heslo");
  await page.keyboard.press("Tab");
  await expect(email).toBeFocused();
  await expect(email).toHaveCSS("box-shadow", /0px 0px 0px 3px/);
  const border = await email.evaluate((element) => getComputedStyle(element).borderColor);
  await email.fill("test@example.test");
  await page.keyboard.press("Tab");
  await expect(password).toBeFocused();
  const group = page.locator('[data-slot="input-group"]');
  await expect(group).toHaveCSS("border-color", border);
  await expect(group).toHaveCSS("box-shadow", /0px 0px 0px 3px/);
  await expect(password).toHaveCSS("border-width", "0px");
  await password.fill("short");
  // WebKit on macOS uses Option+Tab to include buttons in keyboard navigation.
  await page.keyboard.press(
    browserName === "webkit" && process.platform === "darwin" ? "Alt+Tab" : "Tab"
  );
  await expect(page.getByRole("button", { name: "Zobrazit znaky" })).toBeFocused();
  await page.keyboard.press("Space");
  await expect(password).toHaveAttribute("type", "text");
  await page.getByRole("button", { name: "Přihlásit se" }).click();
  await expect(password).toHaveAttribute("aria-invalid", "true");
  await expect(password).toHaveAccessibleDescription("Heslo musí mít 10 až 128 znaků.");
  await expect(email).toHaveValue("test@example.test");
});

async function checkMobileSharing(page: Page) {
  await page.setViewportSize({ width: 360, height: 800 });
  const trigger = page.getByRole("button", { name: "Otevřít nabídku" });
  const menu = page.getByRole("dialog", { name: "Nabídka" });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  await page.getByLabel("Obec").fill("Olomouc");
  await page.getByRole("button", { name: "Uložit fakturační profil" }).click();
  await expect(page.getByRole("status")).toContainText("Uloženo v");
  await trigger.click();
  await menu.getByRole("link", { name: "Kontakty" }).click();
  await expect(menu).toBeHidden();
  await expect(page).toHaveURL(/\/p\/[a-z0-9-]+\/kontakty$/);
  await trigger.click();
  await menu.getByRole("link", { name: "Nastavení" }).click();
  await expect(menu).toBeHidden();
  await expect(page.getByLabel("Obec")).toHaveValue("Olomouc");
  const settings = page.getByRole("navigation", { name: "Nastavení" });
  await settings.locator("summary").filter({ hasText: "Fakturační profil" }).click();
  await openTeam(page);
  await page.getByText("Porovnat oprávnění rolí").click();
  await expect(page.getByRole("term").filter({ hasText: "Účetní" })).toBeVisible();
  await page.getByText("Pozvat uživatele").click();
  // The disposable SMTP server only accepts recipients at example.test.
  await page.getByLabel("E-mail").fill("ucetni@example.invalid");
  await page.getByRole("combobox").selectOption("accountant");
  await page.getByRole("button", { name: "Odeslat pozvánku" }).click();
  await expect(page.getByText("Odeslání pozvánky se nepodařilo potvrdit")).toBeVisible();
  await expect(page.getByLabel("Odkaz na pozvánku")).toBeVisible();
  await expect(page.getByRole("listitem").filter({ hasText: "Čeká na přijetí" })).toContainText(
    "Účetní"
  );
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  await page.getByRole("button", { name: "Zrušit pozvánku" }).click();
  const dialog = page.getByRole("alertdialog");
  await dialog.getByRole("button", { name: "Zpět" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText("Čeká na přijetí")).toBeVisible();
  await page.getByRole("button", { name: "Zrušit pozvánku" }).click();
  await dialog.getByRole("button", { name: "Zrušit pozvánku" }).click();
  await expect(page.getByText("Čeká na přijetí")).toHaveCount(0);
}
