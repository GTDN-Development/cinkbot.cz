import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { register } from "./auth.ts";
import { currentProfile } from "./profile.ts";

test.use({ serviceWorkers: "block", extraHTTPHeaders: { "x-test-client": "127.0.0.10" } });

test("a failed sign-out keeps the invoice guard and a first save freezes edits until the draft loads", async ({
  page,
}) => {
  await page.setExtraHTTPHeaders({ "x-test-client": "127.0.0.212" });
  await page.goto("/registrace");
  await register(page, "Rozpracovaná faktura", `leaving-${randomUUID()}@example.test`);
  await page.getByRole("button", { name: "Pokračovat" }).click();
  await expect(page.getByLabel("Obec")).toBeVisible();
  const { path } = await currentProfile(page);
  const list = path + "/faktury";
  await page.goto(list + "/nova");
  const note = page.getByLabel("Poznámka");
  const confirm = page.getByRole("alertdialog");
  await expect(page.getByRole("button", { name: "Účet a odhlášení" })).toBeVisible();
  await note.fill("Rozpracováno");
  await page.route(
    (url) => url.searchParams.has("/signOut"),
    (route) => route.abort(),
    { times: 1 }
  );
  await page.getByRole("button", { name: "Účet a odhlášení" }).click();
  await page.getByRole("menuitem", { name: "Odhlásit se" }).click();
  await confirm.getByRole("button", { name: "Zahodit změny" }).click();
  await expect(page.getByText(/Odhlášení se nepodařilo potvrdit/)).toBeVisible();
  await expect(note).toHaveValue("Rozpracováno");
  await note.fill("Aktualizováno");
  const back = page.getByRole("main").getByRole("link", { name: "Faktury", exact: true });
  await back.click();
  await confirm.getByRole("button", { name: "Zůstat" }).click();

  const release = Promise.withResolvers<void>();
  const loading = page.waitForRequest(/\/upravit\/__data\.json/);
  await page.route(
    /\/upravit\/__data\.json/,
    async (route) => {
      await release.promise;
      await route.continue();
    },
    { times: 1 }
  );
  try {
    await page.getByRole("button", { name: "Uložit koncept" }).click();
    await loading;
    await expect(note).toBeDisabled();
  } finally {
    release.resolve();
  }
  await expect(page).toHaveURL(/\/upravit$/);
  await expect(note).toBeEditable();
  await expect(note).toHaveValue("Aktualizováno");
  await note.fill("Zahodit");
  await back.click();
  await confirm.getByRole("button", { name: "Zahodit změny" }).click();
  await expect(page).toHaveURL(list);
});

test("a new owner can save a draft before completing supplier details and open settings without losing edits", async ({
  page,
}) => {
  await page.goto("/registrace");
  await register(page, "Test konceptu", `draft-${randomUUID()}@example.test`);
  await page.getByRole("button", { name: "Pokračovat" }).click();
  await expect(page.getByLabel("IČO", { exact: true })).toHaveValue("");
  const { path } = await currentProfile(page);
  await page.getByRole("link", { name: "Nastavit později" }).click();
  await expect(page.getByRole("link", { name: "Dokončit nastavení" })).toHaveAttribute(
    "href",
    path + "/zacit"
  );
  await expect(page.getByRole("link", { name: /Přizvat účetní nebo fakturanta/ })).toHaveCount(0);
  const list = path + "/faktury";
  await page.goto(list);
  await page.getByRole("link", { name: "Nová faktura" }).click();
  await expect(page).toHaveURL(list + "/nova");

  const note = page.getByLabel("Poznámka");
  const save = page.getByRole("button", { name: "Uložit koncept" });
  await note.fill("Návrh školení");
  await save.click();
  await expect(page).toHaveURL(/\/faktury\/[\da-f-]+\/upravit$/);
  await expect(save).toBeDisabled();
  const editor = page.url();

  await page.getByRole("main").getByRole("link", { name: "Faktury", exact: true }).click();
  await expect(page).toHaveURL(list);
  await page.getByRole("link", { name: "Bez odběratele", exact: true }).click();
  await expect(page).toHaveURL(editor);
  await expect(note).toHaveValue("Návrh školení");
  await note.fill("Dosud neuložená změna");

  const summary = page.getByRole("complementary", { name: "Souhrn faktury" });
  const opened = page.context().waitForEvent("page");
  await summary.getByRole("link", { name: "fakturační údaje", exact: true }).click();
  const settings = await opened;
  await expect(settings).toHaveURL(path + "/nastaveni/fakturacni-udaje");
  const ico = settings.getByLabel("IČO", { exact: true });
  await expect(ico).toBeEditable();
  await expect(ico).toHaveValue("");
  await expect(settings.getByLabel("E-mail na faktuře")).toHaveValue("");
  await ico.fill("00123456");
  await settings.getByRole("button", { name: "Načíst z ARESu" }).click();
  await expect(settings.getByLabel("Obec")).toHaveValue("Brno");
  await settings.getByRole("button", { name: "Uložit fakturační profil" }).click();
  await expect(settings.getByRole("status")).toContainText("Uloženo v");
  await settings.close();
  await page.bringToFront();
  await expect(page).toHaveURL(editor);
  await expect(note).toHaveValue("Dosud neuložená změna");
  await expect(save).toBeEnabled();
  await page.getByRole("button", { name: "Porovnat změny" }).click();
  const review = page.getByRole("dialog", { name: "Porovnat změny" });
  await review.getByRole("checkbox", { name: "Vybrat vše" }).click();
  await review.getByRole("button", { name: "Použít na faktuře" }).click();
  await expect(summary).toContainText("Zkušební dílna");
  await save.click();
  await expect(save).toBeDisabled();
  await page.reload();
  await expect(note).toHaveValue("Dosud neuložená změna");
  await expect(summary).toContainText("Zkušební dílna");
});

