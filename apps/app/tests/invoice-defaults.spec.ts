import { expect, test } from "@playwright/test";
import { prepareInvoiceProfile } from "./invoice-profile.ts";

test.use({ extraHTTPHeaders: { "x-test-client": "127.0.0.132" } });

test("continue a series and preview invoice and reminder defaults on a phone", async ({ page }) => {
  const { path, invoice, replyTo } = await prepareInvoiceProfile(page);
  const year = Number(invoice.issueDate.slice(0, 4));
  const last = "FB" + year + "0042";
  const next = "FB" + year + "0043";
  const intro = "Fakturujeme vám konzultaci.";
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(path + "/nastaveni/faktury");
  await expect(page.getByRole("switch")).toBeVisible();
  await page.getByLabel("Způsob úhrady").selectOption("cash");
  await page.getByLabel("Výchozí jednotka").fill("hod");
  await page.getByLabel("Úvodní text nad položkami").fill(intro);
  await page.getByText("Navázat na poslední fakturu").click();
  await page.getByLabel("Číslo poslední vystavené faktury").fill(last);
  await page.getByRole("button", { name: "Převzít řadu" }).click();
  await expect(page.getByLabel("Předpona vlastní řady")).toHaveValue("FB");
  await expect(page.getByLabel("Za rokem")).toHaveValue("");
  await expect(page.getByLabel("Počet číslic pořadí")).toHaveValue("4");
  await expect(page.getByLabel("Další pořadové číslo")).toHaveValue("43");
  const preview = page.locator("#numbering");
  await page.getByLabel("Další pořadové číslo").fill("999999");
  await expect(preview).toContainText(
    "Poslední číslo řady pro rok " + year + " je FB" + year + "999999"
  );
  await expect(preview).not.toContainText("Další faktura dostane číslo");
  await page.getByLabel("Další pořadové číslo").fill("43");
  await expect(preview).toContainText(next);
  await expect(preview).toContainText("FB" + (year + 1) + "0001");
  await expect(preview).toContainText("variabilní symbol " + year + "0043");
  const templates = page.getByRole("region", { name: "E-mailové šablony" });
  async function editTemplate(label: string, value: string) {
    const field = templates.getByLabel(label, { exact: true });
    await field.click();
    await expect(field).toBeFocused();
    await field.fill(value);
    await expect(field).toHaveValue(value);
  }
  await editTemplate("Předmět e-mailu s fakturou", "Doklad {číslo}");
  await editTemplate("Text e-mailu s fakturou", "K úhradě {částka}.");
  await expect(templates).toContainText(replyTo);
  await expect(templates).toContainText("Doklad " + next);
  await expect(templates).toContainText("K úhradě 12 500 Kč.");
  await templates.getByText("Upomínka", { exact: true }).click();
  await editTemplate("Předmět upomínky", "Připomenutí {číslo}");
  await editTemplate("Text upomínky", "Zbývá {částka}.");
  await expect(templates).toContainText("Zbývá 2 500 Kč.");
  await expect(templates).toContainText("Připomenutí " + next);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  await page.getByRole("button", { name: "Uložit změny" }).click();
  await expect(page.getByRole("status")).toContainText("Uloženo v");
  await page.reload();
  await expect(page.getByRole("switch")).toBeVisible();
  await expect(preview).toContainText(next);
  await expect(templates.getByLabel("Předmět e-mailu s fakturou")).toHaveValue("Doklad {číslo}");
  await templates.getByText("Upomínka", { exact: true }).click();
  await expect(templates.getByLabel("Text upomínky")).toHaveValue("Zbývá {částka}.");

  await page.goto(path + "/faktury/nova");
  await expect(page.getByLabel("Způsob úhrady")).toHaveValue("cash");
  await expect(page.getByLabel("Úvodní text nad položkami")).toHaveValue(intro);
  await expect(page.getByLabel("Jednotka 1")).toHaveValue("hod");
  await page.getByLabel("Jednotka 1").fill("den");
  await page.getByRole("button", { name: "Přidat položku", exact: true }).click();
  await expect(page.getByLabel("Jednotka 1")).toHaveValue("den");
  await expect(page.getByLabel("Jednotka 2")).toHaveValue("hod");
});
