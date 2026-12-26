import { randomUUID } from "node:crypto";
import { invoiceRecord } from "@cinkbot/core/invoice";
import { expect, test } from "@playwright/test";
import { prepareInvoiceProfile } from "./invoice-profile.ts";
import { expectTools, installToolManager, invoke } from "./webmcp.ts";

test.use({ extraHTTPHeaders: { "x-test-client": "127.0.0.173" } });

test("invoice filters, column preferences and grouped actions fit mobile and desktop widths", async ({
  page,
}) => {
  test.setTimeout(60_000);
  const { id, invoice } = await prepareInvoiceProfile(page);
  for (const invoiceId of [id, randomUUID()]) {
    await invoke(page, "issue_invoice", {
      id: invoiceId,
      invoice,
      version: 0,
      requestId: randomUUID(),
    });
  }
  await invoke(page, "update_invoice_tags", { ids: [id], add: [{ name: "Archivace" }] });
  const main = page.getByRole("main");
  const status = main.getByRole("combobox", { name: "Stav faktur" });
  await expect(status.locator("option:checked")).toHaveText("Vše (2)");
  await expect(main.getByRole("combobox", { name: "Filtrovat podle štítku" })).toBeVisible();
  const columns = main.getByRole("button", { name: "Sloupce" });
  const table = main.getByRole("table", { name: "Faktury" });
  const due = table.getByRole("columnheader", { name: "Splatnost" });
  const vs = table.getByRole("columnheader", { name: "VS", exact: true });
  const toggle = (name: string) => page.getByRole("menuitemcheckbox", { name });
  await expect(due).toBeVisible();
  await expect(vs).toHaveCount(0);
  await columns.click();
  await toggle("Splatnost").click();
  await toggle("Variabilní symbol").click();
  await toggle("První položka").click();
  await expect(toggle("Splatnost")).toHaveAttribute("aria-checked", "false");
  await page.keyboard.press("Escape");
  await expect(due).toHaveCount(0);
  await expect(vs).toBeVisible();
  await expect(table).not.toContainText("Oprava");
  await page.reload();
  await expectTools(page, true);
  await expect(vs).toBeVisible();
  await expect(due).toHaveCount(0);
  await expect(table).not.toContainText("Oprava");

  const totals = main.getByLabel("Součty vystavených dokladů");
  const sum = main.getByRole("button", { name: "Součty", exact: true });
  await sum.click();
  await expect(main.getByText(/2 doklady · 0 plateb/)).toBeVisible();
  await expect(totals.locator("dd")).toHaveText(["300,04 Kč", "0 Kč", "300,04 Kč"]);
  const tags = main.getByRole("combobox", { name: "Filtrovat podle štítku" });
  await tags.selectOption("Archivace");
  await expect(main.getByText(/1 doklad · 0 plateb/)).toBeVisible();
  await expect(totals.locator("dd")).toHaveText(["150,02 Kč", "0 Kč", "150,02 Kč"]);
  await tags.selectOption("");
  await expect(totals.locator("dd")).toHaveText(["300,04 Kč", "0 Kč", "300,04 Kč"]);

  for (const width of [320, 360, 574, 768, 864, 960, 1089, 1440]) {
    await page.setViewportSize({ width, height: 780 });
    await expect(status).toBeVisible();
    if (width < 864) {
      const list = main.getByRole("list", { name: "Faktury", exact: true });
      await expect(list.getByRole("listitem")).toHaveCount(2);
      await expect(list.locator('[data-slot="item-separator"]')).toBeVisible();
      await expect(list.locator("dl > div > dt", { hasText: "Vystaveno" })).toHaveCount(2);
      await expect(list).toContainText("Oprava");
      await expect(columns).toBeHidden();
    } else {
      await expect(table).toBeVisible();
      await expect(columns).toBeVisible();
      await expect(due).toHaveCount(0);
      if (width >= 1024) await expect(vs).toBeVisible();
    }
    const download = await main.getByRole("button", { name: "Exportovat faktury" }).boundingBox();
    const create = await main
      .getByRole("link", { name: "Nová faktura", exact: true })
      .boundingBox();
    expect(Math.abs(download!.y - create!.y)).toBeLessThan(3);
    expect(create!.x - download!.x - download!.width).toBeLessThanOrEqual(12);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width
    );
  }
  await columns.click();
  await page.getByRole("menuitem", { name: "Obnovit výchozí" }).click();
  await expect(due).toBeVisible();
  await expect(vs).toHaveCount(0);
  await expect(table).toContainText("Oprava");

  const first = table.getByRole("checkbox", { name: /Vybrat fakturu / }).first();
  await first.click();
  await expect(first).toBeChecked();
  await status.selectOption("unpaid");
  await expect(page).toHaveURL(/status=unpaid/);
  await expect(first).not.toBeChecked();
  await first.click();
  await page.goBack();
  await expect(status).toHaveValue("all");
  await expect(first).not.toBeChecked();
});

