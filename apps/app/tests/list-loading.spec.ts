import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { register } from "./auth.ts";
import { currentProfile } from "./profile.ts";
import { expectTools, installToolManager, invoke } from "./webmcp.ts";

test.use({ serviceWorkers: "block", extraHTTPHeaders: { "x-test-client": "127.0.0.44" } });

test("tab counters and controls stay in place during slow list requests", async ({ page }) => {
  await installToolManager(page);
  await page.goto("/registrace");
  await register(page, "Test seznamů", `lists-${randomUUID()}@example.test`);
  await page.getByRole("button", { name: "Pokračovat" }).click();
  await page.getByRole("link", { name: "Nastavit později" }).click();
  await expect(page.getByRole("heading", { name: "Přehled", exact: true })).toBeVisible();
  await expectTools(page, true);
  const { path } = await currentProfile(page);
  await invoke(page, "create_customer", { name: "Testovací kontakt" });
  for (const [section, query, filter, ready] of [
    ["faktury", "getInvoices", "Koncepty", /Vše\s*0/],
    ["kontakty", "findCustomers", "Archiv", /Aktivní\s*1/],
    ["cenik", "findCatalogItems", "Archiv", /Aktivní\s*0/],
  ] as const) {
    const list = path + "/" + section;
    const scripts = Promise.withResolvers<void>();
    await page.route(
      /\/_app\/immutable\/entry\/app\..+\.js$/,
      async (route) => {
        await scripts.promise;
        await route.continue();
      },
      { times: 1 }
    );
    const search = page.getByRole("searchbox");
    try {
      await page.goto(list + "?search=Javor", { waitUntil: "commit" });
      await expect(search).toHaveValue("Javor");
      await search.clear();
    } finally {
      scripts.resolve();
    }
    await expect(page.getByRole("button", { name: "Účet a odhlášení" })).toBeVisible();
    await expect(page).toHaveURL(list);
    const invoices = section === "faktury";
    const tabs = invoices
      ? page.getByRole("button", { name: "Stav faktur" })
      : page.getByRole("tablist");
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
  }
});