test("mobile setup resumes, validates VAT details and explicitly saves one billing profile", async ({
  page,
}) => {
  test.setTimeout(60_000);
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto("/registrace");
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const registeredEmail = `setup-${randomUUID()}@example.test`;
  const billingEmail = "fakturace@example.test";
  await register(page, "Lenka Nová", registeredEmail);
  await button("Pokračovat").click();
  const email = page.getByLabel("E-mail na faktuře");
  await expect(email).toHaveValue(registeredEmail);
  await page.getByRole("link", { name: "Nastavit později" }).click();
  await page.getByRole("link", { name: "Dokončit nastavení" }).click();
  await expect(email).toHaveValue(registeredEmail);
  await expect(page.getByRole("progressbar")).toHaveText("Krok 1 ze 2");
  const { path } = await currentProfile(page);
  let writes = 0;
  page.on("request", (r) => {
    if (r.method() === "POST" && r.url().includes("saveSupplierSettings")) writes++;
  });
  await button("Pokračovat").click();
  const ico = page.getByLabel("IČO", { exact: true });
  await expect(ico).toBeFocused();
  await ico.fill("00123456");
  await button("Načíst z ARESu").click();
  await expect(page.getByLabel("Obec")).toHaveValue("Brno");
  await page.getByRole("radio", { name: "Plátce DPH", exact: true }).click();
  await button("Pokračovat").click();
  await expect(page.getByLabel("DIČ", { exact: true })).toBeFocused();
  await page.getByLabel("DIČ", { exact: true }).fill("CZ00123456");
  await expect(email).toHaveValue(registeredEmail);
  await email.fill("chyba");
  await button("Pokračovat").click();
  await expect(email).toBeFocused();
  await expect(email).toHaveAttribute("aria-invalid", "true");
  await email.fill(billingEmail);
  await email.press("Enter");
  await expect(page.getByRole("progressbar")).toHaveText("Krok 2 ze 2");
  await expect(page.getByText(billingEmail, { exact: true })).toBeVisible();
  const account = page.getByLabel("Číslo účtu a kód banky");
  await account.fill("123/1");
  await button("Uložit profil").click();
  await expect(account).toHaveAttribute("aria-invalid", "true");
  await account.fill("123456796/0100");
  await button("Zpět").click();
  await expect(ico).toHaveValue("00123456");
  await expect(email).toHaveValue(billingEmail);
  await expect(page.getByRole("radio", { name: "Plátce DPH", exact: true })).toBeChecked();
  await button("Pokračovat").click();
  await expect(account).toHaveValue("123456796/0100");
  expect(writes).toBe(0);
  await button("Uložit profil").click();
  await expect(page).toHaveURL(path);
  expect(writes).toBe(1);
  await page.goto(path + "/zacit");
  await button("Zpět").click();
  await expect(email).toHaveValue(billingEmail);
  await page.goto(path);
  await expect(page.getByRole("link", { name: "Dokončit nastavení" })).toHaveCount(0);
  await page.getByRole("link", { name: "Nová faktura" }).click();
  await expect(page.getByText("123456796/0100", { exact: true })).toBeVisible();
  await expect(page.locator("input[type=date]")).toHaveCount(0);
  const issue = page.getByRole("textbox", { name: "Datum vystavení" });
  const tax = page.getByRole("textbox", { name: "Datum zdanitelného plnění" });
  await issue.fill("29. 2. 2027");
  await button("Uložit koncept").click();
  await expect(issue).toHaveAttribute("aria-invalid", "true");
  await issue.fill("29. 2. 2028");
  await expect(tax).toHaveValue("29. 2. 2028");
  await button("Vybrat datum zdanitelného plnění").click();
  const calendar = page.getByRole("dialog", { name: "Datum zdanitelného plnění" });
  const day = calendar.locator('[data-bits-day][data-value="2028-02-28"]');
  await expect(day).toBeVisible();
  await calendar.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
  await expect(calendar.locator('[data-bits-day][data-value="2028-02-29"]')).toBeInViewport({
    ratio: 1,
  });
  await day.click();
  await expect(calendar).toBeHidden();
  await expect(tax).toHaveValue("28. 2. 2028");
  await issue.fill("1. 3. 2028");
  await expect(issue).toHaveValue("1. 3. 2028");
  await expect(tax).toHaveValue("28. 2. 2028");
  const days = page.getByRole("spinbutton", { name: "Splatnost ve dnech" });
  await days.fill("-1");
  await button("Uložit koncept").click();
  await expect(days).toHaveAttribute("aria-invalid", "true");
  await days.fill("17");
  await expect(page.locator("#invoice-due-date")).toHaveText("Vychází na 18. 3. 2028");
  await button("Uložit koncept").click();
  await expect(page).toHaveURL(/\/upravit$/);
  await page.reload();
  await expect(days).toHaveValue("17");
  await expect(tax).toHaveValue("28. 2. 2028");
  await expect(page.locator("#invoice-due-date")).toHaveText("Vychází na 18. 3. 2028");
});

