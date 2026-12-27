import { expect, test } from "@playwright/test";
import { prepareInvoiceProfile } from "./invoice-profile.ts";
import { expectTools } from "./webmcp.ts";

test.use({ serviceWorkers: "block", extraHTTPHeaders: { "x-test-client": "127.0.0.230" } });

test("the date field remains usable when the calendar is slow or unavailable", async ({ page }) => {
  const { path } = await prepareInvoiceProfile(page);
  await page.goto(path + "/faktury/nova");
  await expectTools(page, true);
  const date = page.getByRole("textbox", { name: "Datum vystavení", exact: true });
  const popup = page.getByRole("dialog", { name: "Datum vystavení", exact: true });
  const release = Promise.withResolvers<void>();
  // Only delay chunks requested after hydration. Typing dates needs no calendar.
  await page.route("**/_app/**/*.js", async (route) => {
    await release.promise;
    await route.abort("connectionfailed");
  });
  try {
    await date.fill("29. 2. 2028");
    await date.press("ArrowDown");
    await expect(popup.getByRole("status")).toContainText("Načítám kalendář");
    await page.keyboard.press("Escape");
    await expect(popup).toBeHidden();
    await expect(date).toBeFocused();
    await date.press("ArrowDown");
    await expect(popup.getByRole("status")).toBeVisible();
  } finally {
    release.resolve();
  }
  await expect(popup.getByRole("alert")).toContainText("Datum můžete zadat ručně");
  await popup.getByRole("button", { name: "Zavřít" }).click();
  await expect(date).toHaveValue("29. 2. 2028");
  await date.fill("2028-03-01");
  await date.blur();
  await expect(date).toHaveValue("1. 3. 2028");
});

test("a selected day keeps the primary text color on hover in both themes", async ({ page }) => {
  const { path } = await prepareInvoiceProfile(page);
  await page.goto(path + "/faktury/nova");
  await expectTools(page, true);
  await page.getByRole("button", { name: "Vybrat datum vystavení" }).click();
  const selected = page.locator("[data-bits-day][data-selected]");
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    await page.mouse.move(0, 0);
    await expect(page.locator("html")).toHaveCSS("color-scheme", colorScheme);
    const color = await selected.evaluate((el) => getComputedStyle(el).color);
    await selected.hover();
    await expect(selected).toHaveCSS("color", color);
  }
});
