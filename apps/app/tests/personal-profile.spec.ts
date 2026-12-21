import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { register } from "./auth.ts";
import { currentProfile } from "./profile.ts";

test.use({ extraHTTPHeaders: { "x-test-client": "127.0.0.91" } });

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
  await page.getByRole("menuitem", { name: "Můj profil" }).click();
  await expect(page).toHaveURL(path + "/profil");
  const name = page.getByLabel("Jméno a příjmení");
  await expect(name).toHaveValue("Eva Testová");
  const save = page.getByRole("button", { name: "Uložit profil" });
  const file = page.locator("#avatar");
  const png = await page.screenshot({ clip: { x: 0, y: 0, width: 96, height: 72 } });
  await file.setInputFiles({
    name: "fake.png",
    mimeType: "image/png",
    buffer: Buffer.from("invalid"),
  });
  await save.click();
  await expect(page.getByRole("alert")).toContainText("Fotku se nepodařilo načíst");
  await name.fill("  Eva Nová  ");
  await file.setInputFiles({ name: "photo.png", mimeType: "image/png", buffer: png });
  await save.click();
  await expect(menu).toHaveAttribute("title", "Eva Nová");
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
  await page.goto(path + "/nastaveni/ucet");
  await expect(page).toHaveURL(path + "/profil");
  await expect(name).toHaveValue("Eva Nová");
  await expect(
    page.getByRole("button", { name: "Dílna · Přepnout fakturační profil" })
  ).toBeVisible();
  await page.setViewportSize({ width: 360, height: 800 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
  await page.getByRole("button", { name: "Odebrat fotku" }).click();
  await save.click();
  await expect(menu).toContainText("EN");
  await page.reload();
  await expect(menu).toContainText("EN");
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
  await change.click();
  await expect(page.getByText("Současné heslo nesouhlasí.")).toBeVisible();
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
