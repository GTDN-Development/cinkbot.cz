import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { register } from "./auth.ts";
import { prepareInvoiceProfile } from "./invoice-profile.ts";
import { currentProfile } from "./profile.ts";
import { expectTools, installToolManager, invoke } from "./webmcp.ts";

test.use({ serviceWorkers: "block", extraHTTPHeaders: { "x-test-client": "127.0.0.44" } });

// WebKit can defer document.fonts.ready until the intentionally paused
// script finishes. Wait for the text face used for layout directly.
async function waitForText(page: Page) {
  await page.evaluate(async () => {
    await document.fonts.load("14px " + getComputedStyle(document.body).fontFamily, "Číslo");
  });
}

async function pauseAppScripts(page: Page) {
  const scripts = Promise.withResolvers<void>();
  await page.route(
    /\/_app\/immutable\/entry\/app\..+\.js$/,
    async (route) => {
      await scripts.promise;
      await route.continue();
    },
    { times: 1 }
  );
  return scripts.resolve;
}

test("setup keeps early input and enables the next step once it can handle clicks", async ({
  page,
  browser,
  baseURL,
}) => {
  await page.setExtraHTTPHeaders({ "x-test-client": "127.0.7.133" });
  await page.goto("/registrace");
  await register(page, "Pomalé připojení", `setup-${randomUUID()}@example.test`);
  await page.getByRole("button", { name: "Pokračovat" }).click();
  await expect(page).toHaveURL(/\/zacit$/);
  const tab = await browser.newPage({
    baseURL,
    storageState: await page.context().storageState(),
    serviceWorkers: "block",
  });
  const resume = await pauseAppScripts(tab);
  try {
    await tab.goto(page.url(), { waitUntil: "commit" });
    const next = tab.getByRole("button", { name: "Pokračovat" });
    await expect(next).toBeDisabled();
    await tab.getByLabel("IČO", { exact: true }).fill("12345678");
    await tab.getByLabel("Ulice a číslo").fill("Příkladná 7");
    await tab.getByLabel("PSČ").fill("301 00");
    await tab.getByLabel("Obec").fill("Plzeň");
    resume();
    await next.click();
    await expect(tab.getByLabel("Číslo účtu a kód banky")).toBeVisible();
    await expect(tab.getByText("Příkladná 7, 301 00 Plzeň")).toBeVisible();
  } finally {
    resume();
    await tab.close();
  }
});

test("a profile color selected before hydration is still selected and can be saved", async ({
  page: setup,
  browser,
  baseURL,
}) => {
  await setup.setExtraHTTPHeaders({ "x-test-client": "127.0.0.213" });
  const { path } = await prepareInvoiceProfile(setup);
  const page = await browser.newPage({
    baseURL,
    storageState: await setup.context().storageState(),
    serviceWorkers: "block",
  });
  try {
    const resume = await pauseAppScripts(page);
    const choice = page.getByRole("radio", { name: "Jablko", exact: true });
    try {
      await page.goto(path + "/nastaveni/fakturacni-udaje", { waitUntil: "commit" });
      await expect(
        page.locator("header summary[aria-label*='Přepnout fakturační profil']")
      ).toBeVisible();
      await choice.check();
      await expect(choice).toBeChecked();
    } finally {
      resume();
    }
    await expect(
      page.locator("header button[aria-label*='Přepnout fakturační profil']")
    ).toBeVisible();
    await expect(choice).toBeChecked();
    await expect(page.getByRole("status")).toContainText("Neuložené změny");
    await page.getByRole("button", { name: "Uložit fakturační profil" }).click();
    await expect(page.getByRole("status")).toContainText("Uloženo v");
    await page.reload();
    await expect(choice).toBeChecked();
  } finally {
    await page.close();
  }
});

test("a cold invoice page keeps links usable but only enables actions after hydration", async ({
  page: setup,
  browser,
  baseURL,
}) => {
  await setup.setExtraHTTPHeaders({ "x-test-client": "127.0.0.223" });
  const { path, id, invoice } = await prepareInvoiceProfile(setup);
  await invoke(setup, "issue_invoice", { id, version: 0, invoice, requestId: randomUUID() });
  const page = await browser.newPage({
    baseURL,
    storageState: await setup.context().storageState(),
    serviceWorkers: "block",
  });
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const actions = ["Stornovat", "Odeslat e-mailem", "Zapsat úhradu", "Přidat štítek"];
  try {
    const resume = await pauseAppScripts(page);
    try {
      await page.goto(path + "/faktury/" + id, { waitUntil: "commit" });
      await expect(page.getByRole("link", { name: "Upravit", exact: true })).toHaveAttribute(
        "href",
        path + "/faktury/" + id + "/upravit"
      );
      for (const action of actions) await expect(button(action)).toBeDisabled();
    } finally {
      resume();
    }
    for (const action of actions) await expect(button(action)).toBeEnabled();
    await button("Stornovat").click();
    await expect(page.getByRole("dialog", { name: "Stornovat fakturu" })).toBeVisible();
  } finally {
    await page.close();
  }
});

