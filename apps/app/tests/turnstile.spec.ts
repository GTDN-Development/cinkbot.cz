import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:net";
import { expect, test, type Page } from "@playwright/test";
import { verifyEmail } from "./auth.ts";
import { messagesFor } from "./mailpit.ts";

const host = "127.0.0.1";

async function localPort() {
  await using listener = createServer();
  listener.listen(0, host);
  await once(listener, "listening");
  const address = listener.address();
  if (!address || typeof address === "string") throw new Error("Missing test server address");
  return address.port;
}

test.use({
  extraHTTPHeaders: { "x-test-client": "127.0.0.135" },
  serviceWorkers: "block",
  baseURL: async ({}, use) => {
    if (
      process.env.CINKBOT_TEST_DB !== "1" ||
      process.env.SMTP_HOST !== host ||
      new URL(process.env.TEST_MAILPIT_URL!).hostname !== host
    ) {
      throw new Error("Registration tests require the disposable database and local Mailpit");
    }
    const port = await localPort();
    const origin = `http://${host}:${port}`;
    const server = spawn(
      process.execPath,
      ["--import", "./tests/turnstile.ts", "scripts/server.mjs"],
      {
        stdio: "inherit",
        env: {
          ...process.env,
          HOST: host,
          PORT: String(port),
          ORIGIN: origin,
          BETTER_AUTH_URL: origin,
          ADDRESS_HEADER: "x-test-client",
          PUBLIC_TURNSTILE_SITE_KEY: "test-local-public",
          TURNSTILE_SECRET_KEY: "test-local-secret",
        },
      }
    );
    try {
      const healthy = async () => (await fetch(origin + "/healthz").catch(() => null))?.ok;
      await expect.poll(healthy, { timeout: 10_000 }).toBe(true);
      await use(origin);
    } finally {
      if (server.kill()) await once(server, "exit");
    }
  },
});

test("registration and invitations require a verified Turnstile response before sending email", async ({
  request,
  baseURL,
}) => {
  const form = {
    email: randomUUID() + "@example.test",
    name: "Test ochrany",
    password: randomUUID(),
  };
  for (const [path, token, status] of [
    ["/registrace", null, 400],
    ["/registrace", "rejected", 400],
    ["/registrace", "expired", 400],
    ["/registrace/" + randomUUID(), "rejected", 400],
    ["/registrace", "other-host", 400],
    ["/registrace", "other-action", 400],
    ["/registrace", "unavailable", 503],
  ] as const) {
    const response = await request.post(path + "?/signUp", {
      headers: { origin: baseURL!, accept: "text/html" },
      form: token ? { ...form, "cf-turnstile-response": token } : form,
      maxRedirects: 0,
    });
    expect(response.status(), token ?? "missing token").toBe(status);
  }
  const duplicate = new URLSearchParams(form);
  duplicate.append("cf-turnstile-response", "accepted");
  duplicate.append("cf-turnstile-response", "another");
  const response = await request.post("/registrace?/signUp", {
    headers: {
      origin: baseURL!,
      accept: "text/html",
      "content-type": "application/x-www-form-urlencoded",
    },
    data: duplicate.toString(),
    maxRedirects: 0,
  });
  expect(response.status()).toBe(400);
  expect(await messagesFor(request, form.email)).toEqual([]);
});

const script = "https://challenges.cloudflare.com/turnstile/v0/api.js";

async function mockTurnstile(page: Page) {
  let loads = 0;
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.hostname === host) return route.continue();
    if (url.origin + url.pathname !== script) return route.abort();
    loads++;
    return route.fulfill({
      contentType: "application/javascript",
      body: `let widget, lastOptions, count = 0;
      window.turnstile = {
        render(element, options) {
          if (options.action !== "register" || options.sitekey !== "test-local-public") throw Error();
          if (widget) throw Error("Duplicate Turnstile widget");
          const previous = lastOptions;
          lastOptions = options;
          widget = document.createElement("span");
          widget.dataset.testid = "widget";
          widget.dataset.size = options.size;
          widget.id = "widget-" + ++count;
          widget.addEventListener("accept", () => options.callback("accepted"));
          widget.addEventListener("reject", () => options.callback("expired"));
          widget.addEventListener("late", () => previous.callback("stale"));
          widget.addEventListener("expire", () => options["expired-callback"]());
          widget.addEventListener("fail", () => options["error-callback"]());
          widget.addEventListener("prompt", () => options["before-interactive-callback"]());
          widget.addEventListener("solved", () => options["after-interactive-callback"]());
          element.append(widget);
          return widget.id;
        },
        remove(id) {
          if (widget.id !== id) throw Error("Unexpected widget");
          widget.remove();
          widget = null;
        }
      };`,
    });
  });
  return {
    widget: page.getByTestId("widget"),
    token: page.locator('input[name="cf-turnstile-response"]'),
    submit: page.locator('button[type="submit"]'),
    retry: page.getByRole("button", { name: "Zkusit znovu" }),
    loads: () => loads,
  };
}

