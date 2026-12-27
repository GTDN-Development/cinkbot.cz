import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { invoiceRecord } from "@cinkbot/core/invoice";
import { prepareInvoiceProfile } from "./invoice-profile.ts";
import { expectTools, invoke } from "./webmcp.ts";

test.use({ serviceWorkers: "block", extraHTTPHeaders: { "x-test-client": "127.0.0.86" } });

test("locks an invoice against an open editor and saves private notes on a phone", async ({
  page,
}) => {
  test.setTimeout(60_000);
  const { path, id, invoice } = await prepareInvoiceProfile(page);
  const issued = invoiceRecord.parse(
    await invoke(page, "issue_invoice", { id, version: 0, invoice, requestId: randomUUID() })
  );
  const url = path + "/faktury/" + id;
  const editor = await page.context().newPage();
  await editor.goto(url + "/upravit");
  await editor.getByLabel("Poznámka").fill("Rozpracováno");

  await page.setViewportSize({ width: 375, height: 720 });
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  // The detail arrives in HTML before the lock button can handle a click.
  const scripts = Promise.withResolvers<void>();
  await page.route(
    /\/_app\/immutable\/entry\/app\..+\.js$/,
    async (route) => {
      await scripts.promise;
      await route.continue();
    },
    { times: 1 }
  );
  try {
    await page.goto(url, { waitUntil: "commit" });
    await expect(button("Zamknout doklad")).toBeDisabled();
  } finally {
    scripts.resolve();
  }
  const edit = page.getByRole("link", { name: "Upravit", exact: true });
  await expect(edit).toBeVisible();
  await button("Zamknout doklad").click();
  await expect(page.getByText("Zamčeno", { exact: true })).toBeVisible();
  await expect(edit).toHaveCount(0);
  await expect(page.locator("#historie")).toContainText("Doklad zamčen");
  await editor.getByRole("button", { name: "Uložit změny" }).click();
  await expect(editor.getByText(/mezitím změnily/)).toBeVisible();
  await expect(editor.getByLabel("Poznámka")).toHaveValue("Rozpracováno");
  await editor.close();

  const notes = page.getByRole("region", { name: "Interní poznámky" });
  await button("Přidat poznámku").click();
  await notes.getByRole("textbox").fill("Kontrola podkladů");
  await page.getByRole("link", { name: "Duplikovat", exact: true }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Zůstat" }).click();
  await expect(notes.getByRole("textbox")).toHaveValue("Kontrola podkladů");
  await button("Uložit poznámku").click();
  await expect(notes.getByRole("listitem")).toContainText("Kontrola podkladů");
  await button("Upravit poznámku").click();
  const text = "Kontrola podkladů dokončena.";
  await notes.getByRole("textbox").fill(text);
  await button("Uložit poznámku").click();
  await expect(notes.getByRole("listitem")).toContainText(text);
  await page.reload();
  await expect(notes).toContainText(text);
  await expect(notes).toContainText("upraveno");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);

  await expectTools(page, true);
  const detail = await invoke(page, "read_invoice", { id });
  expect(detail).toMatchObject({ invoice: issued, lockVersion: 1, lockedAt: expect.any(String) });
  expect(JSON.stringify(detail)).not.toContain(text);
  expect(await invoke(page, "list_invoice_notes", { id })).toMatchObject({
    items: [{ text, version: 2, own: true }],
  });
  await page.goto(path + "/faktury");
  await expect(page.getByText("Zamčeno", { exact: true }).filter({ visible: true })).toBeVisible();
  await page.goto(url + "/upravit");
  await expect(page).toHaveURL(url);
  await button("Odemknout doklad").click();
  await expect(edit).toBeVisible();
  await expect(page.locator("#historie")).toContainText("Doklad odemčen");
  await expect(notes).toContainText(text);
});
