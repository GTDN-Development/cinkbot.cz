import { expect, test, type Page } from "@playwright/test";
import { prepareInvoiceProfile } from "./invoice-profile.ts";

test.use({ extraHTTPHeaders: { "x-test-client": "127.0.0.187" } });

function mode(page: Page, name: string) {
  return page.getByRole("group", { name: "Barevný režim" }).getByRole("radio", { name });
}

test("theme follows the system until explicitly set and stays in sync across tabs", async ({
  page,
  context,
}) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/");
  const root = page.locator("html");
  await expect(mode(page, "Podle systému")).toBeChecked();
  await expect(root).toHaveCSS("color-scheme", "dark");
  await page.emulateMedia({ colorScheme: "light" });
  await expect(root).not.toHaveClass(/dark/);
  const dark = mode(page, "Tmavý režim");
  await dark.check();
  await expect(root).toHaveClass(/dark/);
  // A stored choice is already active without the application bundle.
  await page.route("**/_app/**/*.js", (route) => route.abort());
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(root).toHaveCSS("color-scheme", "dark");
  await page.unroute("**/_app/**/*.js");
  await page.reload();
  await expect(dark).toBeChecked();
  const second = await context.newPage();
  await second.emulateMedia({ colorScheme: "dark" });
  await second.goto("/registrace");
  await expect(mode(second, "Tmavý režim")).toBeChecked();
  await mode(second, "Světlý režim").check();
  await expect(mode(page, "Světlý režim")).toBeChecked();
  await expect(root).not.toHaveClass(/dark/);
  await mode(page, "Světlý režim").press("ArrowLeft");
  await expect(mode(second, "Podle systému")).toBeChecked();
  await expect(second.locator("html")).toHaveClass(/dark/);
  await expect(root).not.toHaveClass(/dark/);
});

test("theme still works for the current page with storage disabled", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, "localStorage", {
      get() {
        throw new DOMException("Unavailable", "SecurityError");
      },
    });
  });
  await page.goto("/");
  await mode(page, "Tmavý režim").check();
  await expect(page.locator("html")).toHaveClass(/dark/);
  await mode(page, "Světlý režim").check();
  await expect(page.locator("html")).not.toHaveClass(/dark/);
});

test("workspace appearance follows footer, account and mobile choices across breakpoints", async ({
  page,
}) => {
  await prepareInvoiceProfile(page);
  await page.evaluate(() => document.fonts.ready);
  const header = page.locator("[data-app-shell] > header");
  const footer = page.locator("[data-app-shell] > footer");
  const group = footer.getByRole("group", { name: "Barevný režim" });
  const account = page.getByRole("button", { name: "Účet a odhlášení" });
  const appearance = page.getByRole("menu").getByRole("group", { name: "Vzhled" });
  const item = (name: string) => appearance.getByRole("menuitemradio", { name });
  await expect(header.getByRole("group", { name: "Barevný režim" })).toHaveCount(0);
  await expect(group).toBeVisible();
  await mode(page, "Světlý režim").check();
  await account.click();
  await expect(item("Světlý režim")).toBeChecked();
  await item("Světlý režim").press("ArrowDown");
  await expect(item("Tmavý režim")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(account).toBeFocused();
  await expect(page.locator("html")).toHaveClass(/dark/);
  await expect(mode(page, "Tmavý režim")).toBeChecked();
  await mode(page, "Podle systému").check();
  await account.click();
  await expect(item("Podle systému")).toBeChecked();
  await item("Světlý režim").click();
  await expect(mode(page, "Světlý režim")).toBeChecked();
  await mode(page, "Tmavý režim").check();
  for (const width of [1440, 1280, 1279, 1120, 1024, 1023, 640, 400, 320]) {
    await page.setViewportSize({ width, height: 720 });
    for (const region of [header, footer]) {
      await expect
        .poll(() => region.evaluate((e) => e.scrollWidth - e.clientWidth), {
          message: "workspace shell at " + width,
        })
        .toBeLessThanOrEqual(1);
    }
    if (width >= 1024)
      await expect(group.getByRole("radio", { name: "Tmavý režim" })).toBeChecked();
    else await expect(group).toBeHidden();
  }
  await page.getByRole("button", { name: "Otevřít nabídku" }).click();
  await expect(mode(page, "Tmavý režim")).toBeChecked();
  await mode(page, "Světlý režim").check();
  await expect(page.locator("html")).not.toHaveClass(/dark/);
  await page.getByRole("button", { name: "Zavřít nabídku" }).click();
  await expect(page.getByRole("dialog", { name: "Nabídka" })).toBeHidden();
  await account.click();
  await expect(item("Světlý režim")).toBeChecked();
  await item("Tmavý režim").click();
  await expect(page.locator("html")).toHaveClass(/dark/);
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(mode(page, "Tmavý režim")).toBeChecked();
});

test("a preference changed in another tab during startup wins over the first paint", async ({
  page,
  context,
}) => {
  const other = await context.newPage();
  await other.goto("/");
  await mode(other, "Tmavý režim").check();
  const gate = Promise.withResolvers<void>();
  await page.route("**/_app/**/*.js", async (route) => {
    await gate.promise;
    await route.continue();
  });
  const ready = page.goto("/");
  try {
    await expect(page.locator("html")).toHaveClass(/dark/);
    await mode(other, "Světlý režim").check();
  } finally {
    gate.resolve();
  }
  await ready;
  await expect(mode(page, "Světlý režim")).toBeChecked();
  await expect(page.locator("html")).not.toHaveClass(/dark/);
});
