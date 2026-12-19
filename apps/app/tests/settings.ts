import { expect, test, type Page } from "@playwright/test";

const settingsLink = (page: Page, name: string) =>
  page.getByRole("navigation", { name: "Nastavení" }).getByRole("link", { name });

export async function checkSupplier(page: Page, personal: Page) {
  await test.step("validate and save only the selected profile, rejecting stale edits", async () => {
    const stale = await page.context().newPage();
    await stale.goto(page.url());
    await expect(stale.getByLabel("PSČ")).toBeVisible();
    await page.getByLabel("PSČ").fill("1234");
    await expect(page.getByLabel("PSČ")).toHaveAttribute("aria-invalid", "true");
    await page.getByLabel("PSČ").fill("301 00");
    await page.getByLabel("Ulice a číslo").fill("Příkladná 7");
    await page.getByLabel("Obec").fill("Plzeň");
    await page.locator("#payer").click();
    await expect(page.locator("#dic")).toHaveAttribute("aria-invalid", "true");
    await page.locator("#dic").fill("CZ12345678");
    await page.locator("#custom").click();
    await page.getByLabel("Předpona vlastní řady").fill("FA-");
    await page.getByRole("button", { name: "Pokračovat od jiného čísla" }).click();
    await page.getByLabel("Další pořadové číslo").fill("24");
    await page.getByRole("radio", { name: "30 dní" }).click();
    await page.getByRole("switch").click();
    await expect(page.locator("#numbering")).toContainText(/FA-\d{4}-024/);
    await page.getByRole("button", { name: "Uložit změny" }).click();
    await expect(page.getByRole("status")).toContainText("Uloženo v");
    await stale.getByLabel("Obec").fill("Praha");
    await stale.getByRole("button", { name: "Uložit změny" }).click();
    await expect(stale.getByRole("alert")).toContainText("Údaje mezitím někdo změnil");
    await stale.getByRole("button", { name: "Načíst znovu" }).click();
    await expect(stale.getByLabel("Obec")).toHaveValue("Plzeň");
    await stale.close();
    await page.reload();
    await expect(page.getByLabel("Předpona vlastní řady")).toHaveValue("FA-");
    await expect(page.getByRole("switch")).not.toBeChecked();
    await expect(page.getByRole("radio", { name: "30 dní" })).toBeChecked();
    await personal.reload();
    await expect(personal.getByLabel("Obec")).toHaveValue("");
    await expect(personal.getByRole("radio", { name: "14 dní" })).toBeChecked();
  });
  await test.step("discard valid edits on request and protect invalid drafts on navigation", async () => {
    const email = page.getByLabel("E-mail na faktuře");
    await email.fill("billing@example.test");
    await settingsLink(page, "Banka a platby").click();
    const confirm = page.getByRole("alertdialog", { name: "Odejít bez uložení?" });
    await confirm.getByRole("button", { name: "Zahodit změny" }).click();
    const account = page.getByLabel("Číslo účtu a kód banky");
    await account.fill("bad");
    await settingsLink(page, "Fakturační údaje").click();
    await confirm.getByRole("button", { name: "Zůstat" }).click();
    await expect(confirm).toBeHidden();
    await expect(account).toHaveValue("bad");
    await account.fill("123456789/0100");
    await page.getByRole("button", { name: "Uložit změny" }).click();
    await expect(page.getByRole("status")).toContainText("Uloženo v");
    await page.reload();
    await expect(account).toHaveValue("123456789/0100");
    await settingsLink(page, "Fakturační údaje").click();
    await expect(email).toHaveValue("");
  });
}

export async function checkNativeSettings(page: Page) {
  await page.getByLabel("Obec").fill("Brno");
  await page.getByLabel("Splatnost ve dnech").fill("21");
  await page.getByRole("button", { name: "Uložit změny" }).click();
  await expect(page.getByRole("status")).toContainText("Změny byly uloženy");
  await settingsLink(page, "Banka a platby").click();
  await page.getByLabel("Číslo účtu a kód banky").fill("1234567/0100");
  await page.getByRole("button", { name: "Uložit změny" }).click();
  await expect(page.getByRole("status")).toContainText("Změny byly uloženy");
  await settingsLink(page, "Fakturační údaje").click();
  await expect(page.getByLabel("Obec")).toHaveValue("Brno");
  await expect(page.getByLabel("Splatnost ve dnech")).toHaveValue("21");
}
