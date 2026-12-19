import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { currentProfile } from "./profile.ts";

test.use({ extraHTTPHeaders: { "x-test-client": "127.0.0.10" } });

test("a new owner can save a draft before completing supplier details and open settings without losing edits", async ({
  page,
}) => {
  await page.goto("/registrace");
  await page.getByLabel("Jméno a příjmení").fill("Test konceptu");
  await page.getByLabel("E-mail").fill("draft-" + randomUUID() + "@example.test");
  await page.getByLabel("Heslo").fill(randomUUID());
  await page.getByRole("button", { name: "Vytvořit účet" }).click();
  await page.getByRole("button", { name: "Pokračovat" }).click();
  await expect(page.getByLabel("IČO", { exact: true })).toHaveValue("");
  const { path } = await currentProfile(page);
  await page.getByRole("link", { name: "Nastavit později" }).click();
  await expect(page.getByRole("link", { name: "Dokončit nastavení" })).toHaveAttribute(
    "href",
    path + "/zacit"
  );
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
  await ico.fill("00123456");
  await settings.getByRole("button", { name: "Načíst z ARESu" }).click();
  await expect(settings.getByLabel("Obec")).toHaveValue("Brno");
  await settings.getByRole("button", { name: "Uložit změny" }).click();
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
  await page.getByLabel("Jméno a příjmení").fill("Lenka Nová");
  await page.getByLabel("E-mail").fill("setup-" + randomUUID() + "@example.test");
  await page.getByLabel("Heslo").fill(randomUUID());
  await button("Vytvořit účet").click();
  await button("Pokračovat").click();
  await page.getByRole("link", { name: "Nastavit později" }).click();
  await page.getByRole("link", { name: "Dokončit nastavení" }).click();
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
  await button("Pokračovat").click();
  await expect(page.getByRole("progressbar")).toHaveText("Krok 2 ze 2");
  const account = page.getByLabel("Číslo účtu a kód banky");
  await account.fill("123/1");
  await button("Uložit profil").click();
  await expect(account).toHaveAttribute("aria-invalid", "true");
  await account.fill("123456789/0100");
  await button("Zpět").click();
  await expect(ico).toHaveValue("00123456");
  await expect(page.getByRole("radio", { name: "Plátce DPH", exact: true })).toBeChecked();
  await button("Pokračovat").click();
  await expect(account).toHaveValue("123456789/0100");
  expect(writes).toBe(0);
  await button("Uložit profil").click();
  await expect(page).toHaveURL(path);
  expect(writes).toBe(1);
  await expect(page.getByRole("link", { name: "Dokončit nastavení" })).toHaveCount(0);
  await page.getByRole("link", { name: "Nová faktura" }).click();
  await expect(page.getByText("123456789/0100", { exact: true })).toBeVisible();
  await expect(page.locator("input[type=date]")).toHaveCount(0);
  const issue = page.getByRole("textbox", { name: "Datum vystavení" });
  const tax = page.getByRole("textbox", { name: "Datum zdanitelného plnění" });
  await issue.fill("29. 2. 2027");
  await button("Uložit koncept").click();
  await expect(issue).toHaveAttribute("aria-invalid", "true");
  await issue.fill("29. 2. 2028");
  await expect(tax).toHaveValue("29. 2. 2028");
  await button("Vybrat datum zdanitelného plnění").click();
  await page.locator('[data-bits-day][data-value="2028-02-28"]').click();
  await issue.fill("1. 3. 2028");
  await expect(tax).toHaveValue("28. 2. 2028");
  await page.getByRole("combobox", { name: "Splatnost", exact: true }).selectOption("custom");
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
