import { expect, test } from "@playwright/test";
import { viewHref } from "../src/lib/navigation.ts";
import { prepareInvoiceProfile } from "./invoice-profile.ts";

test.use({ hasTouch: true, extraHTTPHeaders: { "x-test-client": "127.0.0.169" } });

test("opts in to Air Bank notices, changes settings, rotates and disconnects on mobile", async ({
  page,
}) => {
  const domain = process.env.CINKBOT_BANK_MAIL_DOMAIN?.trim().toLowerCase();
  test.skip(!domain, "Requires a local bank mail domain");
  test.setTimeout(60_000);
  const { path, bankAccount } = await prepareInvoiceProfile(page, undefined, "123457/3030");
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const dialog = page.getByRole("dialog");
  const auto = dialog.getByRole("switch", { name: "Automatické párování" });
  const balance = dialog.getByRole("switch", { name: "Zůstatek na přehledu" });
  const address = dialog.getByRole("textbox", { name: "Adresa pro avíza" });
  const connect = button("Připojit Air Bank");
  const configure = button("Nastavit avíza");
  const rotate = button("Změnit adresu");
  const disconnect = button("Odpojit");
  const account = page.getByLabel("Číslo účtu a kód banky");
  const form = page.locator("form").filter({ has: account });
  const notices = page.getByRole("region", { name: "Bankovní avíza" });
  let exposed = false;
  page.on("request", (req) => {
    if (/bank-[a-f0-9]{40}/i.test(req.url())) exposed = true;
  });

  await page.setViewportSize({ width: 360, height: 720 });
  await page.goto(path + "/nastaveni/banka");
  await expect(notices).not.toContainText("Brzy dostupné");
  await expect(form.getByRole("link", { name: "Historie plateb" })).toHaveAttribute(
    "href",
    viewHref(path.split("/").at(-1)!, "matching")
  );
  await expect(connect).toBeEnabled();
  await account.fill("123457/0710");
  await expect(connect).toBeDisabled();
  await expect(notices).toContainText("uložte nebo zrušte změny");
  await button("Zrušit změny").tap();
  await connect.tap();
  await expect(dialog).toContainText(bankAccount);
  await expect(dialog).toContainText("Lokální režim");
  const guide = dialog.getByText("Jak nastavit avíza v Air Bank");
  await guide.tap();
  await expect(dialog.getByText("Info o dění na účtu")).toBeVisible();
  await guide.tap();
  await expect(auto).not.toBeChecked();
  await expect(balance).not.toBeChecked();
  await auto.tap();
  await balance.tap();
  await button("Vytvořit adresu").tap();
  await expect(address).toHaveValue(/^bank-[a-f0-9]{40}@/);
  const first = await address.inputValue();
  expect(first.split("@")[1]).toBe(domain);
  await expect(address).not.toBeEditable();
  await expect(button("Hotovo")).toBeInViewport({ ratio: 1 });
  // Keep the generated address off the system clipboard.
  await page.evaluate(() => {
    let copied = "";
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: async (text: string) => {
          copied = text;
        },
        readText: async () => copied,
      },
    });
  });
  await button("Kopírovat adresu").tap();
  await expect(button("Zkopírováno")).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(first);
  await button("Hotovo").tap();
  await expect(dialog).toBeHidden();
  await expect(notices).toContainText("Čekáme na první avízo od");
  await expect(notices.locator("time")).toHaveAttribute("datetime", /Z$/);
  await account.fill("000000-0000123457/3030");
  await page.getByLabel("Název účtu (nepovinné)", { exact: true }).fill("Provoz");
  await expect(form.getByRole("alert")).toHaveCount(0);
  await expect(form.getByText(/Ponecháme původní zápis/)).toBeVisible();
  await button("Uložit změny").tap();
  await expect(account).toHaveValue(bankAccount);
  const namedAccount = "Provoz · " + bankAccount;
  await expect(notices).toContainText(namedAccount);
  await button("Přidat účet").tap();
  await page.getByLabel("Další účet 1").fill("00123457/3030");
  await expect(form.getByText("Tento účet už máte zadaný.")).toBeVisible();
  await button("Zrušit změny").tap();
  await account.fill("123457/0710");
  await expect(form.getByRole("alert")).toContainText("vypnete příjem avíz pro");
  await expect(form.getByRole("alert")).toContainText(bankAccount);
  await expect(configure).toBeDisabled();
  await button("Zrušit změny").tap();
  await expect(configure).toBeEnabled();

  await page.setViewportSize({ width: 320, height: 560 });
  await page.reload();
  await configure.tap();
  await expect(dialog).toContainText(namedAccount);
  await expect(address).toHaveValue(first);
  await expect(auto).toBeChecked();
  await expect(balance).toBeChecked();
  expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await balance.tap();
  await expect(dialog).toContainText("Uložením smažete dosavadní zůstatek");
  await expect(rotate).toBeDisabled();
  await expect(disconnect).toBeDisabled();
  await expect(button("Uložit změny")).toBeInViewport({ ratio: 1 });
  await button("Uložit změny").tap();
  await expect(dialog).toBeHidden();
  await configure.tap();
  await expect(auto).toBeChecked();
  await expect(balance).not.toBeChecked();
  await expect(address).toHaveValue(first);

  await rotate.tap();
  await expect(dialog).toContainText("okamžitě přestane přijímat zprávy");
  await button("Zpět").tap();
  await expect(address).toHaveValue(first);
  await rotate.tap();
  await button("Vygenerovat novou adresu").tap();
  await expect(address).toHaveValue(/^bank-[a-f0-9]{40}@/);
  const second = await address.inputValue();
  expect(second).not.toBe(first);
  expect(second.split("@")[1]).toBe(domain);
  await button("Hotovo").tap();
  await expect(dialog).toBeHidden();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);

  await page.reload();
  await configure.tap();
  await expect(address).toHaveValue(second);
  await expect(auto).toBeChecked();
  await expect(balance).not.toBeChecked();
  await disconnect.tap();
  await expect(dialog).toContainText("Adresa pro avíza přestane fungovat");
  await button("Odpojit účet").tap();
  await expect(dialog).toBeHidden();
  await expect(connect).toBeVisible();
  await page.reload();
  await expect(connect).toBeVisible();
  await expect(configure).toHaveCount(0);

  // Only saved accounts can receive mail. Saving updates the section without reloading.
  await page.setViewportSize({ width: 1280, height: 820 });
  await expect(connect).toBeEnabled();
  await account.fill("123457/0710");
  await button("Uložit změny").tap();
  await expect(notices).toContainText("u podporované banky");
  await expect(connect).toHaveCount(0);
  await account.fill(bankAccount);
  await expect(connect).toHaveCount(0);
  await button("Uložit změny").tap();
  await expect(connect).toBeEnabled();
  await form.getByRole("link", { name: "Historie plateb" }).click();
  await expect(page.getByRole("heading", { name: "Historie plateb" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Bankovní avíza" })).toHaveCount(0);
  if (process.env.CINKBOT_TEST_TRANSACTIONS !== "1") {
    await expect(button("Přidat testovací platbu")).toHaveCount(0);
    await expect(button("Náhled avíza")).toHaveCount(0);
  }
  await page.getByRole("link", { name: "Bankovní účty" }).click();
  await expect(page).toHaveURL(path + "/nastaveni/banka#aviza");
  await expect(notices).toBeInViewport();
  expect(exposed).toBe(false);
});
