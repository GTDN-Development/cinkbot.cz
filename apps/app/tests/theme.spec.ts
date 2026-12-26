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

test("the workspace keeps the theme accessible at breakpoints without crowding the header", async ({
  page,
}) => {
  await prepareInvoiceProfile(page);
  await page.evaluate(() => document.fonts.ready);
  await mode(page, "Tmavý režim").check();
  for (const width of [1440, 1280, 1279, 1120, 1024, 1023, 640, 400, 320]) {
    await page.setViewportSize({ width, height: 720 });
    const header = page.locator("header").first();
    await expect
      .poll(() => header.evaluate((e) => e.scrollWidth - e.clientWidth), {
        message: "header at " + width,
      })
      .toBeLessThanOrEqual(1);
    if (width >= 1024) await expect(mode(page, "Tmavý režim")).toBeChecked();
  }
  await page.getByRole("button", { name: "Otevřít nabídku" }).click();
  await expect(mode(page, "Tmavý režim")).toBeChecked();
  await mode(page, "Světlý režim").check();
  await expect(page.locator("html")).not.toHaveClass(/dark/);
  await page.getByRole("button", { name: "Zavřít nabídku" }).click();
  await expect(page.getByRole("dialog", { name: "Nabídka" })).toBeHidden();
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(mode(page, "Světlý režim")).toBeChecked();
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