test("an invitation opened before hydration keeps its email and intended role", async ({
  page,
  browser,
  baseURL,
}) => {
  await page.setExtraHTTPHeaders({ "x-test-client": "127.0.0.226" });
  const { path } = await prepareInvoiceProfile(page);
  const tab = await browser.newPage({
    baseURL,
    storageState: await page.context().storageState(),
    serviceWorkers: "block",
  });
  const resume = await pauseAppScripts(tab);
  try {
    await tab.goto(path + "/nastaveni/tym", { waitUntil: "commit" });
    const search = tab.getByRole("button", { name: "Hledat v aplikaci" });
    await expect(search).toBeDisabled();
    await tab.getByText("Pozvat uživatele", { exact: true }).click();
    const email = tab.getByLabel("E-mail", { exact: true });
    const role = tab.getByRole("combobox", { name: "Role v profilu" });
    await email.fill("accountant@example.test");
    await role.selectOption("accountant");
    resume();
    await expect(search).toBeEnabled();
    await expect(email).toBeVisible();
    await expect(email).toHaveValue("accountant@example.test");
    await expect(role).toHaveValue("accountant");
  } finally {
    resume();
    await tab.close();
  }
});

test("reuses server lists on hydration, coalesces tab wake-ups and refreshes on back", async ({
  page,
}) => {
  const { path, customer } = await prepareInvoiceProfile(page);
  const calls: string[] = [];
  page.on("request", (request) => {
    const query = request.url().match(/\/remote\/[^/]+\/(\w+)(?:\?|$)/)?.[1];
    if (query) calls.push(query);
  });
  const count = (name: string) => calls.filter((query) => query === name).length;
  for (const [section, query] of [
    ["faktury", "getInvoices"],
    ["cenik", "findCatalogItems"],
    ["kontakty", "findCustomers"],
  ] as const) {
    calls.length = 0;
    const badge = page.waitForResponse(/\/remote\/[^/]+\/getUnreadCount\?/);
    const response = await page.goto(path + "/" + section);
    const timing = await response?.headerValue("server-timing");
    expect(timing?.match(/session;dur=/g)).toHaveLength(1);
    expect(timing).toContain("profiles;dur=");
    await (await badge).finished();
    await expectTools(page, true);
    expect(count("getUnreadCount")).toBe(1);
    expect(count(query)).toBe(0);
    if (section === "faktury") expect(count("getInvoiceTags")).toBe(0);
    const refreshed = page.waitForResponse(new RegExp("/remote/[^/]+/" + query + "(\\?|$)"));
    await page.evaluate(() => {
      document.dispatchEvent(new Event("visibilitychange"));
      window.dispatchEvent(new Event("focus"));
      window.dispatchEvent(new Event("online"));
    });
    await refreshed;
    await expect.poll(() => count("getUnreadCount")).toBe(2);
    expect(count(query)).toBe(1);
  }

  await page.getByRole("link", { name: customer.name, exact: true }).click();
  await expect(page).toHaveURL(path + "/kontakty/" + customer.id);
  await invoke(page, "create_customer", { name: "Nový kontakt při prohlížení detailu" });
  await page.goBack();
  await expect(
    page.getByRole("link", { name: "Nový kontakt při prohlížení detailu" })
  ).toBeVisible();
});

