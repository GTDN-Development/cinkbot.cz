import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { invoiceRecord } from "@cinkbot/core/invoice";
import { prepareInvoiceProfile } from "./invoice-profile.ts";
import { invoke } from "./webmcp.ts";

test.use({ extraHTTPHeaders: { "x-test-client": "127.0.0.192" } });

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
  const csv = await readFile(await file.path(), "utf8");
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
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await selectPage.click();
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
