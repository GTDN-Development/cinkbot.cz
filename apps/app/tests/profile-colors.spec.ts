import { randomUUID } from "node:crypto";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { fruitPalette, paletteKeys, profileColorFor } from "@cinkbot/core/profile-colors";
import { expectSwatches } from "./palette.ts";
import { register } from "./auth.ts";
import { currentProfile } from "./profile.ts";

test.use({ serviceWorkers: "block", extraHTTPHeaders: { "x-test-client": "127.0.0.242" } });

async function setup(page: Page) {
  await page.goto("/registrace");
  await register(page, "Jana Nová", "palette-" + randomUUID() + "@example.test");
  await page.getByLabel("Jméno nebo název firmy").fill("Studio Brno");
  await page.getByRole("button", { name: "Pokračovat" }).click();
  await expect(page).toHaveURL(/\/zacit$/);
  const { path } = await currentProfile(page);
  await page.goto(path + "/nastaveni/fakturacni-udaje");
  // Hydration replaces the header summary. Read styles from the live trigger.
  await expect(page.getByRole("button", { name: /Přepnout fakturační profil/ })).toBeVisible();
  return path;
}

function avatar(page: Page) {
  // The unhydrated switcher is a native summary, the interactive one a popover trigger.
  return page.locator(
    'header [aria-label*="Přepnout fakturační profil"] [data-slot="avatar-fallback"]'
  );
}

// Resolve computed sRGB, OKLCH and light-dark() through the browser's own color pipeline.
async function colors(
  element: Locator,
  token?: "chart-1" | "chart-2" | "muted-foreground" | "profile-outline"
) {
  return element.evaluate((el, variable) => {
    // The settings page previews the workspace palette without mounting the dashboard.
    const probe = document.createElement("span");
    if (variable) {
      const surface = variable.startsWith("chart-") ? "card" : "accent";
      probe.style.cssText = `background:var(--${surface});color:var(--${variable})`;
      el.appendChild(probe);
    }
    const style = getComputedStyle(variable ? probe : el);
    const { backgroundColor, color } = style;
    probe.remove();
    const ctx = document.createElement("canvas").getContext("2d")!;
    // The standard button hover is translucent. Composite it on its actual surface.
    function luminance(color: string, parent: Element | null = null) {
      const layers = [color];
      for (let node = parent; node; node = node.parentElement) {
        layers.unshift(getComputedStyle(node).backgroundColor);
      }
      ctx.clearRect(0, 0, 1, 1);
      for (const layer of layers) {
        ctx.fillStyle = layer;
        ctx.fillRect(0, 0, 1, 1);
      }
      const pixel = ctx.getImageData(0, 0, 1, 1).data;
      if (pixel[3] !== 255) throw new Error("Non-opaque profile color " + color);
      return [0.2126, 0.7152, 0.0722].reduce((sum, weight, i) => {
        const c = pixel[i]! / 255;
        return sum + weight * (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
      }, 0);
    }
    const a = luminance(backgroundColor, el.parentElement);
    const b = luminance(color);
    return {
      background: backgroundColor,
      foreground: color,
      textLuminance: b,
      contrast: (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05),
    };
  }, token);
}

test("inactive tabs stay legible in every workspace palette", async ({ page }) => {
  await page.setExtraHTTPHeaders({ "x-test-client": "127.0.5.244" });
  const path = await setup(page);
  await page.goto(path + "/kontakty");
  const tab = page.getByRole("tab", { selected: false }).first();
  await expect(tab).toBeVisible();
  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await expect(page.locator("html")).toHaveCSS("color-scheme", scheme);
    for (const key of paletteKeys) {
      const color = profileColorFor(key);
      await page.locator("[data-profile-color]").evaluate((el, color) => {
        el.setAttribute("data-profile-color", color);
      }, color);
      await tab.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
      expect((await colors(tab)).contrast, scheme + " " + color).toBeGreaterThanOrEqual(4.5);
    }
  }
});

