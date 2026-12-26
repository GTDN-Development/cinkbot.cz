import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { register } from "./auth.ts";
import { expectTools, installToolManager, invoke } from "./webmcp.ts";

test.use({ serviceWorkers: "block", extraHTTPHeaders: { "x-test-client": "127.0.0.96" } });

const catalog = /\/api\/webmcp\?business=/;

test.beforeEach(async ({ page }) => {
  await installToolManager(page);
  await page.goto("/registrace");
  await register(page, "Obnova nástrojů", `tools-${randomUUID()}@example.test`);
  await page.getByRole("button", { name: "Pokračovat" }).click();
  await expect(page.getByRole("button", { name: "Hledat v aplikaci" })).toBeVisible();
  await expectTools(page, true);
});

async function refresh(page: Page, status: number) {
  await page.route(catalog, (route) => route.fulfill({ status }), { times: 1 });
  const response = page.waitForResponse(catalog);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  expect((await response).status()).toBe(status);
}

test("a temporary catalog failure keeps an in-flight write and retries only discovery", async ({
  page,
}) => {
  const stored = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  let posts = 0;
  await page.route(/\/api\/webmcp\/create_customer\?business=/, async (route) => {
    posts++;
    const response = await route.fetch();
    stored.resolve();
    await release.promise;
    await route.fulfill({ response });
  });
  const name = "Zákazník při výpadku";
  const write = invoke(page, "create_customer", { name });
  try {
    await stored.promise;
    const recovery = page.waitForResponse(
      (response) => catalog.test(response.url()) && response.ok(),
      { timeout: 5000 }
    );
    await refresh(page, 503);
    await recovery;
  } finally {
    release.resolve();
  }
  expect(await write).toMatchObject({ name, version: 1 });
  expect(posts).toBe(1);
  await expectTools(page, true);
  expect(await invoke(page, "list_customers")).toMatchObject({ total: 1 });
});

test("denied discovery removes tools and online recovery retries a failed registration", async ({
  page,
}) => {
  const count = () => page.evaluate(() => window.testTools.size);
  await refresh(page, 401);
  await expect.poll(count).toBe(0);
  await page.evaluate(() => {
    // Simulate one temporary registration collision in the browser's tool manager.
    const tools = window.testTools;
    const set = tools.set;
    tools.set = function (name, tool) {
      if (name === "list_customers") {
        this.set = set;
        throw new Error("Temporary name collision");
      }
      return set.call(this, name, tool);
    };
    window.dispatchEvent(new Event("online"));
  });
  await expectTools(page, true);
  await refresh(page, 403);
  await expect.poll(count).toBe(0);
});

test("leaving a profile cancels its scheduled discovery and online listener", async ({ page }) => {
  await page.clock.install();
  let requests = 0;
  await page.route(catalog, (route) => {
    requests++;
    return route.fulfill({ status: 429, headers: { "retry-after": "30" } });
  });
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect.poll(() => requests).toBe(1);
  await page.getByRole("button", { name: /Přepnout fakturační profil/ }).click();
  await page.getByRole("link", { name: "Přidat profil" }).click();
  await expect.poll(() => page.evaluate(() => window.testTools.size)).toBe(0);
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await page.clock.fastForward(31_000);
  expect(requests).toBe(1);
});
