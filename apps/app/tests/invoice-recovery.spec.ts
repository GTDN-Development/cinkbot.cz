import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { prepareInvoiceProfile } from "./invoice-profile.ts";
import { expectTools, invoke } from "./webmcp.ts";

test.use({ serviceWorkers: "block", extraHTTPHeaders: { "x-test-client": "127.0.0.232" } });

const issue = /\/remote\/[^/]+\/issue(\?|$)/;
const receipt = /\/remote\/[^/]+\/getInvoiceWriteReceipt(\?|$)/;

async function copyInvoice(page: Page) {
  const { path, id, invoice } = await prepareInvoiceProfile(page);
  await invoke(page, "issue_invoice", { id, invoice, version: 0, requestId: randomUUID() });
  await page.goto(path + "/faktury/" + id + "/kopie");
  await expectTools(page, true);
  return page.getByRole("button", { name: "Vystavit fakturu", exact: true });
}

async function expectOneNewInvoice(page: Page) {
  await expect(page).toHaveURL(/\/faktury\/[\da-f-]+$/);
  await expect(page.getByRole("heading", { name: /^Faktura \d{4}-002$/ })).toBeVisible();
  expect(await invoke(page, "list_invoices")).toMatchObject({ total: 2, issuedCount: 2 });
}

test("a double click and a lost issue response recover the committed invoice without another write", async ({
  page,
}) => {
  const button = await copyInvoice(page);
  let writes = 0;
  let checks = 0;
  const stored = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  await page.route(issue, async (route) => {
    writes++;
    const response = await route.fetch({ maxRetries: 0 });
    if (response.ok()) stored.resolve();
    else stored.reject(new Error("Issue failed before simulating a lost response"));
    await release.promise;
    await route.abort();
  });
  await page.route(receipt, (route) => {
    checks++;
    return route.continue();
  });
  try {
    await button.dblclick();
    await stored.promise;
    await expect(page.getByRole("button", { name: "Vystavuji…" })).toBeDisabled();
    await page.keyboard.press("Control+s");
  } finally {
    release.resolve();
  }
  await expectOneNewInvoice(page);
  expect(writes).toBe(1);
  expect(checks).toBe(1);
});

test("lost responses to draft creation, draft updates and corrections recover the right revision", async ({
  page,
}) => {
  await page.setExtraHTTPHeaders({ "x-test-client": "127.0.0.235" });
  const issueButton = await copyInvoice(page);
  const save = page.getByRole("button", { name: "Uložit koncept", exact: true });
  const note = page.getByLabel("Poznámka");
  const writes: string[] = [];
  let checks = 0;
  await page.route(/\/remote\/[^/]+\/(saveDraft|correct)(\?|$)/, async (route) => {
    writes.push(new URL(route.request().url()).pathname.split("/").at(-1)!);
    expect((await route.fetch({ maxRetries: 0 })).ok()).toBe(true);
    await route.abort();
  });
  await page.route(receipt, (route) => {
    checks++;
    return route.continue();
  });

  await save.click();
  await expect(page).toHaveURL(/\/faktury\/[\da-f-]+\/upravit$/);
  await note.fill("Druhá verze");
  await save.click();
  await expect(page.getByText(/^Koncept uložen v/)).toBeVisible();
  await issueButton.click();
  await expectOneNewInvoice(page);
  const id = page.url().split("/").at(-1);
  await page.getByRole("link", { name: "Upravit", exact: true }).click();
  await expect(note).toHaveValue("Druhá verze");
  await note.fill("Po opravě");
  await page.getByRole("button", { name: "Uložit změny", exact: true }).click();
  await expectOneNewInvoice(page);
  expect(await invoke(page, "read_invoice", { id })).toMatchObject({
    invoice: { version: 4, note: "Po opravě" },
  });
  expect(writes).toEqual(["saveDraft", "saveDraft", "correct"]);
  expect(checks).toBe(3);
});

test("a missing receipt before submission is not reused after a committed retry", async ({
  page,
}) => {
  await page.setExtraHTTPHeaders({ "x-test-client": "127.0.0.236" });
  const button = await copyInvoice(page);
  const writes: string[] = [];
  let checks = 0;
  await page.route(receipt, (route) => {
    checks++;
    return route.continue();
  });
  await page.route(issue, async (route) => {
    writes.push(route.request().postData()!);
    if (writes.length === 2) expect((await route.fetch({ maxRetries: 0 })).ok()).toBe(true);
    await route.abort();
  });
  await button.click();
  await expect(page.getByRole("alert")).toContainText("Výsledek se nepodařilo ověřit");
  await button.click();
  await expectOneNewInvoice(page);
  expect(writes).toHaveLength(2);
  expect(writes[1]).toEqual(writes[0]);
  expect(checks).toBe(2);
});

for (const committed of [false, true]) {
  test(
    "an explicit retry keeps the original request when offline " +
      (committed ? "after commit" : "before submit"),
    async ({ page }) => {
      const button = await copyInvoice(page);
      const writes: string[] = [];
      await page.route(receipt, (route) => route.abort(), { times: 1 });
      await page.route(issue, async (route) => {
        writes.push(route.request().postData()!);
        if (writes.length > 1) return route.continue();
        if (committed) expect((await route.fetch({ maxRetries: 0 })).ok()).toBe(true);
        await route.abort();
      });
      await button.click();
      await expect(page.getByRole("alert")).toContainText("Výsledek se nepodařilo ověřit");
      expect(writes).toHaveLength(1);
      await button.click();
      await expectOneNewInvoice(page);
      expect(writes).toHaveLength(2);
      expect(writes[1]).toEqual(writes[0]);
    }
  );
}

test("an expired session keeps the editor and a retry is always explicit", async ({
  page,
  context,
}) => {
  await page.setExtraHTTPHeaders({ "x-test-client": "127.0.5.242" });
  const button = await copyInvoice(page);
  const note = page.getByLabel("Poznámka");
  await note.fill("Zachovat po přihlášení");
  const cookies = await context.cookies();
  await context.clearCookies();
  await button.click();
  await expect(page.getByRole("link", { name: "Přihlásit se v nové kartě" })).toHaveAttribute(
    "target",
    "_blank"
  );
  await context.addCookies(cookies);
  await expect(note).toHaveValue("Zachovat po přihlášení");
  await button.click();
  await expectOneNewInvoice(page);
});
