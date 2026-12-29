import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { register } from "./auth.ts";
import { lightPlum } from "./palette.ts";
import { currentProfile } from "./profile.ts";

test.use({ serviceWorkers: "block", extraHTTPHeaders: { "x-test-client": "127.0.0.91" } });

test("personal details and password belong to the signed-in user across businesses", async ({
  page,
  browser,
  request,
}) => {
  test.setTimeout(60_000);
  const email = "profile-" + randomUUID() + "@example.test";
  await page.goto("/registrace");
  const password = await register(page, "Eva Testová", email);
  await page.getByLabel("Jméno nebo název firmy").fill("Dílna");
  await page.getByRole("button", { name: "Pokračovat" }).click();
  await expect(page).toHaveURL(/\/zacit$/);
  const { path, slug } = await currentProfile(page);
  const menu = page.getByRole("button", { name: "Účet a odhlášení" });
  await menu.click();
  await page.getByRole("menuitem", { name: "Osobní účet" }).click();
  await expect(page).toHaveURL(path + "/nastaveni/ucet");
  const name = page.getByLabel("Jméno a příjmení");
  await expect(name).toHaveValue("Eva Testová");
  const save = page.getByRole("button", { name: "Uložit profil" });
  await expect(save).toBeHidden();
  await name.fill("   ");
  await save.click();
  await expect(name).toHaveAccessibleDescription("Zadejte jméno do 100 znaků.");
  await expect(name).toBeFocused();
  await page.getByRole("button", { name: "Zrušit změny" }).click();
  await expect(name).toHaveValue("Eva Testová");
  await expect(name).toHaveAttribute("aria-invalid", "false");
  await expect(save).toBeHidden();
  const file = page.locator("#avatar");
  const png = await page.screenshot({ clip: { x: 0, y: 0, width: 96, height: 72 } });
  await file.setInputFiles({
    name: "fake.png",
    mimeType: "image/png",
    buffer: Buffer.from("invalid"),
  });
  await expect(
    page.getByRole("alert").filter({ hasText: "Fotku se nepodařilo načíst" })
  ).toBeVisible();
  await name.fill("  Eva Nová  ");
  // A file larger than the server's 2 MB limit must be resized before the POST.
  const large = Buffer.concat([png, Buffer.alloc(3 * 1024 * 1024)]);
  await file.setInputFiles({ name: "photo.png", mimeType: "image/png", buffer: large });
  await page.route(/\/saveProfile$/, (route) => route.abort(), { times: 1 });
  await save.click();
  await expect(page.getByRole("alert")).toContainText("Uložení profilu se nepodařilo potvrdit");
  await expect(name).toHaveValue("  Eva Nová  ");
  await expect(page.locator('img[src^="blob:"]')).toBeVisible();
  const upload = page.waitForRequest(
    (req) => req.method() === "POST" && req.url().includes("?/saveProfile")
  );
  await save.click();
  const size = Number(await (await upload).headerValue("content-length"));
  expect(size).toBeGreaterThan(0);
  expect(size).toBeLessThan(200_000);
  await expect(menu).toHaveAttribute("title", "Eva Nová");
  await expect(save).toBeHidden();
  const photo = menu.locator("img");
  await expect(photo).toBeVisible();
  const src = await photo.getAttribute("src");
  expect(src).toMatch(/^\/profil\/avatar\//);
  expect((await request.get(src!)).status()).toBe(404);
  const own = await page.request.get(src!);
  expect(own.headers()["content-type"]).toBe("image/webp");
  await page.goto("/novy-profil/" + slug);
  await page.getByLabel("Jméno nebo název firmy").fill("Druhá firma");
  await page.getByRole("button", { name: /^(Pokračovat|Vytvořit profil)$/ }).click();
  await expect(page).toHaveURL(/\/zacit$/);
  await expect(photo).toHaveAttribute("src", src!);
  await page.goto(path + "/profil");
  await expect(page).toHaveURL(path + "/nastaveni/ucet");
  await expect(name).toHaveValue("Eva Nová");
  await expect(
    page.getByRole("button", { name: "Dílna · Přepnout fakturační profil" })
  ).toBeVisible();
  await page.setViewportSize({ width: 320, height: 800 });
  const openMenu = page.getByRole("button", { name: "Otevřít nabídku" });
  const mobileMenu = page.getByRole("dialog", { name: "Nabídka" });
  const account = mobileMenu.getByRole("button", { name: /^Osobní účet/ });
  const panel = page.getByRole("dialog", { name: "Osobní účet" });
  await page.goto(path + "/kontakty");
  await openMenu.click();
  await expect(account.locator("img")).toHaveAttribute("src", src!);
  await expect(account).toBeInViewport({ ratio: 1 });
  await account.click();
  await expect(panel).toBeVisible();
  await expect(page).toHaveURL(path + "/kontakty");
  await expect(panel.locator("img")).toHaveAttribute("src", src!);
  await expect(panel).toContainText("Eva Nová");
  await expect(panel).toContainText(email);
  await panel.getByRole("link", { name: "Upravit profil" }).click();
  await expect(panel).toBeHidden();
  await expect(mobileMenu).toBeHidden();
  await expect(page).toHaveURL(path + "/nastaveni/ucet");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await page.getByRole("button", { name: "Odebrat fotku" }).click();
  await save.click();
  await expect(page.getByRole("button", { name: "Zrušit změny" })).toBeHidden();
  await openMenu.click();
  await expect(account).toContainText("EN");
  await expect(account.locator("img")).toHaveCount(0);
  await page.reload();
  await openMenu.click();
  await expect(account).toContainText("EN");
  await mobileMenu.getByRole("button", { name: "Zavřít nabídku" }).click();
  await expect(mobileMenu).toBeHidden();
  expect((await page.request.get(src!)).status()).toBe(404);

  const other = await browser.newPage({ extraHTTPHeaders: { "x-test-client": "127.0.0.92" } });
  const profileURL = page.url();
  async function login(tab: Page, secret: string) {
    await tab.goto(profileURL);
    await tab.getByLabel("E-mail").fill(email);
    await tab.getByLabel("Heslo", { exact: true }).fill(secret);
    await tab.getByRole("button", { name: "Přihlásit se", exact: true }).click();
  }
  await login(other, password);
  await expect(other).toHaveURL(profileURL);
  const change = page.getByRole("button", { name: "Změnit heslo" });
  const current = page.getByLabel("Současné heslo");
  const next = page.getByLabel("Nové heslo");
  const newPassword = randomUUID();
  await current.fill(randomUUID());
  await next.fill(newPassword);
  await page.route(/\/changePassword$/, (route) => route.abort(), { times: 1 });
  await change.click();
  await expect(page.getByRole("alert")).toContainText("Změnu hesla se nepodařilo potvrdit");
  await change.click();
  await expect(page.getByText("Současné heslo nesouhlasí.")).toBeVisible();
  await expect(current).toBeFocused();
  await current.fill(password);
  await next.fill(newPassword);
  await change.click();
  await expect(page.getByText("Heslo bylo změněno.")).toBeVisible();
  await page.reload();
  await expect(name).toHaveValue("Eva Nová");
  await login(other, password);
  await expect(other.getByText("E-mail nebo heslo nesouhlasí.")).toBeVisible();
  await login(other, newPassword);
  await expect(other).toHaveURL(profileURL);
  await other.close();
});

test("each billing profile has its own optimized switcher icon and address", async ({
  page,
  request,
}) => {
  await page.goto("/registrace");
  await register(page, "Iva Nová", "business-" + randomUUID() + "@example.test");
  await page.getByLabel("Jméno nebo název firmy").fill("První firma");
  await page.getByRole("button", { name: "Pokračovat" }).click();
  await expect(page).toHaveURL(/\/zacit$/);
  const first = await currentProfile(page);
  const toggle = page.getByRole("button", { name: /Přepnout fakturační profil/ });
  await toggle.click();
  await page.getByRole("link", { name: "Upravit fakturační profil" }).click();
  await expect(page).toHaveURL(first.path + "/nastaveni/fakturacni-udaje");
  const section = page.getByRole("main");
  const save = section.getByRole("button", { name: "Uložit fakturační profil" });
  await expect(section.getByLabel("Jméno a příjmení nebo název firmy")).toHaveValue("První firma");
  const input = section.locator('input[type="file"]');
  const png = await page.screenshot({ clip: { x: 0, y: 0, width: 400, height: 280 } });
  await input.setInputFiles({
    name: "company.png",
    mimeType: "image/png",
    buffer: Buffer.concat([png, Buffer.alloc(3 * 1024 * 1024)]),
  });
  const image = section.locator('img[src^="blob:"]');
  await expect(image).toBeVisible();
  expect(
    await image.evaluate((img: HTMLImageElement) => [img.naturalWidth, img.naturalHeight])
  ).toEqual([192, 192]);
  const preview = section.locator('[data-slot="avatar"]:has(img[src^="blob:"])');
  await expect(preview).toHaveCSS("outline-width", "2px");
  await expect(preview).toHaveCSS("outline-offset", "1px");
  await expect(preview).toHaveCSS("outline-color", lightPlum);
  const city = section.getByLabel("Obec");
  await city.fill("Praha");
  await section.getByRole("radio", { name: "Dračí ovoce", exact: true }).check();
  await section.getByLabel("Adresa profilu").fill("prvni-" + first.slug);
  await save.click();
  const renamed = "/p/prvni-" + first.slug + "/nastaveni/fakturacni-udaje";
  await expect(page).toHaveURL(renamed);
  const icon = toggle.locator("img");
  await expect(icon).toBeVisible();
  const rose = await section.locator('[data-palette="pink"]').evaluate((el) => {
    const { backgroundColor, borderTopColor } = getComputedStyle(el);
    return { fill: backgroundColor, edge: borderTopColor };
  });
  await expect(toggle.locator('[data-slot="avatar"]')).toHaveCSS("outline-width", "2px");
  await expect(toggle.locator('[data-slot="avatar"]')).toHaveCSS("outline-color", rose.edge);
  const src = (await icon.getAttribute("src"))!;
  expect(src).toMatch(/^\/profil\/firma\//);
  expect((await request.get(src)).status()).toBe(404);
  const own = await page.request.get(src);
  expect(own.headers()["content-type"]).toBe("image/webp");
  expect(own.headers()["cache-control"]).toContain("no-store");
  await expect(page.getByRole("button", { name: "Účet a odhlášení" })).toContainText("IN");
  await section.getByRole("radio", { name: "Švestka (výchozí)" }).check();
  await expect(toggle.locator('[data-slot="avatar"]')).toHaveCSS("outline-color", lightPlum);
  await section.getByRole("radio", { name: "Dračí ovoce", exact: true }).check();
  await page.goto("/novy-profil/prvni-" + first.slug);
  await page.getByLabel("Jméno nebo název firmy").fill("Druhá firma");
  await page.getByRole("button", { name: /^(Pokračovat|Vytvořit profil)$/ }).click();
  await expect(page).toHaveURL(/\/zacit$/);
  const other = await currentProfile(page);
  await page.goto(other.path + "/nastaveni/fakturacni-udaje");
  await expect(toggle).toContainText("DF");
  await expect(city).toHaveValue("");
  await expect(section.getByLabel("Adresa profilu")).toHaveValue(other.slug);
  await expect(
    section.getByRole("radio", { name: "Švestka (výchozí)", exact: true })
  ).toBeChecked();
  const original = await toggle
    .locator('[data-slot="avatar-fallback"]')
    .evaluate((el) => getComputedStyle(el).backgroundColor);
  expect(original).not.toBe(rose.fill);
  await expect(section.getByRole("button", { name: "Odebrat obrázek" })).toHaveCount(0);
  await toggle.click();
  const select = page.getByRole("button", { name: /První firma.*Vlastník/ });
  await expect(select.locator("img")).toHaveAttribute("src", src);
  await expect(select.locator('[data-slot="avatar"]')).toHaveCSS("outline-color", rose.edge);
  await select.click();
  await expect(page).toHaveURL(renamed);
  await expect(city).toHaveValue("Praha");
  await expect(icon).toHaveAttribute("src", src);
  await expect(section.getByRole("radio", { name: "Dračí ovoce", exact: true })).toBeChecked();
  await toggle.click();
  const second = page.getByRole("button", { name: /Druhá firma.*Vlastník/ });
  await expect(second.locator('[data-slot="avatar-fallback"]')).toHaveCSS(
    "background-color",
    original
  );
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 360, height: 800 });
  await section.getByRole("button", { name: "Odebrat obrázek" }).click();
  await section.getByRole("button", { name: "Vrátit změnu" }).click();
  await expect(
    section.getByRole("button", { name: "Uložit fakturační profil", disabled: false })
  ).toBeHidden();
  await section.getByRole("button", { name: "Odebrat obrázek" }).click();
  await save.click();
  await expect(page.getByRole("status")).toContainText("Uloženo v");
  await expect(icon).toHaveCount(0);
  await expect(toggle).toContainText("PF");
  await expect(toggle.locator('[data-slot="avatar-fallback"]')).toHaveCSS(
    "background-color",
    rose.fill
  );
  expect((await page.request.get(src)).status()).toBe(404);
});

