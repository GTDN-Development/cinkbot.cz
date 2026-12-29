import { randomUUID } from "node:crypto";
import { text } from "node:stream/consumers";
import { invoiceRecord } from "@cinkbot/core/invoice";
import { palette } from "@cinkbot/core/profile-colors";
import { expect, test } from "@playwright/test";
import { expectSwatches } from "./palette.ts";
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
  await page.getByRole("menuitem", { name: "Nový štítek" }).click();
  const dialog = page.getByRole("dialog", { name: "Štítky", exact: true });
  const name = dialog.getByLabel("Název");
  const save = dialog.getByRole("button", { name: "Vytvořit a přiřadit" });
  await name.fill("Archivace");
  await expect(dialog.getByRole("radio", { name: "Borůvka" })).toBeChecked();
  await dialog.getByRole("radio", { name: "Jablko" }).check();
  await save.click();
  await expect(dialog).toBeHidden();

  const filter = page.getByRole("button", { name: "Filtrovat podle štítku" });
  await filter.click();
  await page
    .getByRole("dialog", { name: "Filtr štítků" })
    .getByRole("button", { name: "Archivace", exact: true })
    .click();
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
  const csv = await text(await (await download).createReadStream());
  expect(csv).toContain(first.number);
  expect(csv).not.toContain(second.number);
  await expect(preview).toBeHidden();

  await filter.click();
  await page
    .getByRole("dialog", { name: "Filtr štítků" })
    .getByRole("button", { name: "Všechny štítky", exact: true })
    .click();
  await expect(rows).toHaveCount(2);
  await page.getByRole("checkbox", { name: "Vybrat všechny faktury na stránce" }).click();
  const bulk = page.getByRole("button", { name: "Hromadné akce" });
  await bulk.click();
  const submenu = page.getByRole("menuitem", { name: "Štítky", exact: true });
  await submenu.focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("menuitemcheckbox", { name: /Archivace/ })).toHaveAttribute(
    "aria-checked",
    "mixed"
  );
  await page.getByRole("menuitem", { name: "Nový štítek" }).click();
  await name.fill("archivace");
  await expect(save).toBeDisabled();
  await name.fill("Migrace");
  await save.click();
  await expect(dialog).toBeHidden();
  const added = { name: "Migrace", color: palette.blue, paletteKey: "blue" };
  expect(await invoke(page, "read_invoice", { id })).toMatchObject({
    invoice: first,
    tags: [{ name: "Archivace", color: palette.green, paletteKey: "green" }, added],
  });
  expect(await invoke(page, "read_invoice", { id: second.id })).toMatchObject({
    invoice: second,
    tags: [added],
  });

  await page.setViewportSize({ width: 360, height: 780 });
  await page.goto(path + "/faktury/" + id);
  await expectTools(page, true);
  await page.getByRole("button", { name: "Upravit štítky" }).click();
  const existing = dialog.getByRole("checkbox", { name: /Archivace/ });
  await existing.click();
  await expect(existing).toHaveAttribute("aria-checked", "false");
  expect(await dialog.evaluate((el) => el.scrollWidth)).toBeLessThanOrEqual(360);
  await expect(dialog).toHaveAttribute("aria-busy", "false");
  await page.keyboard.press("Escape");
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
  await submenu.click();
  await dialog.getByRole("checkbox", { name: "Migrace" }).click();
  await expect(dialog).toBeHidden();
  // A background edit can bring the old rows back under the same filter.
  // Never silently include them in a future batch.
  await expect(bulk).toBeHidden();
  await invoke(page, "update_invoice_tags", { ids: [first.id], add: [added] });
  const restored = page.getByRole("checkbox", { name: "Vybrat fakturu " + first.number });
  await expect(restored).toBeVisible();
  await expect(restored).not.toBeChecked();
  await expect(bulk).toBeHidden();
  await invoke(page, "update_invoice_tags", { ids: [first.id], remove: [added.name] });
  await page.getByRole("link", { name: "Zrušit filtr štítku" }).click();
  await expect(filter).toHaveText("Všechny štítky");
  await expect(page.getByRole("checkbox", { name: /Vybrat fakturu / })).toHaveCount(2);
});

