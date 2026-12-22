import { expect, test } from "@playwright/test";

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
