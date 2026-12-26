import { expect, test } from "@playwright/test";
import { prepareInvoiceProfile } from "./invoice-profile.ts";

test.use({ extraHTTPHeaders: { "x-test-client": "127.0.0.93" } });

test("opens one unmatched transfer, preserves it on read and opts into only the chosen digest", async ({
  page,
}) => {
  test.setTimeout(60_000);
  const { path } = await prepareInvoiceProfile(page);
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const bell = page.getByRole("link", { name: /^Upozornění/ });
  await page.goto(path + "/faktury/parovani");
  await button("Přidat testovací platbu").click();
  await page.getByLabel("Částka v Kč").fill("12,50");
  await button("Přidat platbu").click();
  await expect(bell).toHaveAccessibleName("Upozornění · Nepřečteno 1");
  await page.setViewportSize({ width: 320, height: 720 });
  await bell.click();
  await expect(page.getByRole("heading", { name: "Upozornění", exact: true })).toBeVisible();
  await expect(page.getByText("Nepřečteno", { exact: true })).toBeAttached();
  await page.getByRole("link", { name: "Upomínky", exact: true }).click();
  await expect(button("Vyřešit")).toHaveCount(0);
  await page.getByRole("link", { name: "Nespárované platby", exact: true }).click();
  await expect(button("Vyřešit")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await button("Ranní souhrn").click();
  const preference = page.getByRole("checkbox", { name: "Nespárované testovací platby" });
  await expect(preference).not.toBeChecked();
  await preference.click();
  await button("Uložit").click();
  await expect(page.getByText("Ranní souhrn jsme nastavili.")).toBeVisible();
  await button("Vyřešit").click();
  await expect(page.getByRole("dialog")).toContainText("Kontrola platby");
  await button("Zrušit").click();
  await expect(bell).toHaveAccessibleName("Upozornění");
  await page.reload();
  await expect(button("Vyřešit")).toBeVisible();
  await expect(page.getByText("Nepřečteno", { exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: /Ranní souhrn/ }).click();
  await expect(preference).toBeChecked();
  await expect(page.getByRole("checkbox", { checked: true })).toHaveCount(1);
  await preference.click();
  await button("Uložit").click();
  await expect(page.getByText("Ranní souhrn je vypnutý.")).toBeVisible();
  const second = await page.context().newPage();
  const filtered = path + "/upozorneni?filter=payment";
  await second.goto(filtered);
  const secondBell = second.getByRole("link", { name: /^Upozornění/ });
  const action = second.getByRole("button", { name: "Vyřešit" });
  await expect(secondBell).toHaveAccessibleName("Upozornění");
  await expect(action).toHaveAccessibleDescription(/Nespárovaná testovací platba.*12,50/);
  await button("Vyřešit").click();
  await button("Vyřadit").click();
  await button("Vyřadit platbu").click();
  await expect(page.getByText("Platba je vyřazená.")).toBeVisible();
  await expect(button("Vyřešit")).toHaveCount(0);

  // The already opened payment disappeared without changing the unread count.
  await second.bringToFront();
  await second.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(action).toHaveCount(0);
  await expect(second.getByText("V tomto výběru nejsou žádná upozornění")).toBeVisible();
  await expect(secondBell).toHaveAccessibleName("Upozornění");
  await expect(second).toHaveURL(filtered);
  await second.close();
});
