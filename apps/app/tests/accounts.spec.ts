import { checkSupplier, checkNativeSettings } from "./settings.ts";
import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";

async function register(page: Page, name: string, email: string) {
  await page.getByLabel("Jméno a příjmení").fill(name);
  await page.getByLabel("E-mail").fill(email);
  await page.getByLabel("Heslo").fill(randomUUID());
  await page.getByRole("button", { name: "Vytvořit účet" }).click();
}

async function createBusiness(page: Page, name: string) {
  await page.getByLabel("Jméno nebo název firmy").fill(name);
  await page.getByRole("button", { name: /^(Pokračovat|Vytvořit profil)$/ }).click();
  await expect(page.getByRole("banner").getByText(name, { exact: true }).first()).toBeVisible();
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
  const profile = new URL(page.url()).searchParams.get("business");
  await expect(page.getByRole("button", { name: "Hledat v navigaci" })).toBeVisible();
  await page.keyboard.press("Control+k");
  const dialog = page.getByRole("dialog", { name: "Hledat v navigaci" });
  const search = dialog.getByRole("searchbox", { name: "Hledat stránku" });
  await expect(search).toBeFocused();
  await search.fill("prehled faktur");
  await search.press("ArrowDown");
  await expect(dialog.getByRole("link", { name: "Přehled faktur" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(dialog).toBeHidden();

  const invoices = page.getByRole("navigation", { name: "Faktury" });
  await expect(invoices.getByRole("link", { name: "Přehled faktur" })).toHaveAttribute(
    "aria-current",
    "page"
  );
  const recurring = invoices.getByRole("link", { name: "Pravidelné faktury" });
  await recurring.click();
  await expect(recurring).toHaveAttribute("aria-current", "page");
  expect(new URL(page.url()).searchParams.get("business")).toBe(profile);

  const main = page.getByRole("navigation", { name: "Hlavní navigace" });
  await main.getByRole("link", { name: "Nastavení" }).click();
  await expect(invoices).toBeHidden();
  await openTeam(page);
}

test("membership is limited to the invited business and ends on the next request", async ({
  page: owner,
  browser,
}) => {
  const id = randomUUID().slice(0, 8);
  const memberEmail = `member-${id}@example.test`;
  const shared = `Tiskárna ${id}`;
  const other = "Jana Majitelka";

  await owner.goto("/?register=1");
  await register(owner, "Jana Majitelka", `owner-${id}@example.test`);
  await expect(owner.getByLabel("Jméno nebo název firmy")).toHaveValue("Jana Majitelka");
  await owner.getByRole("button", { name: "Pokračovat" }).click();
  await profileButton(owner, other).click();
  await owner.getByRole("link", { name: "Přidat profil" }).click();
  await createBusiness(owner, shared);
  await expect(profileButton(owner, shared)).toBeVisible();
  const secondTab = await owner.context().newPage();
  await secondTab.goto(owner.url());
  await profileButton(secondTab, shared).click();
  await secondTab.getByRole("button", { name: other + " Vlastník" }).click();
  await expect(profileButton(secondTab, other)).toBeVisible();
  await owner.reload();
  await expect(profileButton(owner, shared)).toBeVisible();
  await checkSupplier(owner, secondTab);
  await checkNavigation(owner);
  await checkMobileSharing(secondTab);
  await secondTab.close();
  await owner.getByText("Pozvat uživatele", { exact: true }).click();
  await owner.getByLabel("E-mail").fill(memberEmail);
  await owner.getByRole("combobox", { name: "Role v profilu" }).selectOption("accountant");
  await owner.getByRole("button", { name: "Vytvořit pozvánku" }).click();
  const link = await owner.getByLabel("Odkaz na pozvánku").inputValue();
  expect(new URL(link).origin).toBe(new URL(owner.url()).origin);

  const member = await browser.newPage({ viewport: { width: 390, height: 844 } });
  try {
    await member.goto(link);
    await member.getByRole("link", { name: "Vytvořit účet" }).click();
    await register(member, "Eva Účetní", memberEmail);
    await expect(member.getByRole("heading", { name: "Pozvánka k fakturaci" })).toBeVisible();
    await expect(member.getByText(shared, { exact: true })).toBeVisible();
    await expect(member.getByText("Účetní", { exact: true })).toBeVisible();
    await member.getByRole("button", { name: "Přijmout pozvánku" }).click();
    await expect(profileButton(member, shared)).toBeVisible();
    await expect(member.getByRole("heading", { name: "Váš přístup" })).toBeVisible();
    await expect(member.getByText(other, { exact: true })).toHaveCount(0);
    await expect(member.getByText("Pozvat uživatele", { exact: true })).toHaveCount(0);
    const restricted = new URL(member.url());
    restricted.searchParams.set("view", "bank");
    const response = await member.goto(restricted.href);
    expect(await response?.text()).not.toContain("123456789/0100");
    await expect(member.getByRole("heading", { name: "Váš přístup" })).toBeVisible();

    await owner.reload();
    await expect(profileButton(owner, shared)).toBeVisible();
    const teammate = owner.getByRole("listitem").filter({ hasText: memberEmail });
    await expect(teammate.getByRole("combobox")).toHaveValue("accountant");
    await teammate.getByRole("combobox").selectOption("clerk");
    await expect(teammate.getByRole("combobox")).toHaveValue("clerk");
    await teammate.getByRole("button", { name: "Uložit" }).click();
    await expect(owner.getByRole("status")).toContainText("Role byla změněna");
    await expect(teammate.getByRole("combobox")).toHaveValue("clerk");
    await member.reload();
    await expect(member.getByText("Fakturant", { exact: true }).first()).toBeVisible();
    await teammate.getByRole("button", { name: "Odebrat přístup" }).click();
    const confirmation = owner.getByRole("alertdialog");
    await expect(confirmation).toContainText(memberEmail);
    await confirmation.getByRole("button", { name: "Odebrat přístup" }).click();
    await expect(teammate).toHaveCount(0);

    await member.reload();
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
  const password = randomUUID();
  try {
    await page.goto("/?register=1");
    await page.getByLabel("Jméno a příjmení").fill("Test přihlášení");
    await page.getByLabel("E-mail").fill(email);
    await page.getByLabel("Heslo").fill(password);
    await page.getByRole("button", { name: "Vytvořit účet" }).click();
    await createBusiness(page, "Zahradnictví Test");
    await checkNativeSettings(page);
    await page.getByRole("button", { name: "Odhlásit se" }).click();
    await page.getByLabel("E-mail").fill(email);
    await page.getByLabel("Heslo").fill(randomUUID());
    await page.getByRole("button", { name: "Přihlásit se" }).click();
    await expect(page.getByRole("alert")).toContainText("E-mail nebo heslo nesouhlasí");
    await expect(page.getByLabel("E-mail")).toHaveValue(email);
    await page.getByLabel("Heslo").fill(password);
    await page.getByRole("button", { name: "Přihlásit se" }).click();
    const firstProfile = page.locator("summary").filter({ hasText: "Zahradnictví Test" });
    await expect(firstProfile).toBeVisible();
    const anotherTab = await page.context().newPage();
    await anotherTab.goto(page.url());
    await anotherTab.locator("summary").filter({ hasText: "Zahradnictví Test" }).click();
    await anotherTab.getByRole("link", { name: "Přidat profil" }).click();
    await createBusiness(anotherTab, "Druhá firma");
    await anotherTab.close();
    await openTeam(page);
    await page.getByText("Pozvat uživatele").click();
    await page.getByLabel("E-mail").fill("team@example.test");
    await page.getByRole("combobox").selectOption("accountant");
    await page.getByRole("button", { name: "Vytvořit pozvánku" }).click();
    await expect(firstProfile).toBeVisible();
    await expect(page.getByLabel("Odkaz na pozvánku")).toBeVisible();
    await page.locator("summary").filter({ hasText: "Zrušit pozvánku" }).click();
    await page.getByRole("button", { name: "Zrušit pozvánku", exact: true }).click();
    await expect(page.getByRole("status")).toContainText("Pozvánka byla zrušena");
  } finally {
    await context.close();
  }
});

test("keyboard focus follows the input and password group, errors describe the right field", async ({
  page,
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
  await page.keyboard.press("Tab");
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
  await trigger.click();
  await menu.getByRole("link", { name: "Klienti" }).click();
  await expect(menu).toBeHidden();
  await expect(page).toHaveURL(/[?&]view=customers(&|$)/);
  await trigger.click();
  await menu.getByRole("link", { name: "Nastavení" }).click();
  await expect(menu).toBeHidden();
  await expect(page.getByLabel("Obec")).toHaveValue("Olomouc");
  const settings = page.getByRole("navigation", { name: "Nastavení" });
  await settings.locator("summary").filter({ hasText: "Fakturační údaje" }).click();
  await openTeam(page);
  await expect(page.getByRole("table")).toContainText("Účetní");
  await page.getByText("Pozvat uživatele").click();
  await page.getByLabel("E-mail").fill("ucetni@example.test");
  await page.getByRole("combobox").selectOption("accountant");
  await page.getByRole("button", { name: "Vytvořit pozvánku" }).click();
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
