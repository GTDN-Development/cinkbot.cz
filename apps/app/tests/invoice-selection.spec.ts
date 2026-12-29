import { randomUUID } from "node:crypto";
import { text } from "node:stream/consumers";
import { expect, test } from "@playwright/test";
import { invoiceRecord } from "@cinkbot/core/invoice";
import { prepareInvoiceProfile } from "./invoice-profile.ts";
import { invoke } from "./webmcp.ts";

// Keep concurrent engines independent under the real registration limits.
test.use({
  serviceWorkers: "block",
  extraHTTPHeaders: async ({ browserName }, use) => {
    const clients = { chromium: "127.0.0.192", firefox: "127.0.0.238", webkit: "127.0.0.239" };
    await use({ "x-test-client": clients[browserName] });
  },
});

test("the floating toolbar keeps the table in place and handles Escape one layer at a time", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1200, height: 640 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  const { invoice } = await prepareInvoiceProfile(page);
  for (let i = 0; i < 6; i++) {
    await invoke(page, "issue_invoice", {
      invoice,
      id: randomUUID(),
      requestId: randomUUID(),
      version: 0,
    });
  }
  const table = page.getByRole("table", { name: "Faktury" });
  const all = table.getByRole("checkbox", { name: "Vybrat všechny faktury na stránce" });
  const toolbar = page.getByRole("toolbar", { name: "Hromadné akce" });
  const bulk = toolbar.getByRole("button", { name: "Hromadné akce" });
  const close = toolbar.getByRole("button", { name: "Zrušit výběr" });
  await expect(table.locator("tbody tr")).toHaveCount(6);
  await page.evaluate(() => document.fonts.ready);
  await all.scrollIntoViewIfNeeded();
  const tableTop = () => table.evaluate((el) => el.getBoundingClientRect().top + scrollY);
  const top = await tableTop();
  const checkboxPosition = await all.boundingBox();
  await all.focus();
  await page.keyboard.press("Space");
  await expect(all).toBeFocused();
  await expect(toolbar).toBeVisible();
  expect(await all.boundingBox()).toEqual(checkboxPosition);
  await expect(
    page.getByRole("group", { name: "Vybrané faktury" }).getByRole("status")
  ).toContainText("Celkem 900,12 Kč");
  await page.getByLabel("Hledat fakturu").press("Escape");
  await expect(toolbar).toBeVisible();
  await all.press("Escape");
  await expect(toolbar).toBeHidden();
  await all.click();
  await expect(toolbar).toBeVisible();
  expect(await tableTop()).toBe(top);
  await all.click();
  await expect(toolbar).toBeHidden();
  expect(await tableTop()).toBe(top);

  await all.click();
  await page.route(
    (url) => url.pathname.endsWith("/pdf"),
    (route) => route.fulfill({ status: 409 })
  );
  await table
    .getByRole("button", { name: /^Akce pro / })
    .first()
    .click();
  await page.getByRole("menuitem", { name: "Stáhnout PDF" }).click();
  const notice = page.getByRole("button", { name: "Zavřít oznámení" });
  await expect(notice).toBeVisible();
  const bounds = (await notice.boundingBox())!;
  expect(bounds.y + bounds.height).toBeLessThan((await toolbar.boundingBox())!.y);
  await notice.click();
  await expect(bulk).toBeInViewport({ ratio: 1 });
  const initialY = (await bulk.boundingBox())!.y;
  expect(initialY).toBeGreaterThan(480);
  const scroll = await page.evaluate(() => window.scrollY);
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(scroll);
  expect((await bulk.boundingBox())!.y).toBe(initialY);
  const bottom = await page.evaluate(() => window.scrollY);
  await close.click();
  await expect(toolbar).toBeHidden();
  expect(await page.evaluate(() => window.scrollY)).toBe(bottom);
  const last = table.getByRole("checkbox").last();
  await last.click();
  await page.keyboard.press("Escape");
  await expect(last).toBeFocused();
  await expect(last).not.toBeChecked();
  await all.click();
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await bulk.focus();
  await page.keyboard.press("ArrowDown");
  await expect(page.getByRole("menu")).toBeVisible();
  await expect(page.getByRole("menu")).toBeInViewport({ ratio: 1 });
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toBeHidden();
  await expect(all).toBeChecked();
  await expect(bulk).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(close).toBeFocused();
  await page.keyboard.press("Home");
  await expect(bulk).toBeFocused();
  await page.keyboard.press("End");
  await expect(close).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(all).toBeFocused();
  await expect(all).toBeInViewport({ ratio: 1 });
  await expect(toolbar).toBeHidden();
  await expect(all).not.toBeChecked();
  // Firefox rounds document coordinates slightly differently after scrolling.
  expect(await tableTop()).toBeCloseTo(top, 2);
});

