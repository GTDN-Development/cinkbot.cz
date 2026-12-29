import { randomUUID } from "node:crypto";
import { invoiceRecord } from "@cinkbot/core/invoice";
import { expect, test } from "@playwright/test";
import { prepareInvoiceProfile } from "./invoice-profile.ts";
import { messagesFor } from "./mailpit.ts";
import { expectTools, installToolManager, invoke } from "./webmcp.ts";

test.use({ extraHTTPHeaders: { "x-test-client": "127.0.0.173" } });

test("invoice filters, column preferences and grouped actions fit mobile and desktop widths", async ({
  page,
}) => {
  test.setTimeout(60_000);
  const { id, invoice } = await prepareInvoiceProfile(page);
  const note = "detail-only-" + randomUUID();
  for (const invoiceId of [id, randomUUID()]) {
    await invoke(page, "issue_invoice", {
      id: invoiceId,
      invoice: { ...invoice, note },
      version: 0,
      requestId: randomUUID(),
    });
  }
  await invoke(page, "update_invoice_tags", { ids: [id], add: [{ name: "Archivace" }] });
  const main = page.getByRole("main");
  const status = main.getByRole("button", { name: "Stav faktur" });
  await expect(status).toHaveText("Vše (2)");
  await expect(main.getByRole("button", { name: "Filtrovat podle štítku" })).toBeVisible();
  const columns = main.getByRole("button", { name: "Sloupce", exact: true });
  const table = main.getByRole("table", { name: "Faktury" });
  const tagColumn = table.getByRole("columnheader", { name: "Štítky" });
  const due = table.getByRole("columnheader", { name: "Splatnost" });
  const vs = table.getByRole("columnheader", { name: "VS", exact: true });
  const toggle = (name: string) => page.getByRole("menuitemcheckbox", { name });
  await expect(due).toBeVisible();
  await expect(vs).toHaveCount(0);
  await expect(tagColumn).toBeVisible();
  await expect(table.getByRole("cell", { name: "Archivace", exact: true })).toBeVisible();
  await columns.click();
  await toggle("Štítky").click();
  await toggle("Splatnost").click();
  await toggle("Variabilní symbol").click();
  await toggle("První položka").click();
  await expect(toggle("Splatnost")).toHaveAttribute("aria-checked", "false");
  await page.keyboard.press("Escape");
  await expect(due).toHaveCount(0);
  await expect(vs).toBeVisible();
  await expect(table).not.toContainText("Oprava");
  // The list needs the first line's name, not the full document in its hydration data.
  const response = await page.reload();
  const html = await response!.text();
  expect(html).toContain(id);
  expect(html).toContain(invoice.items[0].name);
  expect(html).not.toContain(invoice.items[0].id);
  expect(html).not.toContain(note);
  await expectTools(page, true);
  await expect(vs).toBeVisible();
  await expect(tagColumn).toHaveCount(0);
  await expect(table).not.toContainText("Archivace");
  await expect(due).toHaveCount(0);
  await expect(table).not.toContainText("Oprava");

  const totals = main.getByLabel("Souhrn vystavených dokladů po filtrování");
  await expect(main.getByRole("button", { name: "Součty", exact: true })).toHaveCount(0);
  await expect(totals.locator("dt")).toHaveText([
    "Vyfakturováno",
    "Přijaté úhrady",
    "Zbývá uhradit",
    "Z toho po splatnosti",
  ]);
  await expect(totals.locator("dd:last-child")).toHaveText([
    "2 doklady",
    "0 plateb",
    "2 faktury",
    "0 faktur",
  ]);
  await expect(totals.locator("dt + dd")).toHaveText(["300,04 Kč", "0 Kč", "300,04 Kč", "0 Kč"]);
  const tags = main.getByRole("button", { name: "Filtrovat podle štítku" });
  await tags.click();
  await page
    .getByRole("dialog", { name: "Filtr štítků" })
    .getByRole("button", { name: "Archivace", exact: true })
    .click();
  await expect(totals.locator("dd:last-child")).toHaveText([
    "1 doklad",
    "0 plateb",
    "1 faktura",
    "0 faktur",
  ]);
  await expect(totals.getByRole("link", { name: "Zbývá uhradit" })).toHaveAttribute(
    "href",
    /status=unpaid&tag=Archivace/
  );
  await expect(totals.locator("dt + dd")).toHaveText(["150,02 Kč", "0 Kč", "150,02 Kč", "0 Kč"]);
  await tags.click();
  await page
    .getByRole("dialog", { name: "Filtr štítků" })
    .getByRole("button", { name: "Všechny štítky", exact: true })
    .click();
  await expect(totals.locator("dt + dd")).toHaveText(["300,04 Kč", "0 Kč", "300,04 Kč", "0 Kč"]);

  await expect(page.getByRole("dialog", { name: "Filtr štítků" })).toHaveCount(0);
  for (const width of [320, 360, 574, 768, 864, 960, 1089, 1440]) {
    await page.setViewportSize({ width, height: 780 });
    await expect(status).toBeVisible();
    if (width < 864) {
      const list = main.getByRole("list", { name: "Faktury", exact: true });
      await expect(list.getByRole("listitem")).toHaveCount(2);
      await expect(list.locator(':scope > :not([role="listitem"])')).toHaveCount(0);
      await expect(list.getByRole("listitem").last()).toHaveCSS("border-top-width", "1px");
      await expect(list.locator("dl > div > dt", { hasText: "Vystaveno" })).toHaveCount(2);
      await expect(list).toContainText("Oprava");
      await expect(list).toContainText("Archivace");
      await expect(columns).toBeHidden();
    } else {
      await expect(table).toBeVisible();
      await expect(columns).toBeVisible();
      await expect(due).toHaveCount(0);
      if (width >= 1024) await expect(vs).toBeVisible();
    }
    // Measure both actions in the same frame when crossing a responsive breakpoint.
    const [download, create] = await main
      .getByRole("button", { name: "Exportovat faktury" })
      .or(main.getByRole("link", { name: "Nová faktura", exact: true }))
      .evaluateAll((buttons) => buttons.map((button) => button.getBoundingClientRect().toJSON()));
    expect(Math.abs(download.y - create.y)).toBeLessThan(3);
    expect(create.x - download.right).toBeLessThanOrEqual(12);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width
    );
  }
  await columns.click();
  await page.getByRole("menuitem", { name: "Obnovit výchozí" }).click();
  await expect(due).toBeVisible();
  await expect(vs).toHaveCount(0);
  await expect(table).toContainText("Oprava");
  await expect(tagColumn).toBeVisible();

  const first = table.getByRole("checkbox", { name: /Vybrat fakturu / }).first();
  await first.click();
  await expect(first).toBeChecked();
  // Keep the table, its controls and the selection in sync as the text grows.
  await page.setViewportSize({ width: 900, height: 800 });
  const enlarged = await page.addStyleTag({ content: "html { font-size: 125% }" });
  await expect(columns).toBeHidden();
  await expect(main.getByRole("button", { name: /Řazení faktur/ })).toBeVisible();
  const list = main.getByRole("list", { name: "Faktury", exact: true });
  await expect(list.getByRole("checkbox", { name: /Vybrat fakturu / }).first()).toBeChecked();
  await enlarged.evaluate((node) => {
    node.parentNode?.removeChild(node);
  });
  await expect(columns).toBeVisible();
  await expect(first).toBeChecked();
  await status.click();
  await page.getByRole("menuitemradio", { name: "Neuhrazené" }).click();
  await expect(page).toHaveURL(/status=unpaid/);
  await expect(first).not.toBeChecked();
  await first.click();
  await page.goBack();
  await expect(status).toContainText("Vše");
  await expect(first).not.toBeChecked();
});