test("create a reusable tag, use it from the submenu and edit its active filter in place", async ({
  page,
}) => {
  test.setTimeout(60_000);
  const { invoice, id } = await prepareInvoiceProfile(page);
  const filter = page.getByRole("button", { name: "Filtrovat podle štítku" });
  const panel = page.getByRole("dialog", { name: "Filtr štítků" });
  const button = (name: string) => panel.getByRole("button", { name, exact: true });
  await filter.click();
  const search = panel.getByRole("searchbox");
  await search.fill("Servis");
  await search.press("Enter");
  await expect(panel.getByLabel("Název")).toHaveValue("Servis");
  await panel.getByRole("radio", { name: "Jahoda" }).check();
  await button("Vytvořit").click();
  await expect(button("Servis")).toBeVisible();
  await button("Nový štítek").click();
  await panel.getByLabel("Název").fill("Retainer");
  await button("Vytvořit").click();
  await button("Upravit štítek Retainer").click();
  await button("Smazat nepoužitý štítek").click();
  await expect(button("Zrušit")).toBeFocused();
  await button("Zrušit").click();
  await expect(button("Smazat nepoužitý štítek")).toBeFocused();
  await button("Smazat nepoužitý štítek").click();
  await button("Smazat štítek").click();
  await expect(button("Servis")).toBeVisible();
  await expect(button("Retainer")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(filter).toBeFocused();
  const issue = async (id: string) =>
    invoiceRecord.parse(
      await invoke(page, "issue_invoice", { invoice, id, requestId: randomUUID(), version: 0 })
    );
  const first = await issue(id);
  await issue(randomUUID());
  const rows = page.getByRole("table", { name: "Faktury" }).locator("tbody tr");
  await expect(rows).toHaveCount(2);
  await page.getByRole("button", { name: "Akce pro " + first.number }).click();
  const tags = page.getByRole("menuitem", { name: "Štítky", exact: true });
  await tags.hover();
  const check = page.getByRole("menuitemcheckbox", { name: /Servis/ });
  await check.click();
  await expect(check).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(rows.filter({ hasText: "Servis" })).toHaveCount(1);

  await page.getByRole("checkbox", { name: "Vybrat všechny faktury na stránce" }).click();
  await page.getByRole("button", { name: "Hromadné akce" }).click();
  await tags.hover();
  await expect(check).toHaveAttribute("aria-checked", "mixed");
  await check.click();
  await expect(check).toHaveAttribute("aria-checked", "true");
  await expect(rows.filter({ hasText: "Servis" })).toHaveCount(2);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await filter.click();
  await button("Servis").click();
  await expect(page).toHaveURL(/tag=Servis/);
  await filter.click();
  await button("Upravit štítek Servis").click();
  await expect(panel.getByRole("radio", { name: "Jahoda" })).toBeChecked();
  await expect(panel).toContainText("na všech dokladech");
  await expect(button("Smazat nepoužitý štítek")).toHaveCount(0);
  await panel.getByLabel("Název").fill("Revize");
  await panel.getByRole("radio", { name: "Fík" }).check();
  await button("Uložit").click();
  await expect(page).toHaveURL(/tag=Revize/);
  await expect(button("Revize")).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("Escape");
  await expect(rows.filter({ hasText: "Revize" })).toHaveCount(2);
  expect(await invoke(page, "read_invoice", { id })).toMatchObject({
    invoice: first,
    tags: [{ name: "Revize", color: palette.violet, paletteKey: "violet" }],
  });

  await page.setViewportSize({ width: 320, height: 680 });
  await page.getByRole("button", { name: "Revize", exact: true }).first().click();
  const mobile = page.getByRole("dialog", { name: "Štítky", exact: true });
  await expect(mobile.getByRole("checkbox", { name: "Revize" })).toBeChecked();
  const bounds = await mobile.boundingBox();
  expect(bounds!.x).toBeGreaterThanOrEqual(0);
  expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(320);
  await mobile.getByRole("button", { name: "Upravit štítek Revize" }).click();
  await mobile.getByRole("radio", { name: "Malina" }).check();
  await expect(mobile.getByLabel("Vlastní barva")).toHaveValue(palette.raspberry);
  await mobile.getByLabel("Vlastní barva").fill("#337799");
  await expect(mobile.getByRole("radio", { checked: true })).toHaveCount(0);
  expect(await mobile.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  await page.keyboard.press("Escape");
  await expect(mobile.getByRole("searchbox")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(mobile).toBeHidden();
  await page.getByRole("checkbox", { name: "Vybrat fakturu " + first.number }).click();
  await page.getByRole("button", { name: "Hromadné akce" }).click();
  await tags.click();
  await expect(mobile).toBeVisible();
  await page.goBack();
  await expect(mobile).toBeHidden();
  await expect(page.getByRole("button", { name: "Hromadné akce" })).toHaveCount(0);
});

test("lime and apple have distinct table and filter dots without changing the saved palette", async ({
  page,
}) => {
  await page.setExtraHTTPHeaders({ "x-test-client": "127.0.0.250" });
  const { invoice, id } = await prepareInvoiceProfile(page);
  await invoke(page, "issue_invoice", { id, invoice, version: 0, requestId: randomUUID() });
  const tags = [
    { name: "Servis", color: palette.green, paletteKey: "green" },
    { name: "Studio", color: palette.lime, paletteKey: "lime" },
  ];
  await invoke(page, "update_invoice_tags", { ids: [id], add: tags });
  const table = page.getByRole("table", { name: "Faktury" });
  await page.getByRole("button", { name: "Filtrovat podle štítku" }).click();
  const panel = page.getByRole("dialog", { name: "Filtr štítků" });
  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await expect(page.locator("html")).toHaveCSS("color-scheme", scheme);
    const colors = [];
    for (const { name } of tags) {
      const button = { name, exact: true };
      const dot = table.getByRole("button", button).locator("[data-tag-dot]");
      const fill = await dot.evaluate((el) => getComputedStyle(el).backgroundColor);
      await expect(panel.getByRole("button", button).locator("[data-tag-dot]")).toHaveCSS(
        "background-color",
        fill
      );
      colors.push(fill);
    }
    expect(colors[0]).not.toBe(colors[1]);
    // The full-size lime swatch is too bright at the size of a table dot.
    if (scheme === "light") expect(colors[1]).not.toBe("rgb(188, 249, 47)");
  }
  expect(await invoke(page, "read_invoice", { id })).toMatchObject({ tags });
});

test("Mono adapts to dark mode while an identical custom black stays black", async ({ page }) => {
  await page.setExtraHTTPHeaders({ "x-test-client": "127.0.0.249" });
  const { invoice, id } = await prepareInvoiceProfile(page);
  await invoke(page, "issue_invoice", { id, invoice, version: 0, requestId: randomUUID() });
  const fixed = { name: "Tisk", color: "#000000" };
  const preset = { name: "Web", color: "#000000", paletteKey: "mono" };
  await invoke(page, "update_invoice_tags", { ids: [id], add: [fixed, preset] });
  const table = page.getByRole("table", { name: "Faktury" });
  const dot = (name: string) =>
    table.getByRole("button", { name, exact: true }).locator("[data-tag-dot]");
  await page.emulateMedia({ colorScheme: "light" });
  await expect(dot("Tisk")).toHaveCSS("background-color", "rgb(0, 0, 0)");
  await expect(dot("Web")).toHaveCSS("background-color", "rgb(0, 0, 0)");
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(dot("Web")).toHaveCSS("background-color", "rgb(255, 255, 255)");
  await expect(dot("Tisk")).toHaveCSS("background-color", "rgb(0, 0, 0)");
  await page.getByRole("button", { name: "Filtrovat podle štítku" }).click();
  const panel = page.getByRole("dialog", { name: "Filtr štítků" });
  const web = panel.getByRole("button", { name: "Web", exact: true });
  await expect(web.locator("[data-tag-dot]")).toHaveCSS("background-color", "rgb(255, 255, 255)");
  await panel.getByRole("button", { name: "Upravit štítek Tisk" }).click();
  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await expect(page.locator("html")).toHaveCSS("color-scheme", scheme);
    await expectSwatches(panel.getByRole("radiogroup", { name: "Barva" }), scheme);
  }
  await page.emulateMedia({ colorScheme: "dark", forcedColors: "active" });
  await expectSwatches(panel.getByRole("radiogroup", { name: "Barva" }), "dark");
  await expect(panel.locator('input[type="color"] + [data-color-sample]')).toHaveCSS(
    "background-color",
    "rgb(0, 0, 0)"
  );
  await page.emulateMedia({ colorScheme: "dark", forcedColors: "none" });
  const mono = panel.getByRole("radio", { name: "Mono" });
  await expect(mono).not.toBeChecked();
  await mono.check();
  await panel.getByRole("button", { name: "Uložit" }).click();
  await expect(web).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dot("Tisk")).toHaveCSS("background-color", "rgb(255, 255, 255)");
  expect(await invoke(page, "list_invoice_tags")).toEqual({
    tags: [{ ...fixed, paletteKey: "mono" }, preset],
    unused: [],
  });
});

