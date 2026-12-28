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

test("theme changes skip color transitions but keep button hover transitions", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/");
  const button = page.getByRole("button", { name: "Přihlásit se", exact: true });
  // Stretch the regular button transition so a slow test runner cannot miss it.
  await button.evaluate((el) => (el.style.transitionDuration = "10s"));
  const changing = () =>
    button.evaluate((el) =>
      el
        .getAnimations()
        .some((a) => a instanceof CSSTransition && a.transitionProperty === "background-color")
    );
  await expect(button).toHaveCSS("transition-duration", "10s");
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(page.locator("html")).toHaveClass(/dark/);
  expect(await changing()).toBe(false);
  await mode(page, "Světlý režim").check();
  await expect(page.locator("html")).not.toHaveClass(/dark/);
  expect(await changing()).toBe(false);
  await button.hover();
  await expect.poll(changing).toBe(true);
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
  const openMenu = header.getByRole("button", { name: "Otevřít nabídku" });
  const submenu = page.getByRole("menuitem", { name: /^Vzhled/ });
  const appearance = page.getByRole("group", { name: "Vzhled" });
  const item = (name: string) => appearance.getByRole("menuitemradio", { name });
  await expect(header.getByRole("group", { name: "Barevný režim" })).toHaveCount(0);
  await expect(group).toBeVisible();
  await mode(page, "Světlý režim").check();
  await account.click();
  await expect(appearance).toBeHidden();
  await submenu.press("ArrowRight");
  await expect(item("Světlý režim")).toBeChecked();
  await expect(item("Podle systému")).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(item("Světlý režim")).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(item("Tmavý režim")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(account).toBeFocused();
  await expect(page.locator("html")).toHaveClass(/dark/);
  await expect(mode(page, "Tmavý režim")).toBeChecked();
  await mode(page, "Podle systému").check();
  await account.click();
  await submenu.click();
  await expect(item("Podle systému")).toBeChecked();
  await appearance.evaluate(async (el) => {
    const menu = el.closest('[role="menu"]')!;
    await Promise.all(menu.getAnimations().map((a) => a.finished));
  });
  await item("Světlý režim").hover();
  await item("Světlý režim").click();
  await expect(mode(page, "Světlý režim")).toBeChecked();
  await mode(page, "Tmavý režim").check();
  // Increasing text size independently of viewport zoom must keep the menu
  // and profile switcher reachable. The icon survives even without its label.
  const largerText = await page.addStyleTag({ content: "html { font-size: 24px }" });
  for (const width of [390, 640, 1024, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    await expect
      .poll(() => header.evaluate((e) => e.scrollWidth - e.clientWidth))
      .toBeLessThanOrEqual(1);
    await expect(header.getByRole("button", { name: /Přepnout fakturační profil/ })).toBeInViewport(
      { ratio: 1 }
    );
    await expect(width >= 1024 ? account : openMenu).toBeInViewport({ ratio: 1 });
  }
  await largerText.evaluate((node) => {
    node.parentNode?.removeChild(node);
  });
  for (const width of [1440, 1280, 1279, 1120, 1024, 1023, 640, 400, 320]) {
    await page.setViewportSize({ width, height: 720 });
    for (const region of [header, footer]) {
      await expect
        .poll(() => region.evaluate((e) => e.scrollWidth - e.clientWidth), {
          message: "workspace shell at " + width,
        })
        .toBeLessThanOrEqual(1);
    }
    if (width >= 1024) {
      await expect(group.getByRole("radio", { name: "Tmavý režim" })).toBeChecked();
      await expect(account).toBeVisible();
      await expect(openMenu).toBeHidden();
    } else {
      await expect(group).toBeHidden();
      await expect(account).toBeHidden();
      await expect(openMenu).toBeVisible();
    }
  }
  await expect(header.getByRole("button", { name: "Odhlásit se" })).toBeHidden();
  for (const control of [
    header.getByRole("button", { name: "Hledat v aplikaci" }),
    header.getByRole("link", { name: /^Upozornění/ }),
    header.getByRole("button", { name: /Přepnout fakturační profil/ }),
    openMenu,
  ]) {
    await expect(control).toBeInViewport({ ratio: 1 });
  }

  const menu = page.getByRole("dialog", { name: "Nabídka" });
  const openTheme = menu.getByRole("button", { name: /^Vzhled/ });
  const sheet = page.getByRole("dialog", { name: "Vzhled" });
  const choices = sheet.getByRole("group", { name: "Barevný režim" });
  const back = sheet.getByRole("button", { name: "Zpět do nabídky" });
  await openMenu.press("Enter");
  await expect(menu).toBeInViewport({ ratio: 1 });
  await expect(menu.getByRole("radio")).toHaveCount(0);
  await expect(openTheme).toContainText("Tmavý režim");
  await openTheme.press("Enter");
  await expect(sheet).toBeInViewport({ ratio: 1 });
  await expect(choices.getByRole("radio", { name: "Tmavý režim" })).toBeChecked();
  await expect(choices.getByRole("radio", { name: "Podle systému" })).toBeInViewport({ ratio: 1 });
  const light = choices.getByRole("radio", { name: "Světlý režim" });
  await light.check();
  await expect(light).toBeChecked();
  await expect(page.locator("html")).not.toHaveClass(/dark/);
  await back.click();
  await expect(sheet).toBeHidden();
  await expect(openTheme).toBeFocused();
  await expect(openTheme).toContainText("Světlý režim");
  await openTheme.click();
  await expect(light).toBeChecked();
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();
  await expect(openTheme).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await expect(openMenu).toBeFocused();

  await openMenu.click();
  await openTheme.click();
  await expect(light).toBeChecked();
  await page.setViewportSize({ width: 1024, height: 800 });
  await expect(sheet).toBeHidden();
  await expect(menu).toBeHidden();
  await expect(account).toBeVisible();
  await expect(group.getByRole("radio", { name: "Světlý režim" })).toBeChecked();
  await page.setViewportSize({ width: 320, height: 720 });
  await openMenu.click();
  await expect(sheet).toBeHidden();
  await menu.getByRole("button", { name: /^Osobní účet/ }).click();
  const personal = page.getByRole("dialog", { name: "Osobní účet" });
  await personal.getByRole("button", { name: "Odhlásit se" }).click();
  await expect(page.getByRole("button", { name: "Přihlásit se", exact: true })).toBeVisible();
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