test("returning from a correction keeps filters, and a live refresh keeps the open bulk edit", async ({
  page,
}) => {
  test.setTimeout(60_000);
  const { id, path, invoice, customer } = await prepareInvoiceProfile(page);
  const result = invoiceRecord.parse(
    await invoke(page, "issue_invoice", { id, invoice, version: 0, requestId: randomUUID() })
  );
  await invoke(page, "update_invoice_tags", { ids: [id], add: [{ name: "Archivace" }] });
  const status = page.getByRole("combobox", { name: "Stav faktur" });
  const tag = page.getByRole("combobox", { name: "Filtrovat podle štítku" });
  const search = page.getByRole("searchbox", { name: "Hledat fakturu" });
  await status.selectOption("unpaid");
  await expect(page).toHaveURL(/status=unpaid/);
  await tag.selectOption("Archivace");
  await expect(page).toHaveURL(/tag=Archivace/);
  await search.fill("Oprava");
  await expect(page).toHaveURL(/search=Oprava/);
  const filtered = page.url();
  const link = page.getByRole("link", { name: result.number!, exact: true });
  await link.click();
  await expect(page).toHaveURL(path + "/faktury/" + id);
  await page.getByRole("link", { name: "Upravit", exact: true }).click();
  await page.getByLabel("Poznámka").fill("Zkontrolováno");
  await page.getByRole("button", { name: "Uložit změny", exact: true }).click();
  await expect(page).toHaveURL(path + "/faktury/" + id);
  await page.getByRole("main").getByRole("link", { name: "Faktury", exact: true }).click();
  await expect(page).toHaveURL(filtered);
  await expect(status).toHaveValue("unpaid");
  await expect(search).toHaveValue("Oprava");
  await expect(tag).toHaveValue("Archivace");

  await page.getByRole("checkbox", { name: "Vybrat fakturu " + result.number }).click();
  await page
    .getByRole("group", { name: "Vybrané faktury" })
    .getByRole("button", { name: "Číslo a VS" })
    .click();
  const dialog = page.getByRole("dialog", { name: "Upravit číslo a VS" });
  const symbol = dialog.getByRole("textbox", { name: /Variabilní symbol/ });
  await symbol.fill("0000123");
  // An agent removes the only document from this filter during the edit.
  await invoke(page, "update_invoice_tags", { ids: [id], remove: ["Archivace"] });
  await expect(page.getByText("Nic jsme nenašli", { exact: true })).toHaveCount(1);
  await expect(symbol).toHaveValue("0000123");
  await dialog.getByRole("button", { name: "Zrušit" }).click();
  await expect(status).toBeFocused();
  await expect(page).toHaveURL(filtered);

  const contact = path + "/kontakty/" + customer.id + "?status=issued";
  await page.goto(contact);
  await expectTools(page, true);
  await link.click();
  await expect(page).toHaveURL(path + "/faktury/" + id);
  const agent = await page.context().newPage();
  await installToolManager(agent);
  await agent.goto(path + "/faktury");
  await expectTools(agent, true);
  await invoke(agent, "update_invoice_tags", { ids: [id], add: [{ name: "Kontrola" }] });
  await agent.close();
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(page.getByText("Kontrola", { exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Faktury kontaktu" }).click();
  await expect(page).toHaveURL(contact + "#faktury");
  await expect(status).toHaveValue("issued");
});