test("all profile colors preview in both modes, with readable initials and a reversible selection", async ({
  page,
}) => {
  test.setTimeout(60_000);
  await setup(page);
  const palette = page.getByRole("group", { name: "Barva profilu" });
  const choices = palette.getByRole("radio");
  await expect(choices).toHaveCount(paletteKeys.length);
  const rendered = new Set<string>();
  const swatches = new Set<string>();
  const activeSurfaces = new Set<string>();
  const chartPairs = new Set<string>();
  const marks = page.locator('header a[aria-label="Cinkbot, na přehled"] [role="img"]');
  // Both the full and compact versions keep the same mask and dimensions.
  const geometry = () =>
    marks.evaluateAll((elements) =>
      elements.map((el) => {
        const style = getComputedStyle(el);
        return [style.maskImage, style.maskSize, style.width, style.height];
      })
    );
  const originalGeometry = await geometry();
  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.setViewportSize({ width: scheme === "light" ? 1280 : 320, height: 720 });
    await expect(page.locator("html")).toHaveCSS("color-scheme", scheme);
    const unchanged = () =>
      page.locator("body").evaluate((body) => {
        const css = getComputedStyle(body);
        return ["--background", "--destructive", "--lime"].map((key) => css.getPropertyValue(key));
      });
    const baseline = await unchanged();
    await expectSwatches(palette, scheme);
    for (const key of paletteKeys) {
      const color = profileColorFor(key);
      const choice = palette.locator('input[value="' + color + '"]');
      await choice.check();
      await expect(choice).toBeChecked();
      await expect(choice).toHaveAccessibleName(
        fruitPalette[key].name + (key === "plum" ? " (výchozí)" : "")
      );
      const swatch = palette.locator('[data-palette="' + key + '"]');
      await expect(swatch.locator("svg")).toBeVisible();
      await expect(palette.locator("svg:visible")).toHaveCount(1);
      await expect(page.locator("[data-profile-color]")).toHaveAttribute(
        "data-profile-color",
        color
      );
      const missing = await page.locator("html").evaluate((root) => {
        const css = getComputedStyle(root);
        return [
          "background",
          "foreground",
          "card",
          "card-foreground",
          "popover",
          "popover-foreground",
          "primary",
          "primary-foreground",
          "secondary",
          "secondary-foreground",
          "muted",
          "muted-foreground",
          "accent",
          "accent-foreground",
          "destructive",
          "border",
          "input",
          "ring",
          "radius",
          "chart-1",
          "chart-2",
          "chart-3",
          "chart-4",
          "chart-5",
          "sidebar",
          "sidebar-foreground",
          "sidebar-primary",
          "sidebar-primary-foreground",
          "sidebar-accent",
          "sidebar-accent-foreground",
          "sidebar-border",
          "sidebar-ring",
        ].filter((name) => !css.getPropertyValue("--" + name).trim());
      });
      expect(missing, scheme + " " + color + " shadcn tokens").toEqual([]);
      const sample = await colors(swatch);
      const ui = await colors(avatar(page));
      const menu = page.getByRole("button", { name: "Otevřít nabídku" });
      const mobile = await menu.isVisible();
      if (mobile) await menu.click();
      const current = page
        .getByRole("navigation", { name: "Hlavní navigace" })
        .locator('a[aria-current="page"]');
      await expect(current).toBeVisible();
      const active = await colors(current);
      await expect(current).toHaveCSS("box-shadow", "none");
      await expect(current).toHaveCSS("border-bottom-width", "0px");
      expect(active.contrast).toBeGreaterThanOrEqual(4.5);
      activeSurfaces.add(active.background);
      if (mobile) {
        await page.keyboard.press("Escape");
        await expect(page.getByRole("dialog", { name: "Nabídka" })).toBeHidden();
      }
      const mark = marks.filter({ visible: true });
      expect(await geometry()).toEqual(originalGeometry);
      const original = color === "default";
      const lime = "rgb(217, 248, 73)";
      await expect(mark).not.toHaveCSS("mask-image", "none");
      await expect(mark.locator("svg")).toHaveCount(0);
      const symbol =
        original && scheme === "dark"
          ? lime
          : key === "lime" && scheme === "light"
            ? "rgb(150, 204, 33)"
            : sample.background;
      await expect(mark).toHaveCSS("background-color", symbol);
      const body = page.locator("body");
      const muted = await colors(body, "muted-foreground");
      const edge = await colors(body, "profile-outline");
      expect(muted.contrast, scheme + " " + color + " profile role").toBeGreaterThanOrEqual(4.5);
      expect(edge.contrast, scheme + " " + color + " photo ring").toBeGreaterThanOrEqual(3);
      const first = await colors(body, "chart-1");
      const second = await colors(body, "chart-2");
      const preview = palette.locator('[title="Barvy grafů"]');
      await expect(preview.locator(".bg-chart-1").first()).toHaveCSS(
        "background-color",
        first.foreground
      );
      await expect(preview.locator(".bg-chart-2").first()).toHaveCSS(
        "background-color",
        second.foreground
      );
      if (original && scheme === "dark") expect(second.foreground).toBe(lime);
      if (original && scheme === "light") expect(first.foreground).toBe("rgb(112, 64, 128)");
      chartPairs.add(first.foreground + second.foreground);
      await expect(preview.locator(".bg-chart-1").first()).toHaveCSS("box-shadow", "none");
      expect(
        Math.min(first.contrast, second.contrast),
        scheme + " " + color + " chart"
      ).toBeGreaterThanOrEqual(3);
      const [darker, lighter] = [first.textLuminance, second.textLuminance].sort((a, b) => a - b);
      expect((lighter + 0.05) / (darker + 0.05)).toBeGreaterThanOrEqual(2);
      expect(sample.contrast, scheme + " " + color + " checkmark").toBeGreaterThanOrEqual(4.5);
      expect(ui.contrast, scheme + " " + color + " initials").toBeGreaterThanOrEqual(4.5);
      if (color !== "default") {
        const save = page.getByRole("button", { name: "Uložit fakturační profil" });
        await expect(save).toHaveCSS("background-color", ui.background);
        await expect(save).toHaveCSS("color", ui.foreground);
        await expect(save).toHaveCSS("border-color", "rgba(0, 0, 0, 0)");
        await save.hover();
        await expect(save).not.toHaveCSS("background-color", ui.background);
        await save.evaluate(async (el) => {
          await Promise.all(el.getAnimations().map((a) => a.finished));
        });
        expect(
          (await colors(save)).contrast,
          scheme + " " + color + " hover"
        ).toBeGreaterThanOrEqual(4.5);
        await page.mouse.move(0, 0);
        await page.locator("#profile-address").focus();
        await expect(page.locator('[data-slot="input-group"]:has(#profile-address)')).toHaveCSS(
          "border-top-color",
          active.foreground
        );
      }
      expect(await unchanged()).toEqual(baseline);
      rendered.add(ui.background);
      swatches.add(sample.background);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
      page.viewportSize()!.width
    );
    await page.getByRole("button", { name: "Zrušit změny" }).click();
    await expect(choices.first()).toBeChecked();
  }
  for (const samples of [rendered, swatches, activeSurfaces, chartPairs]) {
    expect(samples.size).toBe(2 * paletteKeys.length);
  }
  await choices.first().press("ArrowRight");
  await expect(palette.getByRole("radio", { name: "Fík" })).toBeChecked();
  await page.getByRole("button", { name: "Uložit fakturační profil" }).click();
  await expect(page.getByRole("status")).toContainText("Uloženo v");
  await page.route("**/_app/**/*.js", (route) => route.abort());
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(palette.getByRole("radio", { name: "Fík" })).toBeChecked();
  await expect(avatar(page)).toHaveCSS(
    "background-color",
    await palette
      .locator('[data-palette="violet"]')
      .evaluate((el) => getComputedStyle(el).backgroundColor)
  );
});