test("stalled scripts, missing API and silent challenges all allow another attempt", async ({
  page,
}) => {
  await page.clock.install();
  const { widget, submit, retry } = await mockTurnstile(page);
  const loader = script + "*";
  const release = Promise.withResolvers<void>();
  const stalled = page.waitForRequest(loader);
  await page.route(
    loader,
    async (route) => {
      await release.promise;
      await route.abort();
    },
    { times: 1 }
  );
  try {
    await page.goto("/registrace", { waitUntil: "domcontentloaded" });
    await stalled;
    await expect(submit).toBeDisabled();
    await page.clock.fastForward(12_100);
    await expect(retry).toBeVisible();
  } finally {
    release.resolve();
  }
  await page.route(
    loader,
    (route) =>
      route.fulfill({
        contentType: "application/javascript",
        body: "window.turnstile = {};",
      }),
    { times: 1 }
  );
  await Promise.all([page.waitForResponse(loader), retry.click()]);
  await expect(submit).toBeDisabled();
  await retry.click();
  await expect(widget).toHaveCount(1);
  await page.clock.fastForward(15_100);
  await expect(submit).toBeDisabled();
  await retry.click();
  await widget.dispatchEvent("prompt");
  await page.clock.fastForward(30_000);
  await expect(retry).toHaveCount(0);
  await expect(submit).toBeDisabled();
  await widget.dispatchEvent("solved");
  await widget.dispatchEvent("accept");
  await expect(submit).toBeEnabled();
});

test("expiry and mobile resizing invalidate tokens and ignore the old widget", async ({ page }) => {
  const { widget, token, submit, retry } = await mockTurnstile(page);
  await page.goto("/registrace");
  await expect(widget).toHaveAttribute("data-size", "flexible");
  await widget.dispatchEvent("accept");
  await expect(submit).toBeEnabled();
  await widget.dispatchEvent("expire");
  await expect(token).toHaveValue("");
  await expect(submit).toBeDisabled();
  await widget.dispatchEvent("accept");
  await expect(submit).toBeEnabled();
  await page.setViewportSize({ width: 320, height: 680 });
  await expect(widget).toHaveAttribute("data-size", "compact");
  await widget.dispatchEvent("late");
  await expect(token).toHaveValue("");
  await expect(submit).toBeDisabled();
  await widget.dispatchEvent("fail");
  await retry.click();
  await widget.dispatchEvent("accept");
  await expect(token).toHaveValue("accepted");
  await expect(submit).toBeEnabled();
});

test("registration retries the widget and keeps the form after an expired token", async ({
  page,
}) => {
  const { widget, token, submit, retry, loads } = await mockTurnstile(page);
  await page.route(script + "*", (route) => route.abort("connectionfailed"), { times: 1 });
  await page.goto("/registrace");
  await retry.click();
  await expect(widget).toHaveCount(1);
  await page.getByRole("link", { name: "Přihlásit se", exact: true }).click();
  await expect(widget).toHaveCount(0);
  await page.getByRole("link", { name: "Vytvořit účet", exact: true }).click();
  await widget.dispatchEvent("reject");
  await expect(token).toHaveValue("expired");

  const email = randomUUID() + "@example.test";
  const password = randomUUID();
  const fields = [
    [page.getByLabel("Jméno a příjmení"), "Test ochrany"],
    [page.getByLabel("E-mail"), email],
    [page.getByLabel("Heslo"), password],
  ] as const;
  for (const [field, value] of fields) await field.fill(value);
  const release = Promise.withResolvers<void>();
  await page.route(
    /\/registrace\?\/signUp/,
    async (route) => {
      await release.promise;
      await route.continue();
    },
    { times: 1 }
  );
  try {
    await submit.click();
    await expect(submit).toBeDisabled();
    for (const [field] of fields) await expect(field).toHaveJSProperty("readOnly", true);
  } finally {
    release.resolve();
  }
  await expect(page.getByRole("alert")).toContainText("Ověření se nezdařilo");
  await expect(token).toHaveValue("");
  await expect(widget).toHaveCount(1);
  expect(loads()).toBe(1);
  expect(await messagesFor(page.request, email)).toEqual([]);
  for (const [field, value] of fields) await expect(field).toHaveValue(value);
  await widget.dispatchEvent("accept");
  await submit.click();
  await verifyEmail(page, email);
  await expect(page).toHaveURL(/\/novy-profil$/);
});
