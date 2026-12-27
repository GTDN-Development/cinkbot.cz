import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { prepareInvoiceProfile } from "./invoice-profile.ts";
import { expectTools, invoke } from "./webmcp.ts";

test.use({ serviceWorkers: "block", extraHTTPHeaders: { "x-test-client": "127.0.0.147" } });

test("starts each list once while navigating, even if the profile response is slow", async ({
  page,
}) => {
  const { path, customer, id, invoice } = await prepareInvoiceProfile(page);
  await invoke(page, "issue_invoice", { id, invoice, version: 0, requestId: randomUUID() });
  await page.goto(path + "/faktury");
  await expectTools(page, true);
  const calls: string[] = [];
  page.on("request", (request) => {
    const name = request.url().match(/\/remote\/[^/]+\/(\w+)(?:\?|$)/)?.[1];
    if (name) calls.push(name);
  });
  for (const [section, queries] of [
    ["kontakty", ["findCustomers"]],
    ["kontakty/" + customer.id, ["getInvoices", "getInvoiceTags"]],
    ["faktury", ["getInvoices", "getInvoiceTags"]],
  ] as const) {
    calls.length = 0;
    const target = path + "/" + section;
    const release = Promise.withResolvers<void>();
    await page.route(
      (url) => url.pathname === target + "/__data.json",
      async (route) => {
        await release.promise;
        await route.continue();
      },
      { times: 1 }
    );
    try {
      // No hover or pointer delay to mask a second round trip.
      const area = section.includes("/") ? "main tbody" : "header nav";
      await page
        .locator(area + ' a[href="' + target + '"]:visible')
        .first()
        .evaluate((el: HTMLElement) => el.click());
      for (const query of queries) await expect.poll(() => calls.includes(query)).toBe(true);
      await expect(page).not.toHaveURL(target);
    } finally {
      release.resolve();
    }
    await expect(page).toHaveURL(target);
    await expect(page.locator('main [aria-busy="false"] tbody tr a').first()).toBeVisible();
    for (const query of queries) expect(calls.filter((name) => name === query)).toHaveLength(1);
  }
});

test("returning to invoices keeps the last rows visible until the fresh page arrives", async ({
  page,
}) => {
  const { path, invoice } = await prepareInvoiceProfile(page);
  const issue = () =>
    invoke(page, "issue_invoice", {
      id: randomUUID(),
      invoice,
      version: 0,
      requestId: randomUUID(),
    });
  await issue();
  await page.goto(path + "/kontakty");
  await expectTools(page, true);
  const open = async (section: string) => {
    const target = path + "/" + section;
    await page
      .locator('header nav a[href="' + target + '"]:visible')
      .first()
      .click();
    await expect(page).toHaveURL(target);
  };
  const rows = page.locator("main tbody tr");
  await open("faktury");
  await expect(rows).toHaveCount(1);
  await open("kontakty");
  await issue();
  await page.requestGC();

  const release = Promise.withResolvers<void>();
  const query = /\/remote\/[^/]+\/getInvoices\?/;
  await page.route(query, async (route) => {
    await release.promise;
    await route.continue();
  });
  const pending = page.waitForRequest(query);
  try {
    await open("faktury");
    await pending;
    await expect(rows).toHaveCount(1);
  } finally {
    release.resolve();
  }
  await expect(rows).toHaveCount(2);
});
