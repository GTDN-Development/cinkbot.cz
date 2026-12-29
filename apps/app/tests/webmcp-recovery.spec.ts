import { randomUUID } from "node:crypto";
import { customerRecord } from "@cinkbot/core/directory";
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

async function revalidatedCatalog(page: Page) {
  const response = await page.waitForResponse(
    (res) =>
      catalog.test(res.url()) && res.status() !== 503 && !!res.request().headers()["if-none-match"],
    { timeout: 5000 }
  );
  // WebKit can report 200 to Playwright even when fetch receives 304.
  // Replay that same conditional GET outside the browser to check the wire status.
  const raw = response.status() === 200 ? await page.request.fetch(response.request()) : response;
  expect(raw.status()).toBe(304);
  expect(raw.headers().etag).toBe(response.request().headers()["if-none-match"]);
  return response;
}

test.describe("conditional discovery", () => {
  test.use({ extraHTTPHeaders: { "x-test-client": "127.0.0.246" } });

  test("a matching tag only reuses tools for the current authorized profile", async ({ page }) => {
    const recheck = revalidatedCatalog(page);
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    const same = await recheck;
    const etag = same.headers().etag;
    expect(etag).toBeTruthy();
    expect(same.request().headers()["if-none-match"]).toBe(etag);
    expect(same.headers()["cache-control"]).toBe("private, no-store");
    const mismatch = await page.request.get(same.url(), {
      headers: { "if-none-match": etag, "x-cinkbot-user": randomUUID() },
    });
    expect(mismatch.status()).toBe(403);

    await page.getByRole("button", { name: /Přepnout fakturační profil/ }).click();
    await page.getByRole("link", { name: "Přidat profil" }).click();
    await expect.poll(() => page.evaluate(() => window.testTools.size)).toBe(0);
    await page.getByLabel("Jméno nebo název firmy").fill("Jiný profil");
    const discovery = page.waitForResponse(
      (response) => catalog.test(response.url()) && response.url() !== same.url()
    );
    await page.getByRole("button", { name: "Vytvořit profil" }).click();
    const next = await discovery;
    expect(next.status()).toBe(200);
    expect(next.request().headers()["if-none-match"]).toBeUndefined();
    expect(next.headers().etag).not.toBe(etag);
    await expectTools(page, true);
    const otherProfile = await page.request.get(next.url(), {
      headers: {
        "if-none-match": etag,
        "x-cinkbot-user": same.request().headers()["x-cinkbot-user"],
      },
    });
    expect(otherProfile.status()).toBe(200);
    expect(otherProfile.headers().etag).toBe(next.headers().etag);

    await page.context().clearCookies();
    const expired = page.waitForResponse(catalog);
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    const denied = await expired;
    expect(denied.request().headers()["if-none-match"]).toBe(next.headers().etag);
    expect(denied.status()).toBe(401);
    await expect.poll(() => page.evaluate(() => window.testTools.size)).toBe(0);
  });
});

test.describe("contact creation", () => {
  test.use({ extraHTTPHeaders: { "x-test-client": "127.0.0.97" } });

  test("an explicit retry after a lost response shows one contact in the directory", async ({
    page,
  }) => {
    await page
      .getByRole("navigation", { name: "Hlavní navigace" })
      .getByRole("link", { name: "Kontakty" })
      .click();
    await expect(page.getByRole("heading", { name: "Kontakty" })).toBeVisible();
    await expectTools(page, true);
    const input = { name: "Dílna bez IČO", requestId: randomUUID() };
    await page.route(
      /\/api\/webmcp\/create_customer\?business=/,
      async (route) => {
        const response = await route.fetch({ maxRetries: 0 });
        expect(response.ok()).toBe(true);
        await route.abort();
      },
      { times: 1 }
    );
    expect(await invoke(page, "create_customer", input)).not.toHaveProperty("id");
    const saved = customerRecord.parse(await invoke(page, "create_customer", input));
    expect(await invoke(page, "list_customers")).toMatchObject({ total: 1, items: [saved] });
    await expect(page.getByRole("link", { name: input.name, exact: true })).toHaveAttribute(
      "href",
      new RegExp("/kontakty/" + saved.id + "$")
    );
  });
});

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
    const recovery = revalidatedCatalog(page);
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
  const initial = page.waitForResponse(catalog);
  const retry = revalidatedCatalog(page);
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
  const first = await initial;
  expect(first.status()).toBe(200);
  expect(first.request().headers()["if-none-match"]).toBeUndefined();
  expect((await retry).request().headers()["if-none-match"]).toBe(first.headers().etag);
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