test("discarding a preview, concurrent saves and returning to the default keep the saved theme scoped", async ({
  page,
  context,
}) => {
  const path = await setup(page);
  const settings = page.url();
  const choose = (tab: Page, name: string) => tab.getByRole("radio", { name, exact: true }).check();
  const save = (tab: Page) => tab.getByRole("button", { name: "Uložit fakturační profil" }).click();
  const original = await avatar(page).evaluate((el) => getComputedStyle(el).backgroundColor);
  await choose(page, "Banán");
  await page.getByRole("link", { name: "Kontakty", exact: true }).click();
  await page.getByRole("button", { name: "Zahodit změny" }).click();
  await expect(page).toHaveURL(path + "/kontakty");
  await expect(avatar(page)).toHaveCSS("background-color", original);
  await page.goto(settings);
  const stale = await context.newPage();
  await stale.goto(settings);
  await choose(stale, "Jablko");
  await choose(page, "Malina");
  await save(page);
  await expect(page.getByRole("status")).toContainText("Uloženo v");
  await save(stale);
  await expect(stale.getByRole("alert")).toContainText("Neuložené změny");
  await stale.getByRole("button", { name: "Načíst znovu" }).click();
  await expect(stale.getByRole("radio", { name: "Malina", exact: true })).toBeChecked();
  await stale.close();
  await page.goto(path + "/nastaveni/vzhled-faktur");
  await expect(
    page.getByRole("radiogroup", { name: "Barva" }).getByRole("radio", { name: "Švestka" })
  ).toBeChecked();
  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await expect(page.locator("html")).toHaveCSS("color-scheme", scheme);
    await expectSwatches(page.getByRole("radiogroup", { name: "Barva" }), scheme);
    const selected = page
      .getByRole("radiogroup", { name: "Šablona faktury" })
      .locator("label:has([aria-checked=true])");
    const edge = await colors(page.locator("body"), "profile-outline");
    // Shadcn retains a translucent inner border in dark mode and a solid ring in both.
    if (scheme === "light") await expect(selected).toHaveCSS("border-top-color", edge.foreground);
    expect(await selected.evaluate((el) => getComputedStyle(el).boxShadow)).toContain(
      edge.foreground
    );
  }
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto(settings);
  await choose(page, "Švestka (výchozí)");
  await save(page);
  await expect(page.getByRole("status")).toContainText("Uloženo v");
  await page.reload();
  await expect(avatar(page)).toHaveCSS("background-color", original);
  await expect(page.getByRole("radio", { name: "Švestka (výchozí)", exact: true })).toBeChecked();
});