test("keyboard tagging only applies an unambiguous or exact match", async ({ page }) => {
  const { invoice, id } = await prepareInvoiceProfile(page);
  const doc = invoiceRecord.parse(
    await invoke(page, "issue_invoice", { id, invoice, version: 0, requestId: randomUUID() })
  );
  for (const name of ["A Servis", "Servis", "Servis Praha"]) {
    await invoke(page, "save_invoice_tag", { tag: { name, color: "#2563eb" } });
  }
  await page.getByRole("button", { name: "Přidat štítek · " + doc.number }).click();
  const panel = page.getByRole("dialog", { name: "Štítky", exact: true });
  const search = panel.getByRole("searchbox");
  await search.press("Enter");
  await expect(panel.getByRole("checkbox", { checked: true })).toHaveCount(0);
  await search.fill("serv");
  await search.press("Enter");
  await expect(panel.getByRole("checkbox", { name: "A Servis", exact: true })).toBeFocused();
  await expect(panel.getByRole("checkbox", { checked: true })).toHaveCount(0);
  await search.fill("servis");
  await search.press("Enter");
  const rows = page.getByRole("table", { name: "Faktury" });
  await expect(rows.getByRole("button", { name: "Servis", exact: true })).toBeVisible();
  expect(await invoke(page, "read_invoice", { id })).toMatchObject({
    invoice: doc,
    tags: [{ name: "Servis", color: "#2563eb" }],
  });
});