test.describe("native profile forms", () => {
  test.use({ javaScriptEnabled: false });
  test("stores business images and personal details without JavaScript", async ({ page }) => {
    await page.goto("/registrace");
    await register(page, "Jana Procházková", "native-" + randomUUID() + "@example.test");
    await page.getByLabel("Jméno nebo název firmy").fill("Květinářství");
    await page.getByRole("button", { name: "Pokračovat" }).click();
    await expect(page).toHaveURL(/\/zacit$/);
    const { path } = await currentProfile(page);
    await page.goto(path + "/nastaveni/fakturacni-udaje");
    const business = page.getByRole("main");
    const file = business.locator('input[type="file"]');
    const save = business.getByRole("button", { name: "Uložit fakturační profil" });
    const teal = business.getByRole("radio", { name: "Máta" });
    await teal.check();
    await file.setInputFiles({
      name: "fake.png",
      mimeType: "image/png",
      buffer: Buffer.from("invalid"),
    });
    await save.click();
    await expect(page.getByRole("alert")).toContainText("Fotku se nepodařilo načíst");
    await expect(teal).toBeChecked();
    const png = await page.screenshot({ clip: { x: 0, y: 0, width: 100, height: 100 } });
    await file.setInputFiles({ name: "valid.png", mimeType: "image/png", buffer: png });
    await save.click();
    await expect(page.getByRole("status")).toContainText("Změny byly uloženy");
    await business.getByLabel("Odebrat obrázek").check();
    await save.click();
    await expect(business.getByLabel("Odebrat obrázek")).toHaveCount(0);
    await expect(teal).toBeChecked();
    await expect(page.locator("[data-profile-color]")).toHaveAttribute(
      "data-profile-color",
      "teal"
    );
    await expect(page.getByRole("status")).toContainText("Změny byly uloženy");
    await page.goto(path + "/nastaveni/ucet");
    await page.getByLabel("Jméno a příjmení").fill("Jana Nová");
    await page.getByRole("button", { name: "Uložit profil" }).click();
    await expect(page.getByRole("status")).toContainText("Profil byl uložen");
    await expect(page.getByLabel("Jméno a příjmení")).toHaveValue("Jana Nová");
  });
});

