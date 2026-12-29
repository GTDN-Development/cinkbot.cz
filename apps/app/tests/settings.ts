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
    await expect(page.getByLabel("Formát čísla faktury")).toHaveCount(0);
    await expect(page.getByLabel("Text e-mailu s fakturou")).toHaveCount(0);
    const save = async (name: string) => {
      await page.getByRole("button", { name }).click();
      await expect(page.getByRole("status")).toContainText("Uloženo v");
    };
    await save("Uložit fakturační profil");
    await settingsLink(page, "Fakturace a číslování").click();
    await page.getByRole("radio", { name: "30 dní" }).click();
    await page.locator("#custom").click();
    await page.getByLabel("Předpona vlastní řady").fill("FA-");
    await page.getByRole("button", { name: "Pokračovat od jiného čísla" }).click();
    await page.getByLabel("Další pořadové číslo").fill("24");
    await page.getByRole("switch").click();
    await expect(page.locator("#numbering")).toContainText(/FA-\d{4}-024/);
    await save("Uložit změny");
    await stale.getByLabel("Obec").fill("Praha");
    await stale.getByRole("button", { name: "Uložit fakturační profil" }).click();
    await expect(stale.getByRole("alert")).toContainText("Údaje ve formuláři už nejsou aktuální");
    await stale.getByRole("button", { name: "Načíst znovu" }).click();
    await expect(stale.getByLabel("Obec")).toHaveValue("Plzeň");
    await stale.close();
    await page.reload();
    await expect(page.getByLabel("Předpona vlastní řady")).toHaveValue("FA-");
    await expect(page.getByRole("switch")).not.toBeChecked();
    await expect(page.getByRole("radio", { name: "30 dní" })).toBeChecked();
    await settingsLink(page, "Fakturační profil").click();
    await personal.reload();
    await expect(personal.getByLabel("Obec")).toHaveValue("");
    await settingsLink(personal, "Fakturace a číslování").click();
    await expect(personal.getByRole("radio", { name: "14 dní" })).toBeChecked();
    await settingsLink(personal, "Fakturační profil").click();
  });
  await test.step("discard valid edits on request and protect invalid drafts on navigation", async () => {
    const email = page.getByLabel("E-mail na faktuře");
    await email.fill("billing@example.test");
    await settingsLink(page, "Banka a platby").click();
    const confirm = page.getByRole("alertdialog", { name: "Odejít bez uložení?" });
    await confirm.getByRole("button", { name: "Zahodit změny" }).click();
    const account = page.getByLabel("Číslo účtu a kód banky");
    await account.fill("bad");
    await settingsLink(page, "Fakturační profil").click();
    await confirm.getByRole("button", { name: "Zůstat" }).click();
    await expect(confirm).toBeHidden();
    await expect(account).toHaveValue("bad");
    await account.fill("123458/0710");
    await expect(page.getByText(/Číslo účtu neprošlo kontrolou/)).toBeVisible();
    await account.fill("123456796/0100");
    await page.getByRole("button", { name: "Uložit změny" }).click();
    await expect(page.getByRole("status")).toContainText("Uloženo v");
    await page.reload();
    await expect(account).toHaveValue("123456796/0100");
    await settingsLink(page, "Fakturační profil").click();
    await expect(email).toHaveValue("");
  });
  await test.step("swap the default account and explicitly save or discard removals", async () => {
    await settingsLink(page, "Banka a platby").click();
    const primary = page.getByLabel("Číslo účtu a kód banky");
    const secondary = page.getByLabel("Další účet 1", { exact: true });
    const primaryName = page.getByLabel("Název účtu (nepovinné)", { exact: true });
    const secondaryName = page.getByLabel("Název účtu 1 (nepovinné)", { exact: true });
    const save = page.getByRole("button", { name: "Uložit změny" });
    const remove = page.getByRole("button", { name: "Odebrat účet 1" });
    await page.getByRole("button", { name: "Přidat účet" }).click();
    await secondary.fill("123456796/0100");
    await expect(secondary).toHaveAttribute("aria-invalid", "true");
    await expect(page.getByText("Tento účet už máte zadaný.")).toBeVisible();
    await secondary.fill("19-1234570/0800");
    await primaryName.fill("Provoz");
    await secondaryName.fill("E-shop");
    await page.getByRole("button", { name: "Nastavit jako výchozí" }).click();
    await expect(primary).toHaveValue("19-1234570/0800");
    await expect(secondary).toHaveValue("123456796/0100");
    await expect(primaryName).toHaveValue("E-shop");
    await expect(secondaryName).toHaveValue("Provoz");
    await expect(page.getByRole("status")).toContainText("Neuložené změny");
    await save.click();
    await expect(page.getByRole("status")).toContainText("Uloženo v");
    await page.reload();
    await expect(primary).toHaveValue("19-1234570/0800");
    await expect(secondary).toHaveValue("123456796/0100");
    await expect(primaryName).toHaveValue("E-shop");
    await secondary.fill("123457/0710");
    await expect(secondaryName).toHaveValue("");
    await remove.click();
    await page.getByRole("button", { name: "Zrušit změny" }).click();
    await expect(secondary).toHaveValue("123456796/0100");
    await expect(secondaryName).toHaveValue("Provoz");
    await remove.click();
    await primaryName.fill("Obchod");
    await save.click();
    await expect(page.getByRole("status")).toContainText("Uloženo v");
    await page.reload();
    await expect(primary).toHaveValue("19-1234570/0800");
    await expect(primaryName).toHaveValue("Obchod");
    await expect(secondary).toHaveCount(0);
    await settingsLink(page, "Fakturační profil").click();
  });
}