test("contact and invoice rows arrive with HTML even when the JS bundle is slow", async ({
  page: setup,
  browser,
  baseURL,
}) => {
  const { path, customer, id, invoice } = await prepareInvoiceProfile(setup);
  await invoke(setup, "issue_invoice", { id, invoice, version: 0, requestId: randomUUID() });
  const storageState = await setup.context().storageState();
  for (const section of ["kontakty", "faktury", "kontakty/" + customer.id]) {
    // A warm WebKit page can reuse the app entry without waiting for the paused request.
    const page = await browser.newPage({ baseURL, storageState, serviceWorkers: "block" });
    await installToolManager(page);
    const resume = await pauseAppScripts(page);
    try {
      const response = await page.goto(path + "/" + section, { waitUntil: "commit" });
      const timing = await response?.headerValue("server-timing");
      expect(timing?.match(/session;dur=/g)).toHaveLength(1);
      expect(timing).toContain(
        section === "kontakty" ? "list_customers;dur=" : "list_invoices;dur="
      );
      await expect(page.locator("main tbody tr a").first()).toBeVisible();
      if (section === "faktury") {
        await expect(
          page.getByRole("combobox", { name: "Období fakturace a úhrad" })
        ).toBeDisabled();
        await expect(page.getByRole("button", { name: "Skrýt souhrn" })).toBeDisabled();
        await expect(page.getByLabel("Souhrn vystavených dokladů po filtrování")).toContainText(
          "150,02"
        );
      }
      resume();
      await expectTools(page, true);
      await expect(page.locator("main tbody tr")).toHaveCount(1);
    } finally {
      resume();
      await page.close();
    }
  }
});

test("phones receive cards in the HTML and keep the first row in place on hydration", async ({
  page,
  browser,
  baseURL,
}) => {
  await page.setExtraHTTPHeaders({ "x-test-client": "127.0.0.241" });
  const { path, id, invoice } = await prepareInvoiceProfile(page);
  await invoke(page, "issue_invoice", { id, invoice, version: 0, requestId: randomUUID() });
  const storageState = await page.context().storageState();
  for (const [section, name] of [
    ["kontakty", "Kontakty"],
    ["faktury", "Faktury"],
  ]) {
    const tab = await browser.newPage({
      baseURL,
      storageState,
      viewport: { width: 390, height: 844 },
      userAgent:
        "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1",
    });
    const resume = await pauseAppScripts(tab);
    const card = tab.getByRole("list", { name, exact: true }).getByRole("listitem").first();
    const actions = card.getByRole("button", { name: /^Akce pro / });
    const table = tab.getByRole("table", { name, exact: true });
    const profile = tab.locator('header [aria-label$="Přepnout fakturační profil"]');
    try {
      await tab.goto(path + "/" + section, { waitUntil: "commit" });
      await expect(card).toBeVisible();
      await expect(actions).toBeDisabled();
      await expect(table).toHaveCount(0);
      await waitForText(tab);
      await expect(profile.and(tab.locator("summary"))).toBeVisible();
      const bounds = await card.boundingBox();
      resume();
      await expect(profile.and(tab.locator("button"))).toBeVisible();
      await expect(actions).toBeEnabled();
      expect(await card.boundingBox(), section).toEqual(bounds);
      await tab.setViewportSize({ width: 1280, height: 844 });
      await expect(table).toBeVisible();
      await expect(card).toHaveCount(0);
    } finally {
      resume();
      await tab.close();
    }
  }
});

test("a delayed directory editor can be dismissed before its code arrives", async ({ page }) => {
  await page.setExtraHTTPHeaders({ "x-test-client": "127.0.0.231" });
  const { path } = await prepareInvoiceProfile(page);
  await page.goto(path + "/kontakty");
  await expectTools(page, true);
  const release = Promise.withResolvers<void>();
  const chunks = /\/_app\/immutable\/chunks\/.*\.js$/;
  await page.route(chunks, async (route) => {
    await release.promise;
    await route.continue();
  });
  const create = page.getByRole("button", { name: "Nový kontakt", exact: true });
  const pending = page.getByText("Načítám formulář…", { exact: true });
  try {
    await create.click();
    await expect(pending).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(pending).toBeHidden();
    await expect(create).toBeFocused();
    await create.click();
    await expect(pending).toBeVisible();
    await page.getByRole("searchbox", { name: "Hledat kontakt" }).click();
    await expect(pending).toBeHidden();
    await create.click();
    await expect(pending).toBeVisible();
    await page.keyboard.press("Control+k");
    await expect(page.getByRole("dialog").getByRole("searchbox")).toBeFocused();
    await expect(pending).toBeHidden();
    await page.keyboard.press("Escape");
  } finally {
    release.resolve();
  }
  await page.unrouteAll({ behavior: "wait" });
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await create.click();
  await expect(page.getByRole("dialog")).toBeVisible();
});

