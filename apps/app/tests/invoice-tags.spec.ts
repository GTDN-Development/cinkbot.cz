import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { invoiceRecord } from "@cinkbot/core/invoice";
import { expect, test } from "@playwright/test";
import { prepareInvoiceProfile } from "./invoice-profile.ts";
import { expectTools, invoke } from "./webmcp.ts";

test.use({ extraHTTPHeaders: { "x-test-client": "127.0.0.161" } });

test("tag, filter and export invoices, preserving mixed selections and fiscal versions", async ({
  page,
}) => {
  test.setTimeout(60_000);
  const { id, path, invoice } = await prepareInvoiceProfile(page);
  const issue = async (id: string) =>
    invoiceRecord.parse(
      await invoke(page, "issue_invoice", { id, invoice, version: 0, requestId: randomUUID() })
    );
  const first = await issue(id);
  const second = await issue(randomUUID());
  const rows = page.getByRole("table", { name: "Faktury" }).locator("tbody tr");
  await expect(rows).toHaveCount(2);
  await page.getByRole("button", { name: "Akce pro " + first.number }).click();
  await page.getByRole("menuitem", { name: "Štítky" }).click();
  const dialog = page.getByRole("dialog", { name: "Štítky" });
  const name = dialog.getByLabel("Nový štítek");
  const save = dialog.getByRole("button", { name: "Uložit štítky" });
  await name.fill("Archivace");
  await dialog.getByRole("radio", { name: "Zelená" }).check();
  await save.click();
  await expect(dialog).toBeHidden();

  const filter = page.getByRole("combobox", { name: "Filtrovat podle štítku" });
  await filter.selectOption("Archivace");
  await expect(page).toHaveURL(/tag=Archivace/);
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText(first.number!);
  await expect(rows).toContainText("Archivace");
  await page.getByRole("button", { name: "Exportovat faktury" }).click();
  const preview = page.getByRole("dialog", { name: "Export faktur" });
  await expect(preview).toContainText("Štítek „Archivace“");
  await expect(preview.getByRole("status")).toContainText("1 faktura");
  await preview.getByLabel("Formát", { exact: true }).selectOption("csv");
  const download = page.waitForEvent("download");
  await preview.getByRole("button", { name: "Stáhnout CSV" }).click();
  const csv = await readFile(await (await download).path(), "utf8");
  expect(csv).toContain(first.number);
  expect(csv).not.toContain(second.number);
  await expect(preview).toBeHidden();

  await filter.selectOption("");
  await expect(rows).toHaveCount(2);
  await page.getByRole("checkbox", { name: "Vybrat všechny faktury na stránce" }).click();
  const bulk = page
    .getByRole("group", { name: "Vybrané faktury" })
    .getByRole("button", { name: "Štítky" });
  await bulk.click();
  const existing = dialog.getByRole("checkbox", { name: /Archivace/ });
  await expect(existing).toHaveAttribute("aria-checked", "mixed");
  await name.fill("archivace");
  await expect(save).toBeDisabled();
  await name.fill("Migrace");
  await save.click();
  await expect(dialog).toBeHidden();
  const added = { name: "Migrace", color: "#2563eb" };
  expect(await invoke(page, "read_invoice", { id })).toMatchObject({
    invoice: first,
    tags: [{ name: "Archivace", color: "#059669" }, added],
  });
  expect(await invoke(page, "read_invoice", { id: second.id })).toMatchObject({
    invoice: second,
    tags: [added],
  });

  await page.setViewportSize({ width: 360, height: 780 });
  await page.goto(path + "/faktury/" + id);
  await expectTools(page, true);
  await page.getByRole("button", { name: "Upravit štítky" }).click();
  await existing.click();
  await expect(existing).toHaveAttribute("aria-checked", "false");
  expect(await dialog.evaluate((el) => el.scrollWidth)).toBeLessThanOrEqual(360);
  await save.click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText("Archivace", { exact: true })).toHaveCount(0);
  await expect(page.getByText("Migrace", { exact: true })).toBeVisible();
  expect(await invoke(page, "read_invoice", { id })).toMatchObject({
    invoice: first,
    tags: [added],
  });

  // The last use of a tag can disappear while it is the active filter.
  await page.goto(path + "/faktury?tag=Migrace");
  await expectTools(page, true);
  await page.getByRole("checkbox", { name: "Vybrat fakturu " + first.number }).click();
  await page.getByRole("button", { name: "Vybrat stránku" }).click();
  await bulk.click();
  await dialog.getByRole("checkbox", { name: "Migrace" }).click();
  await save.click();
  await expect(dialog).toBeHidden();
  await page.getByRole("link", { name: "Zrušit filtr štítku" }).click();
  await expect(filter).toHaveCount(0);
  await expect(page.getByRole("checkbox", { name: /Vybrat fakturu / })).toHaveCount(2);
});
