import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { localApp } from "./local-app.ts";
import { register } from "./auth.ts";
import { currentProfile } from "./profile.ts";

test.use({
  extraHTTPHeaders: { "x-test-client": "127.0.0.134" },
  viewport: { width: 375, height: 720 },
  isMobile: true,
  hasTouch: true,
});

test("installation targets the dashboard and uses the Cinkbot icons", async ({ page }) => {
  await page.goto("/");
  const link = page.locator('link[rel="manifest"]');
  await expect(link).toHaveAttribute("href", "/manifest.webmanifest");
  const response = await page.request.get("/manifest.webmanifest");
  expect(response.headers()["content-type"]).toContain("application/manifest+json");
  const manifest = await response.json();
  expect(manifest).toMatchObject({
    id: "/",
    name: "Cinkbot",
    start_url: "/?view=overview",
    scope: "/",
    display: "standalone",
    lang: "cs",
  });
  await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute(
    "content",
    manifest.theme_color
  );
  const apple = await page.locator('link[rel="apple-touch-icon"]').getAttribute("href");
  for (const [size, purpose] of [
    [192, "any"],
    [512, "any"],
    [512, "maskable"],
    [180, "apple"],
  ] as const) {
    const src =
      purpose === "apple"
        ? apple
        : manifest.icons.find(
            (icon: { purpose: string; sizes: string }) =>
              icon.purpose === purpose && icon.sizes === size + "x" + size
          )?.src;
    expect(src).toBeTruthy();
    const png = await page.request.get(src);
    expect(png.headers()["content-type"]).toContain("image/png");
    const buffer = await png.body();
    expect([buffer.readUInt32BE(16), buffer.readUInt32BE(20)]).toEqual([size, size]);
  }
  await page.goto("/zapomenute-heslo");
  await expect(link).toHaveCount(0);
});

// An offline browser context can still let the service worker reach the
// server in Firefox. Stop only this test's server to exercise a real outage.
const standalone = test.extend<{ app: Awaited<ReturnType<typeof localApp>> }>({
  app: async ({}, use) => {
    await using server = await localApp();
    await use(server);
  },
  baseURL: async ({ app }, use) => use(app.origin),
});

standalone("offline retry rechecks the session", async ({ page, context, app }) => {
  await page.goto("/registrace");
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  const email = `pwa-${randomUUID()}@example.test`;
  await register(page, "Test instalace", email);
  await page.getByRole("button", { name: "Pokračovat" }).click();
  await page.getByRole("link", { name: "Nastavit později" }).click();
  await expect(page.getByRole("heading", { name: "Přehled", exact: true })).toBeVisible();
  const { path } = await currentProfile(page);
  const cookies = await context.cookies();
  expect(
    cookies.some(
      (cookie) => cookie.name.endsWith("session_token") && cookie.expires > Date.now() / 1000
    )
  ).toBe(true);
  const { start_url } = await (await page.request.get("/manifest.webmanifest")).json();
  await page.goto(start_url);
  await expect(page).toHaveURL(path);
  await expect(page.locator('link[rel="manifest"]')).toHaveCount(1);

  const target = path + "/faktury?search=soukrome";
  await page.goto(target);
  await context.clearCookies();
  await app.stop();
  await context.setOffline(true);
  const response = await page.reload();
  expect(response?.fromServiceWorker()).toBe(true);
  expect(response?.status()).toBe(503);
  expect(response?.headers()["cache-control"]).toContain("no-store");
  await expect(page.getByRole("heading", { name: "Jste offline" })).toBeVisible();
  const html = await page.content();
  for (const value of [email, path, "soukrome", "Test instalace"])
    expect(html).not.toContain(value);

  await app.start();
  await context.setOffline(false);
  await page.getByRole("link", { name: "Zkusit znovu" }).click();
  await expect(page.getByRole("heading", { name: "Přihlášení" })).toBeVisible();
  expect(new URL(page.url()).searchParams.get("next")).toBe(target);
  // SvelteKit may create an empty cache for prerendered remote functions.
  const entries = await page.evaluate(async () => {
    const keys = await caches.keys();
    return Promise.all(keys.map(async (name) => (await (await caches.open(name)).keys()).length));
  });
  expect(entries.every((count) => count === 0)).toBe(true);
});

test("client-side navigation can retry the same page after reconnecting", async ({
  page,
  context,
}) => {
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Zobrazit znaky" })).toBeEnabled();
  await context.setOffline(true);
  await page.getByRole("link", { name: "Vytvořit účet" }).click();
  await expect(page.getByRole("heading", { name: "Jste offline" })).toBeVisible();
  await context.setOffline(false);
  await page.getByRole("link", { name: "Zkusit znovu" }).click();
  await expect(page.getByRole("heading", { name: "Vytvořte si účet" })).toBeVisible();
});

test("a failed page request can retry with GET even when the browser reports online", async ({
  page,
}) => {
  const query = "?next=" + encodeURIComponent("/p/test/faktury?search=test");
  await page.goto("/" + query);
  await expect(page.getByRole("button", { name: "Zobrazit znaky" })).toBeEnabled();
  await page.route(/\/registrace\/__data\.json/, (route) => route.abort("connectionfailed"));
  await page.getByRole("link", { name: "Vytvořit účet" }).click();
  await expect(page.getByRole("heading", { name: "Stránku se nepodařilo otevřít" })).toBeVisible();
  expect(await page.evaluate(() => navigator.onLine)).toBe(true);
  await expect(page.getByRole("link", { name: "Zpět do aplikace" })).toBeVisible();

  const navigation = page.waitForRequest((request) => request.isNavigationRequest());
  await page.getByRole("link", { name: "Zkusit znovu" }).click();
  expect((await navigation).method()).toBe("GET");
  await expect(page).toHaveURL("/registrace" + query);
  await expect(page.getByRole("heading", { name: "Vytvořte si účet" })).toBeVisible();
});