export async function checkNativeSettings(page: Page) {
  await page.getByLabel("Obec").fill("Brno");
  await page.getByRole("button", { name: "Uložit fakturační profil" }).click();
  await expect(page.getByRole("status")).toContainText("Změny byly uloženy");
  await settingsLink(page, "Fakturace a číslování").click();
  await page.getByLabel("Další pořadové číslo").fill("35");
  await expect(page.getByLabel("Počet číslic pořadí")).toHaveValue("3");
  await page.getByLabel("Počet číslic pořadí").selectOption("4");
  await page.getByLabel("Způsob úhrady").selectOption("cash");
  await page.getByLabel("Text upomínky").fill("Uhraďte prosím {částka}.");
  await page.getByLabel("Splatnost ve dnech").fill("21");
  await page.getByRole("button", { name: "Uložit změny" }).click();
  await expect(page.getByRole("status")).toContainText("Změny byly uloženy");
  await settingsLink(page, "Banka a platby").click();
  await page.getByLabel("Číslo účtu a kód banky").fill("1234570/0100");
  await page.getByLabel("Přidat účet (nepovinné)").fill("7654322/0800");
  await page.getByLabel("Název nového účtu (nepovinné)").fill("Zakázky");
  await page.getByRole("button", { name: "Uložit změny" }).click();
  await expect(page.getByRole("status")).toContainText("Změny byly uloženy");
  await expect(page.getByLabel("Další účet 1")).toHaveValue("7654322/0800");
  await settingsLink(page, "Fakturační profil").click();
  await expect(page.getByLabel("Obec")).toHaveValue("Brno");
  await settingsLink(page, "Fakturace a číslování").click();
  await expect(page.getByLabel("Další pořadové číslo")).toHaveValue("35");
  await expect(page.getByLabel("Počet číslic pořadí")).toHaveValue("4");
  await expect(page.getByLabel("Způsob úhrady")).toHaveValue("cash");
  await expect(page.getByLabel("Text upomínky")).toHaveValue("Uhraďte prosím {částka}.");
  await expect(page.getByLabel("Splatnost ve dnech")).toHaveValue("21");
  await page.getByLabel("Splatnost ve dnech").fill("14");
  await page.getByRole("button", { name: "Uložit změny" }).click();
  await settingsLink(page, "Banka a platby").click();
  await expect(page.getByLabel("Další účet 1")).toHaveValue("7654322/0800");
  await page.getByLabel("Výchozí účet po uložení").selectOption("0");
  await page.getByRole("button", { name: "Uložit změny" }).click();
  await expect(page.getByLabel("Číslo účtu a kód banky")).toHaveValue("7654322/0800");
  await expect(page.getByLabel("Název účtu (nepovinné)", { exact: true })).toHaveValue("Zakázky");
  await expect(page.getByLabel("Další účet 1")).toHaveValue("1234570/0100");
  await settingsLink(page, "Vzhled faktur").click();
  await page.locator("input[name=logo]").setInputFiles({
    name: "logo.svg",
    mimeType: "image/svg+xml",
    buffer: Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><circle cx="50" cy="50" r="42"/></svg>'
    ),
  });
  await page.locator("input[name=stamp]").setInputFiles({
    name: "stamp.svg",
    mimeType: "image/svg+xml",
    buffer: Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="50"><rect width="70" height="20"/></svg>'
    ),
  });
  await page.getByLabel("Šablona faktury").selectOption("bold-v2");
  await page.getByRole("combobox", { name: "Barva" }).selectOption({ label: "Limetka" });
  await page.getByLabel("QR platba").selectOption("no");
  await page.getByRole("button", { name: "Uložit změny" }).click();
  await expect(page.getByRole("status")).toContainText("Změny byly uloženy");
  await expect(page.getByLabel("Šablona faktury")).toHaveValue("bold-v2");
  await expect(page.getByRole("combobox", { name: "Barva" })).toHaveValue("fruit-lime");
  await expect(page.getByLabel("QR platba")).toHaveValue("no");
  await page.getByLabel("Odebrat logo").check();
  await page.getByLabel("Odebrat razítko a podpis").check();
  await page.getByRole("button", { name: "Uložit změny" }).click();
  await expect(page.getByLabel("Odebrat logo")).toHaveCount(0);
  await expect(page.getByLabel("Odebrat razítko a podpis")).toHaveCount(0);
}