test.describe("mail status", () => {
  test.use({ serviceWorkers: "block", extraHTTPHeaders: { "x-test-client": "127.0.5.243" } });

  test("pauses in a hidden tab and refreshes once on return", async ({ page }) => {
    const { id, invoice, recipient } = await prepareInvoiceProfile(page);
    const issued = invoiceRecord.parse(
      await invoke(page, "issue_invoice", { id, invoice, version: 0, requestId: randomUUID() })
    );
    await page.clock.install();
    await page.getByRole("button", { name: "Akce pro " + issued.number }).click();
    await page.getByRole("menuitem", { name: "Odeslat e-mailem" }).click();
    const send = page.getByRole("button", { name: "Odeslat e-mail", exact: true });
    await expect(send).toBeEnabled();
    let reads = 0;
    await page.route(/\/remote\/[^/]+\/getInvoiceEmails(\?|$)/, (route) => {
      // Keep the queued receipt in view until the tab can read the final status.
      return ++reads === 1 ? route.abort() : route.continue();
    });
    await send.click();
    await expect(page.getByRole("status")).toContainText("Ve frontě");
    await expect.poll(() => reads).toBe(1);
    const hidden = (value: boolean) =>
      page.evaluate((hidden) => {
        Object.defineProperty(document, "hidden", { configurable: true, value: hidden });
        Object.defineProperty(document, "visibilityState", {
          configurable: true,
          value: hidden ? "hidden" : "visible",
        });
        document.dispatchEvent(new Event("visibilitychange"));
      }, value);
    await hidden(true);
    await page.clock.fastForward(35_000);
    await expect
      .poll(async () => (await messagesFor(page.request, recipient)).length, { timeout: 15000 })
      .toBe(1);
    expect(reads).toBe(1);
    await hidden(false);
    await expect(page.getByRole("status")).toContainText("Odesláno");
    await page.clock.fastForward(5000);
    expect(reads).toBe(2);
  });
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
  const status = page.getByRole("button", { name: "Stav faktur" });
  const tag = page.getByRole("button", { name: "Filtrovat podle štítku" });
  const search = page.getByRole("searchbox", { name: "Hledat fakturu" });
  await status.click();
  await page.getByRole("menuitemradio", { name: "Neuhrazené" }).click();
  await expect(page).toHaveURL(/status=unpaid/);
  await tag.click();
  await page
    .getByRole("dialog", { name: "Filtr štítků" })
    .getByRole("button", { name: "Archivace", exact: true })
    .click();
  await expect(page).toHaveURL(/tag=Archivace/);
  await search.fill("Oprava");
  await expect(page).toHaveURL(/search=Oprava/);
  await page.getByRole("columnheader", { name: "Splatnost" }).getByRole("link").click();
  await expect(page).toHaveURL(/sort=dueDate&direction=asc/);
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
  await expect(status).toContainText("Neuhrazené");
  await expect(search).toHaveValue("Oprava");
  await expect(tag).toHaveText("Archivace");

  await page.getByRole("checkbox", { name: "Vybrat fakturu " + result.number }).click();
  await page
    .getByRole("group", { name: "Vybrané faktury" })
    .getByRole("button", { name: "Hromadné akce" })
    .click();
  await page.getByRole("menuitem", { name: "Číslo a VS" }).click();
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
  await expect(status).toContainText("Vystavené");
});