test.describe("touch input", () => {
  test.use({ hasTouch: true, extraHTTPHeaders: { "x-test-client": "127.0.0.207" } });
  test("editing a tag keeps the name and save action on screen on a small phone", async ({
    page,
  }) => {
    const { invoice, id } = await prepareInvoiceProfile(page);
    for (let i = 0; i < 5; i++) {
      await invoke(page, "issue_invoice", {
        id: i ? randomUUID() : id,
        invoice,
        requestId: randomUUID(),
        version: 0,
      });
    }
    await invoke(page, "update_invoice_tags", {
      ids: [id],
      add: [
        { name: "Archivace" },
        { name: "Kontrola" },
        { name: "Servis", color: "#E54D2E" },
        { name: "Studio" },
      ],
    });
    await page.setViewportSize({ width: 320, height: 680 });
    const filter = page.getByRole("button", { name: "Filtrovat podle štítku" });
    await filter.tap();
    await page.getByRole("button", { name: "Upravit štítek Servis" }).tap();
    const editor = page.getByRole("dialog", { name: "Filtr štítků" });
    await expect(editor.getByLabel("Název")).toBeInViewport({ ratio: 1 });
    const save = editor.getByRole("button", { name: "Uložit" });
    await expect(save).toBeInViewport({ ratio: 1 });
    await expect(filter).toBeInViewport({ ratio: 1 });
    await expect(editor.getByRole("radio", { checked: true })).toHaveCount(0);
    await expect(editor.getByLabel("Vlastní barva")).toHaveValue("#e54d2e");
    await expect(save).toBeDisabled();
    await editor.getByRole("radio", { name: "Malina" }).tap();
    const rows = await editor
      .locator("fieldset input")
      .evaluateAll(
        (inputs) =>
          new Set(inputs.map((input) => Math.round(input.getBoundingClientRect().top))).size
      );
    expect(rows).toBe(2);
    await expect(save).toBeInViewport({ ratio: 1 });
    await save.tap();
    await expect(editor.getByRole("button", { name: "Upravit štítek Servis" })).toBeVisible();
    expect(await invoke(page, "read_invoice", { id })).toMatchObject({
      tags: expect.arrayContaining([
        { name: "Servis", color: palette.raspberry, paletteKey: "raspberry" },
      ]),
    });
  });
});