test.describe("mobile account menu", () => {
  test.use({
    hasTouch: true,
    viewport: { width: 320, height: 568 },
    extraHTTPHeaders: { "x-test-client": "127.0.0.234" },
  });

  test("opens in place, returns focus and links to password and current profile connections", async ({
    page,
  }) => {
    const email = "mobile-" + randomUUID() + "@example.test";
    await page.goto("/registrace");
    await register(page, "Klára Horáková", email);
    await page.getByLabel("Jméno nebo název firmy").fill("Studio Luční");
    await page.getByRole("button", { name: "Pokračovat" }).tap();
    await expect(page).toHaveURL(/\/zacit$/);
    const { path } = await currentProfile(page);
    await page.goto(path + "/kontakty");
    const open = page.getByRole("button", { name: "Otevřít nabídku" });
    const main = page.getByRole("dialog", { name: "Nabídka" });
    const account = main.getByRole("button", { name: /^Osobní účet/ });
    const panel = page.getByRole("dialog", { name: "Osobní účet" });
    const back = panel.getByRole("button", { name: "Zpět do nabídky" });
    await open.tap();
    await account.tap();
    await expect(panel).toBeInViewport({ ratio: 1 });
    await expect(page).toHaveURL(path + "/kontakty");
    await expect(panel).toContainText(email);
    expect(await panel.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    await back.tap();
    await expect(account).toBeFocused();
    await account.press("Enter");
    await expect(back).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(account).toBeFocused();
    await account.tap();
    await panel.getByRole("link", { name: "Změnit heslo" }).tap();
    await expect(panel).toBeHidden();
    await expect(main).toBeHidden();
    await expect(page).toHaveURL(path + "/nastaveni/ucet#heslo");
    await expect(page.getByLabel("Současné heslo")).toBeInViewport({ ratio: 1 });
    await open.tap();
    await account.tap();
    const connections = panel.getByRole("link", { name: /Moje propojení/ });
    await expect(connections).toContainText("Studio Luční");
    await connections.tap();
    await expect(page).toHaveURL(path + "/nastaveni/propojene-aplikace");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await open.tap();
    await account.tap();
    await page.setViewportSize({ width: 1024, height: 768 });
    await expect(panel).toBeHidden();
    await expect(page.getByRole("button", { name: "Účet a odhlášení" })).toBeVisible();
    await page.setViewportSize({ width: 320, height: 568 });
    await open.tap();
    await expect(account).toBeVisible();
    await expect(panel).toBeHidden();
    await account.tap();
    await panel.getByRole("link", { name: "Upravit profil" }).tap();
    await expect(page).toHaveURL(path + "/nastaveni/ucet");
    await expect(page.getByLabel("Jméno a příjmení")).toHaveValue("Klára Horáková");
    await expect(page.getByRole("dialog")).toHaveCount(0);
  });
});