test("invoice defaults selected during a slow page load survive hydration and save", async ({
  page,
  browser,
  baseURL,
}) => {
  await page.setExtraHTTPHeaders({ "x-test-client": "127.0.0.237" });
  const { path } = await prepareInvoiceProfile(page);
  // Start with a saved custom series so the separator is visible before hydration.
  await page.goto(path + "/nastaveni/faktury");
  await page.locator("#custom").click();
  await page.getByLabel("Předpona vlastní řady").fill("FA-");
  await page.getByLabel("Za rokem").selectOption("/");
  await page.getByRole("button", { name: "Uložit změny" }).click();
  await expect(page.getByRole("status")).toContainText("Uloženo v");
  const tab = await browser.newPage({
    baseURL,
    storageState: await page.context().storageState(),
    viewport: { width: 375, height: 812 },
    serviceWorkers: "block",
  });
  const resume = await pauseAppScripts(tab);
  try {
    await tab.goto(path + "/nastaveni/faktury", { waitUntil: "commit" });
    const method = tab.getByLabel("Způsob úhrady");
    const digits = tab.getByLabel("Počet číslic pořadí");
    const separator = tab.getByLabel("Za rokem");
    const unit = tab.getByLabel("Výchozí jednotka");
    const ready = tab.getByRole("switch");
    await expect(ready).toBeDisabled();
    await expect(separator).toHaveValue("/");
    await separator.selectOption("");
    await method.selectOption("cash");
    await digits.selectOption("5");
    await unit.fill("hod");
    resume();
    await expect(ready).toBeEnabled();
    await expect(separator).toHaveValue("");
    await expect(method).toHaveValue("cash");
    await expect(digits).toHaveValue("5");
    await expect(unit).toHaveValue("hod");
    await tab.getByRole("button", { name: "Uložit změny" }).click();
    await expect(tab.getByRole("status")).toContainText("Uloženo v");
    await tab.reload();
    await expect(ready).toBeEnabled();
    await expect(separator).toHaveValue("");
    await expect(method).toHaveValue("cash");
    await expect(digits).toHaveValue("5");
    await expect(unit).toHaveValue("hod");
  } finally {
    resume();
    await tab.close();
  }
});

test("the workspace header keeps its controls in place while scripts load", async ({
  page,
  browser,
  baseURL,
}) => {
  await page.setExtraHTTPHeaders({ "x-test-client": "127.0.0.144" });
  const { path } = await prepareInvoiceProfile(page);
  // A fresh cache makes WebKit request the entry script even after signing in.
  const storageState = await page.context().storageState();
  for (const width of [390, 320, 768, 1280]) {
    const tab = await browser.newPage({ baseURL, storageState, viewport: { width, height: 844 } });
    const header = tab.locator("[data-app-shell] > header");
    const profile = header.locator('[aria-label$="Přepnout fakturační profil"]');
    const bell = header.getByRole("link", { name: /^Upozornění/ });
    const logout = header.getByRole("button", { name: "Odhlásit se", exact: true });
    const search = header.getByRole("button", { name: "Hledat v aplikaci" });
    const bounds = async () => ({
      profile: await profile.boundingBox(),
      bell: await bell.boundingBox(),
      search: await search.boundingBox(),
    });
    const resume = await pauseAppScripts(tab);
    try {
      await tab.goto(path + "/nastaveni/fakturacni-udaje", { waitUntil: "commit" });
      await expect(bell).toBeVisible();
      await expect(search).toBeVisible();
      await expect(logout).toBeHidden();
      await waitForText(tab);
      const before = await bounds();
      await expect(profile.and(header.locator("summary"))).toBeVisible();
      resume();
      await expect(profile.and(header.locator("button"))).toBeVisible();
      await expect(logout).toBeHidden();
      expect(await bounds(), "header at " + width + "px").toEqual(before);
    } finally {
      resume();
      await tab.close();
    }
  }
});