test("invoice ordering survives filters, history and mobile, and resets to the first page", async ({
  page,
}) => {
  const { id, invoice, path } = await prepareInvoiceProfile(page);
  const documents = [];
  // The last entry has the oldest issue date.
  for (const [key, priceHalere, issueDate] of [
    [id, 40000, "2024-06-02"],
    [randomUUID(), 10000, "2024-06-03"],
    [randomUUID(), 20000, "2024-06-01"],
  ] as const) {
    documents.push(
      invoiceRecord.parse(
        await invoke(page, "issue_invoice", {
          id: key,
          version: 0,
          requestId: randomUUID(),
          invoice: {
            ...invoice,
            issueDate,
            dueDate: "2024-06-15",
            items: [{ ...invoice.items[0], priceHalere }],
          },
        })
      )
    );
  }
  await invoke(page, "update_invoice_tags", {
    ids: [id],
    add: [{ name: "A" }, { name: "B" }, { name: "C" }],
  });
  const table = page.getByRole("table", { name: "Faktury" });
  const first = table.locator("tbody tr").first();
  const amount = table.getByRole("columnheader", { name: "Částka" });
  const issued = table.getByRole("columnheader", { name: "Vystaveno" });
  const link = amount.getByRole("link");
  await expect(table.getByRole("button", { name: "Zobrazit další štítky" })).toBeVisible();
  await table.getByRole("button", { name: "Zobrazit další štítky" }).press("Enter");
  await expect(table.getByText("C", { exact: true })).toBeVisible();
  await table.getByRole("button", { name: "Sbalit štítky" }).click();
  await expect(issued).toHaveAttribute("aria-sort", "descending");
  await expect(first).toContainText(documents[1].number!);
  await link.click();
  await expect(page).toHaveURL(path + "/faktury?sort=amount&direction=asc");
  await expect(first).toContainText(documents[1].number!);
  await expect(amount).toHaveAttribute("aria-sort", "ascending");
  await expect(issued).toHaveAttribute("aria-sort", "none");
  await link.press("Enter");
  await expect(first).toContainText(documents[0].number!);
  await expect(amount).toHaveAttribute("aria-sort", "descending");
  await link.click();
  await expect(page).toHaveURL(path + "/faktury");
  await expect(issued).toHaveAttribute("aria-sort", "descending");
  await expect(first).toContainText(documents[1].number!);
  await page.goBack();
  await expect(amount).toHaveAttribute("aria-sort", "descending");
  await page.reload();
  await expect(first).toContainText(documents[0].number!);
  await page.getByRole("button", { name: "Stav faktur" }).click();
  await page.getByRole("menuitemradio", { name: "Vystavené" }).click();
  await expect(page).toHaveURL(/status=issued&sort=amount&direction=desc/);
  await page.setViewportSize({ width: 390, height: 740 });
  const trigger = page.getByRole("button", { name: /Řazení faktur/ });
  await trigger.click();
  await page.getByRole("menuitem", { name: /Částka.*vzestupně/ }).click();
  await expect(page).toHaveURL(/status=issued&sort=amount&direction=asc/);
  await expect(
    page.getByRole("list", { name: "Faktury", exact: true }).getByRole("listitem").first()
  ).toContainText(documents[1].number!);
  await trigger.click();
  await page.getByRole("menuitem", { name: "Výchozí pořadí" }).click();
  await expect(page).toHaveURL(path + "/faktury?status=issued");
  await page.setViewportSize({ width: 1024, height: 740 });
  await page.goto(path + "/faktury?status=issued&sort=amount&direction=bad&offset=1");
  await expect(amount).toHaveAttribute("aria-sort", "none");
  await expect(first).toContainText(documents[0].number!);
  await link.click();
  await expect(page).toHaveURL(path + "/faktury?status=issued&sort=amount&direction=asc");
  await expect(table.locator("tbody tr")).toHaveCount(3);
  const api = await invoke(page, "list_invoices", {
    sort: "amount",
    direction: "desc",
    limit: 1,
    offset: 1,
  });
  expect(api).toMatchObject({ total: 3, items: [{ id: documents[2].id }] });
});

test.describe("tag filter recovery", () => {
  test.use({ serviceWorkers: "block", extraHTTPHeaders: { "x-test-client": "127.0.0.189" } });
  test("rows with tags keep their column control even when the tag filter is unavailable", async ({
    page,
  }) => {
    const { id, invoice } = await prepareInvoiceProfile(page);
    await invoke(page, "issue_invoice", { id, version: 0, invoice, requestId: randomUUID() });
    await page.route(/\/remote\/[^/]+\/getInvoiceTags(\?|$)/, (route) => route.abort());
    await invoke(page, "update_invoice_tags", { ids: [id], add: [{ name: "Historie" }] });
    await expect(page.getByText("Štítky se nepodařilo načíst.", { exact: false })).toBeVisible();
    const header = page.getByRole("columnheader", { name: "Štítky" });
    await expect(header).toBeVisible();
    await page.getByRole("button", { name: "Sloupce", exact: true }).click();
    await page.getByRole("menuitemcheckbox", { name: "Štítky" }).click();
    await expect(header).toBeHidden();
  });
});