test("the issue warning links to missing profile details and explicitly saves incomplete work", async ({
  page,
}) => {
  await page.setExtraHTTPHeaders({ "x-test-client": "127.0.0.45" });
  await page.goto("/registrace");
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await register(page, "Test dodavatele", `supplier-${randomUUID()}@example.test`);
  await button("Pokračovat").click();
  await page.getByRole("link", { name: "Nastavit později" }).click();
  await page.getByRole("link", { name: "Nová faktura" }).click();
  const { path } = await currentProfile(page);
  await button("Nový odběratel").click();
  const sheet = page.getByRole("dialog", { name: "Nový odběratel" });
  await expect(sheet).toHaveAccessibleDescription(/Odběratele uložíme do kontaktů/);
  await sheet.getByLabel("Jméno nebo název firmy").fill("Ateliér Javor");
  await sheet.getByRole("button", { name: "Použít na faktuře" }).click();
  await expect(sheet).toBeHidden();
  await expect(page.getByRole("combobox", { name: "Odběratel" })).toContainText("Ateliér Javor");
  await page.getByLabel("Popis položky 1").fill("Konzultace");
  await page.getByLabel("Cena za jednotku 1").fill("5000");
  await expect(page.getByRole("complementary", { name: "Souhrn faktury" })).toContainText(
    "5 000 Kč"
  );
  let issueRequests = 0;
  page.on("request", (request) => {
    if (request.method() === "POST" && /\/remote\/[^/]+\/issue(\?|$)/.test(request.url()))
      issueRequests++;
  });
  await button("Vystavit fakturu").click();
  const alert = page.getByRole("alert").filter({ hasText: "Na faktuře chybí" });
  await expect(alert).toContainText("IČO, adresa sídla a bankovní účet");
  await expect(alert).toContainText("jako koncept");
  const supplier = alert.getByRole("link", { name: "Doplnit fakturační údaje" });
  const bank = alert.getByRole("link", { name: "Doplnit bankovní účet" });
  await expect(supplier).toHaveAttribute("href", path + "/nastaveni/fakturacni-udaje");
  await expect(supplier).toHaveAttribute("target", "_blank");
  await expect(bank).toHaveAttribute("href", path + "/nastaveni/banka");
  await expect(page).toHaveURL(path + "/faktury/nova");
  await page.setViewportSize({ width: 320, height: 740 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await page.getByLabel("Způsob úhrady").selectOption("cash");
  await expect(bank).toHaveCount(0);
  await expect(supplier).toBeVisible();
  await page.getByLabel("Způsob úhrady").selectOption("bank");
  const next = page.context().waitForEvent("page");
  await bank.click();
  const settings = await next;
  await expect(settings).toHaveURL(path + "/nastaveni/banka");
  await settings.close();
  await page.bringToFront();
  await expect(page.getByLabel("Popis položky 1")).toHaveValue("Konzultace");
  await alert.getByRole("button", { name: "Uložit jako koncept" }).click();
  await expect(page).toHaveURL(/\/faktury\/[\da-f-]+\/upravit$/);
  await page.reload();
  await expect(page.getByLabel("Popis položky 1")).toHaveValue("Konzultace");
  await expect(page.getByRole("combobox", { name: "Odběratel" })).toContainText("Ateliér Javor");
  await button("Vystavit fakturu").click();
  await expect(supplier).toBeVisible();
  await expect(alert.getByRole("button", { name: "Uložit jako koncept" })).toHaveCount(0);
  expect(issueRequests).toBe(0);
});