test("tab counters and controls stay in place during slow list requests", async ({
  page: setup,
  browser,
  baseURL,
}) => {
  test.setTimeout(60_000);
  await installToolManager(setup);
  await setup.goto("/registrace");
  await register(setup, "Test seznamů", `lists-${randomUUID()}@example.test`);
  await setup.getByRole("button", { name: "Pokračovat" }).click();
  await setup.getByRole("link", { name: "Nastavit později" }).click();
  await expect(setup.getByRole("heading", { name: "Přehled", exact: true })).toBeVisible();
  await expectTools(setup, true);
  const { path } = await currentProfile(setup);
  await invoke(setup, "create_customer", { name: "Testovací kontakt" });
  const storageState = await setup.context().storageState();
  // Each section needs a cold cache. Otherwise WebKit can hydrate from
  // its cached entry script while the test is still clearing the SSR input.
  for (const [section, query, filter, ready] of [
    ["faktury", "getInvoices", "Koncepty", /Vše\s*0/],
    ["kontakty", "findCustomers", "Archiv", /Aktivní\s*1/],
    ["cenik", "findCatalogItems", "Archiv", /Aktivní\s*0/],
  ] as const) {
    const page = await browser.newPage({ baseURL, storageState, serviceWorkers: "block" });
    try {
      const list = path + "/" + section;
      const invoices = section === "faktury";
      const status = page.getByRole("button", { name: "Stav faktur" });
      const resume = await pauseAppScripts(page);
      const search = page.getByRole("searchbox");
      try {
        await page.goto(list + "?search=Javor", { waitUntil: "commit" });
        await expect(search).toHaveValue("Javor");
        if (invoices) await expect(status).toBeDisabled();
        await search.clear();
        await expect(search).toHaveValue("");
        await expect(search).toHaveJSProperty("defaultValue", "Javor");
        await expect(page.getByRole("button", { name: "Účet a odhlášení" })).toHaveCount(0);
      } finally {
        resume();
      }
      await expect(page.getByRole("button", { name: "Účet a odhlášení" })).toBeVisible();
      await expect(page).toHaveURL(list);
      if (invoices) await expect(status).toBeEnabled();
      const tabs = invoices ? status : page.getByRole("tablist");
      const panel = invoices
        ? page.getByRole("region", { name: "Výsledky faktur" })
        : page.getByRole("tabpanel");
      async function expectCounts() {
        if (invoices) await expect(tabs).toHaveText(/^(Vše|Koncepty) \(0\)$/);
        else await expect(tabs.getByRole("tab", { name: ready })).toBeVisible();
      }
      await expectCounts();
      await expect(panel).toHaveAttribute("aria-busy", "false");
      const bounds = () =>
        (invoices ? tabs : tabs.getByRole("tab")).evaluateAll((nodes) =>
          nodes.map((node) => {
            const { x, width } = node.getBoundingClientRect();
            return [x, width];
          })
        );
      const counts = await tabs.allTextContents();
      const before = await bounds();
      const held = Promise.withResolvers<void>();
      const pending = Promise.withResolvers<void>();
      await page.route(
        new RegExp("/remote/[^/]+/" + query + "(\\?|$)"),
        async (route) => {
          pending.resolve();
          await held.promise;
          await route.continue();
        },
        { times: 1 }
      );
      try {
        if (invoices) {
          await tabs.click();
          await page.getByRole("menuitemradio", { name: filter }).click();
        } else await tabs.getByRole("tab", { name: filter }).click();
        await pending.promise;
        await expect(panel).toHaveAttribute("aria-busy", "true");
        expect(await bounds()).toEqual(before);
        if (invoices) await expect(tabs).toHaveText("Koncepty (0)");
        else expect(await tabs.allTextContents()).toEqual(counts);
        if (section === "kontakty") {
          await expect(page.getByRole("button", { name: "Export kontaktů" })).toBeDisabled();
          await expect(
            page.getByRole("link", { name: "Testovací kontakt", exact: true })
          ).toHaveCount(0);
        }
      } finally {
        held.resolve();
      }
      await expect(panel).toHaveAttribute("aria-busy", "false");
      expect(await bounds()).toEqual(before);
      await page.setViewportSize({ width: 320, height: 680 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        320
      );
      await page.setViewportSize({ width: 1280, height: 800 });
      if (section !== "cenik") {
        const searching = Promise.withResolvers<void>();
        const release = Promise.withResolvers<void>();
        await page.route(
          new RegExp("/remote/[^/]+/" + query + "(\\?|$)"),
          async (route) => {
            searching.resolve();
            await release.promise;
            await route.abort();
          },
          { times: 1 }
        );
        try {
          await page.getByRole("searchbox").fill("Javor");
          await searching.promise;
          // Only invoice counts are filtered by the current search.
          if (section === "faktury") await expect(tabs).toContainText("…");
          else expect(await tabs.allTextContents()).toEqual(counts);
          expect(await bounds()).toEqual(before);
        } finally {
          release.resolve();
        }
        const retry = page.getByRole("button", { name: "Obnovit seznam" });
        await expect(retry).toBeVisible();
        await retry.click();
        await expectCounts();
        await expect(retry).toHaveCount(0);
        await expect(page.getByText("Nic jsme nenašli", { exact: true })).toBeVisible();
      }
    } finally {
      await page.close();
    }
  }
});