test("bulk actions name their subset and protect issued invoices on mixed pages", async ({
  page,
}) => {
  test.setTimeout(60_000);
  const { invoice } = await prepareInvoiceProfile(page);
  const create = async (draft = false) =>
    invoiceRecord.parse(
      await invoke(page, draft ? "save_invoice_draft" : "issue_invoice", {
        invoice,
        id: randomUUID(),
        requestId: randomUUID(),
        version: 0,
      })
    );
  const issued = await create();
  const excluded = await create();
  await create(true);
  await create(true);
  const rows = page.getByRole("table", { name: "Faktury" }).locator("tbody tr");
  await expect(rows).toHaveCount(4);
  const all = page.getByRole("checkbox", { name: "Vybrat všechny faktury na stránce" });
  const bulk = page.getByRole("button", { name: "Hromadné akce" });
  const dialog = page.getByRole("alertdialog");
  await all.click();
  await expect(page.getByRole("group", { name: "Vybrané faktury" })).toContainText("Vybráno 4 z 4");
  await bulk.click();
  await expect(page.getByRole("menuitem", { name: /^Exportovat výběr.*2 z 4/ })).toBeVisible();
  await page.getByRole("menuitem", { name: /^Smazat koncepty.*2 z 4/ }).click();
  await expect(dialog).toContainText("Smazat 2 koncepty?");
  await expect(dialog).not.toContainText(issued.number!);
  await dialog.getByRole("button", { name: "Zrušit" }).click();
  await expect(bulk).toBeFocused();
  await expect(rows).toHaveCount(4);
  const omit = page.getByRole("checkbox", { name: "Vybrat fakturu " + excluded.number });
  await omit.click();
  await bulk.click();
  await page.getByRole("menuitem", { name: /^Exportovat výběr.*1 z 3/ }).click();
  const preview = page.getByRole("dialog", { name: "Export výběru" });
  await expect(preview.getByRole("status")).toContainText("1 faktura");
  await expect(preview).toContainText(issued.number!);
  await expect(preview).not.toContainText(excluded.number!);
  await expect(preview.getByLabel("Období")).toHaveCount(0);
  await preview.getByLabel("Formát", { exact: true }).selectOption("csv");
  const download = page.waitForEvent("download");
  await preview.getByRole("button", { name: "Stáhnout CSV" }).click();
  const file = await download;
  expect(file.suggestedFilename()).toContain("-vyber-");
  const csv = await text(await file.createReadStream());
  expect(csv).toContain(issued.number);
  expect(csv).not.toContain(excluded.number);
  await expect(preview).toBeHidden();
  await expect(bulk).toBeFocused();
  await omit.click();
  await bulk.click();
  await page.getByRole("menuitem", { name: /^Smazat koncepty/ }).click();
  await dialog.getByRole("button", { name: "Smazat", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(rows).toHaveCount(2);
  await expect(all).toBeChecked();
  await bulk.click();
  await expect(page.getByRole("menuitem", { name: /Smazat/ })).toHaveCount(0);
  await expect(page.getByText("Smazat lze jen koncepty.")).toBeVisible();
  await page.getByRole("menuitem", { name: "Zamknout" }).click();
  await expect(dialog).toContainText(issued.number!);
  await dialog.getByRole("button", { name: "Zamknout", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(rows.filter({ hasText: "Zamčeno" })).toHaveCount(2);
  await expect(bulk).toBeHidden();

  await page.setViewportSize({ width: 320, height: 680 });
  await page.getByRole("checkbox", { name: "Vybrat fakturu " + issued.number }).click();
  const selectPage = page.getByRole("button", { name: "Vybrat stránku" });
  await expect(selectPage).toBeVisible();
  for (const control of [selectPage, bulk, page.getByRole("button", { name: "Zrušit výběr" })]) {
    await expect(control).toBeInViewport({ ratio: 1 });
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await selectPage.click();
  await expect(bulk).toBeFocused();
  await expect(selectPage).toBeHidden();
  await bulk.click();
  await page.getByRole("menuitem", { name: "Odemknout" }).click();
  await dialog.getByRole("button", { name: "Odemknout", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText("Zamčeno", { exact: true })).toHaveCount(0);
  expect(await invoke(page, "read_invoice", { id: issued.id })).toMatchObject({
    invoice: issued,
    lockVersion: 2,
    lockedAt: null,
  });
});
