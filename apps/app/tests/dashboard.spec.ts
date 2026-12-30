import { randomUUID } from "node:crypto";
import { customerRecord } from "@cinkbot/core/directory";
import { copyCustomer, invoiceInput, invoiceRecord } from "@cinkbot/core/invoice";
import { expect, test } from "@playwright/test";
import { register } from "./auth.ts";
import { prepareInvoiceProfile } from "./invoice-profile.ts";
import { currentProfile } from "./profile.ts";
import { expectTools, installToolManager, invoke } from "./webmcp.ts";

test.use({ extraHTTPHeaders: { "x-test-client": "127.0.0.42" } });

test("phone actions align with the summary and open their breakdown in place", async ({ page }) => {
  const { path, id, invoice } = await prepareInvoiceProfile(page);
  const draftInvoice = {
    ...invoice,
    items: [{ ...invoice.items[0], priceHalere: 106122750, quantity: "1" }],
  };
  await invoke(page, "save_invoice_draft", {
    id,
    version: 0,
    invoice: draftInvoice,
    requestId: randomUUID(),
  });
  await invoke(page, "issue_invoice", {
    id: randomUUID(),
    version: 0,
    invoice: draftInvoice,
    requestId: randomUUID(),
  });
  await page.goto(path);
  const summary = page.getByRole("region", { name: "Souhrn faktur", exact: true });
  const actions = page.locator("main header").getByRole("link");
  await expect(actions).toHaveText([/Koncepty\s*1/, "Nová faktura"]);
  const titles = summary.locator('[data-slot="card-title"]');
  await expect(titles.first()).toHaveText("1 061 227,50 Kč");
  for (const width of [880, 375, 320]) {
    await page.setViewportSize({ width, height: 812 });
    // Both the digits and the full currency symbol fit on a single line.
    const lines = await titles.first().evaluate((node) => {
      const range = document.createRange();
      range.selectNodeContents(node.querySelector("span")!);
      return range.getClientRects().length;
    });
    expect(lines).toBe(1);
    if (width > 640) continue;
    const cards = summary.locator('[data-slot="card"]');
    for (const i of [0, 1]) {
      const button = await actions.nth(i).boundingBox();
      const card = await cards.nth(i).boundingBox();
      expect(button!.x).toBeCloseTo(card!.x, 0);
      expect(button!.width).toBeCloseTo(card!.width, 0);
    }
  }
  const trigger = summary.getByRole("button", { name: "Vyfakturováno" });
  await trigger.click();
  const breakdown = summary.getByRole("region", { name: "Doklady podle data vystavení" });
  await expect(breakdown.getByRole("link")).toBeInViewport();
  expect((await breakdown.boundingBox())!.y).toBeLessThan((await titles.nth(2).boundingBox())!.y);
  await breakdown.evaluate((node) => node.scrollIntoView({ block: "start" }));
  await breakdown.getByRole("button", { name: "Zavřít" }).click();
  await expect(trigger).toBeFocused();
  const header = page.getByRole("banner");
  expect((await trigger.boundingBox())!.y).toBeGreaterThan((await header.boundingBox())!.height);
  await trigger.click();
  const period = summary.getByRole("combobox", { name: "Období fakturace a úhrad" });
  await period.focus();
  await period.selectOption("previousYear");
  await expect(trigger).toHaveCount(0);
  await expect(period).toBeFocused();
  await period.selectOption("year");
  await expect(trigger).toHaveAttribute("aria-expanded", "false");
  await expect(period).toBeFocused();
});

test("the dashboard refreshes at Prague midnight without a tab change", async ({ page }) => {
  const { path, id, invoice, customer } = await prepareInvoiceProfile(page);
  const dashboard = await page.context().newPage();
  await dashboard.clock.install({ time: new Date("2040-05-01T21:59:01Z") });
  await dashboard.goto(path);
  await expect(dashboard.getByRole("link", { name: /^Upozornění/ })).toBeVisible();
  const due = dashboard.getByRole("region", { name: "Splatnosti" });
  expect(
    await invoke(page, "issue_invoice", { id, version: 0, requestId: randomUUID(), invoice })
  ).toMatchObject({ id });
  await expect(due).toHaveCount(0);
  await dashboard.clock.fastForward(61_000);
  await expect(due).toContainText(customer.name);
  await expect(dashboard.locator("header time")).toHaveAttribute("datetime", invoice.issueDate);
});

test("the dashboard refreshes after agent actions and separates invoice dates from payment dates", async ({
  page,
}) => {
  test.setTimeout(60_000);
  await installToolManager(page);
  await page.goto("/registrace");
  await register(page, "Test přehledu", `dashboard-${randomUUID()}@example.test`);
  await page.getByRole("button", { name: "Pokračovat" }).click();
  await page.getByLabel("IČO", { exact: true }).fill("12345678");
  await page.getByLabel("Ulice a číslo").fill("Testovací 7");
  await page.getByLabel("PSČ").fill("301 00");
  await page.getByLabel("Obec").fill("Plzeň");
  await page.getByRole("button", { name: "Pokračovat" }).click();
  await page.getByRole("button", { name: "Uložit bez účtu" }).click();
  await expect(page.getByRole("heading", { name: "Přehled", exact: true })).toBeVisible();
  await expectTools(page, true);
  const { id: organizationId, path } = await currentProfile(page);
  await expect(page).toHaveURL(path);

  const summary = page.getByRole("region", { name: "Souhrn faktur", exact: true });
  const unpaid = summary.getByRole("link", { name: "Zbývá uhradit" });
  const overdue = summary.getByRole("link", { name: "Z toho po splatnosti" });
  const balances = summary.locator('[data-slot="card-title"]');
  const graph = page.getByRole("region", { name: "Fakturace a úhrady" });
  const due = page.getByRole("region", { name: "Splatnosti" });
  await expect(balances).toHaveText(["0 Kč", "0 Kč", "0 Kč", "0 Kč"]);
  await expect(unpaid).toHaveAttribute("href", path + "/faktury?status=unpaid");
  await expect(overdue).toHaveAttribute("href", path + "/faktury?status=overdue");
  await expect(page.getByRole("heading", { name: "Nastavení fakturace" })).toBeVisible();
  await expect(graph).toHaveCount(0);

  // Use the server's Prague date, even if the browser is in a different time zone.
  const defaults = invoiceInput.parse(await invoke(page, "prepare_invoice"));
  const today = defaults.issueDate;
  const year = Number(today.slice(0, 4));
  async function issue(name: string, issueDate: string, dueDate: string, priceHalere: number) {
    const customer = customerRecord.parse(await invoke(page, "create_customer", { name }));
    const invoice = invoiceRecord.parse(
      await invoke(page, "issue_invoice", {
        id: randomUUID(),
        version: 0,
        requestId: randomUUID(),
        invoice: {
          ...defaults,
          customer: copyCustomer(organizationId, customer),
          issueDate,
          dueDate,
          paymentMethod: "cash",
          items: [
            {
              id: randomUUID(),
              sourceId: null,
              sourceVersion: null,
              name: "Konzultace",
              description: "",
              quantity: "1",
              unit: "hod",
              priceHalere,
              vatRate: 0,
            },
          ],
        },
      })
    );
    return { customer, invoice };
  }

  const current = await issue("Ateliér Javor", today, defaults.dueDate, 12300045);
  await expect(balances).toHaveText(["123 000,45 Kč", "0 Kč", "123 000,45 Kč", "0 Kč"]);
  const previous = await issue("Dílna Borovice", year - 1 + "-01-01", year - 1 + "-01-15", 50099);
  await expect(balances).toHaveText(["123 000,45 Kč", "0 Kč", "123 501,44 Kč", "500,99 Kč"]);
  const recent = page.getByRole("region", { name: "Poslední faktury" }).getByRole("listitem");
  await expect(recent).toContainText([current.invoice.number!, previous.invoice.number!]);
  expect(
    await invoke(page, "record_invoice_payment", {
      id: previous.invoice.id,
      version: previous.invoice.version,
      paymentVersion: 0,
      requestId: randomUUID(),
      amountHalere: 15020,
      paidOn: today,
      method: "cash",
    })
  ).toMatchObject({ amountHalere: 15020 });
  await expect(balances).toHaveText(["123 000,45 Kč", "150,20 Kč", "123 351,24 Kč", "350,79 Kč"]);
  await expect(due).toContainText("Část uhrazena");
  await expect(due.getByRole("link", { name: previous.customer.name })).toContainText("350,79 Kč");
  const top = page.getByRole("region", { name: "Kontakty podle obratu" });
  await expect(top.getByRole("link", { name: current.customer.name })).toHaveAttribute(
    "href",
    path + "/kontakty/" + current.customer.id + "?year=" + year
  );
  await expect(top).not.toContainText(previous.customer.name);
  const inactive = page.getByRole("region", { name: "Dlouho bez faktury" });
  await expect(inactive.getByRole("link", { name: /Dílna Borovice.*Naposledy/ })).toHaveAttribute(
    "href",
    path + "/kontakty/" + previous.customer.id
  );

  const panel = graph.getByRole("tabpanel");
  await page.setViewportSize({ width: 375, height: 812 });
  await page.reload();
  await expect(page.getByRole("heading", { name: "Přehled", exact: true })).toBeVisible();
  await expect(recent).toContainText([current.invoice.number!, previous.invoice.number!]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  // An overdue payment should be actionable before scrolling through the charts.
  await expect(
    due.getByRole("button", {
      name: "Zapsat úhradu faktury " + previous.invoice.number,
    })
  ).toBeInViewport({ ratio: 1 });

  await panel.scrollIntoViewIfNeeded();
  await expect(panel.locator('[data-slot="chart"] svg').first()).toBeVisible();
  const table = graph.getByRole("table");
  async function showTable(tab: string, rows: number, invoiced: string) {
    const trigger = graph.getByRole("tab", { name: tab });
    await trigger.click();
    await expect(trigger).toHaveAttribute("aria-selected", "true");
    await expect(panel.locator('[data-slot="chart"]')).toBeVisible();
    await expect(panel.locator("dd strong")).toHaveText([invoiced, "150,20 Kč"]);
    await panel.getByText("Zobrazit čísla v tabulce").click();
    await expect(table.locator("tbody tr")).toHaveCount(rows);
  }
  const month = Number(today.slice(5, 7));
  const monthName = new Intl.DateTimeFormat("cs-CZ", { month: "long", timeZone: "UTC" }).format(
    new Date(today)
  );
  const quarter = Math.ceil(month / 3);
  await showTable("Měsíce", month, "123 000,45 Kč");
  await expect(
    table
      .locator("tbody tr")
      .nth(month - 1)
      .getByRole("cell")
  ).toHaveText([new RegExp(monthName, "i"), "123 000,45 Kč", "150,20 Kč"]);
  await showTable("Čtvrtletí", quarter, "123 000,45 Kč");
  await expect(
    table
      .locator("tbody tr")
      .nth(quarter - 1)
      .getByRole("cell")
  ).toHaveText([quarter + ". čtvrtletí", "123 000,45 Kč", "150,20 Kč"]);
  const period = summary.getByRole("combobox", { name: "Období fakturace a úhrad" });
  await period.selectOption("fiveYears");
  await expect(graph.locator("dd strong")).toHaveText(["123 501,44 Kč", "150,20 Kč"]);
  await graph.getByText("Zobrazit čísla v tabulce").click();
  await expect(table.locator("tbody tr")).toHaveCount(5);
  await expect(table.getByRole("row", { name: String(year - 1) }).getByRole("cell")).toHaveText([
    String(year - 1),
    "500,99 Kč",
    "0 Kč",
  ]);
  await expect(table.getByRole("row", { name: String(year) }).getByRole("cell")).toHaveText([
    String(year),
    "123 000,45 Kč",
    "150,20 Kč",
  ]);

  await period.selectOption("month");
  await expect(graph.locator("dd strong")).toHaveText(["123 000,45 Kč", "150,20 Kč"]);
  await graph.scrollIntoViewIfNeeded();
  await expect(graph.locator('[data-slot="chart"] svg').first()).toBeVisible();
  await graph.getByText("Zobrazit čísla v tabulce").click();
  await expect(table.locator("tbody tr")).toHaveCount(Number(today.slice(8)));
  await period.selectOption("rollingYear");
  await expect(graph.getByText("Zobrazit čísla v tabulce")).toBeVisible();
  await expect(graph.getByRole("tab")).toHaveCount(0);
  await graph.getByText("Zobrazit čísla v tabulce").click();
  await expect(table.locator("tbody tr").last()).toContainText(String(year));
  await period.selectOption("previousYear");
  await expect(balances).toHaveText(["500,99 Kč", "0 Kč", "123 351,24 Kč", "350,79 Kč"]);
  await expect(top).toContainText(previous.customer.name);
  await expect(top).not.toContainText(current.customer.name);
  await page.goto(path);
  await expect(period).toHaveValue("previousYear");
  await period.selectOption("year");
  await expect(top).toContainText(current.customer.name);
  await expect(graph.getByRole("tab", { name: "Čtvrtletí" })).toHaveAttribute(
    "aria-selected",
    "true"
  );
  await page.goto(path);
  await expect(period).toHaveValue("year");
  await expect(due).toContainText(previous.customer.name);
  const historyLength = await page.evaluate(() => window.history.length);
  const remind = due.getByRole("button", {
    name: "Upomínka k faktuře " + previous.invoice.number,
  });
  await remind.click();
  const reminder = page.getByRole("dialog", { name: "Upomínka po splatnosti" });
  await expect(reminder).toContainText("350,79 Kč");
  await expect(page).toHaveURL(path);
  await page.keyboard.press("Escape");
  await expect(reminder).toBeHidden();
  await expect(remind).toBeFocused();

  await due
    .getByRole("button", { name: "Zapsat úhradu faktury " + previous.invoice.number })
    .click();
  const payment = page.getByRole("dialog", { name: "Zapsat úhradu" });
  await expect(payment.getByLabel("Přijatá částka")).toHaveValue("350,79");
  await expect(page).toHaveURL(path);
  await payment.getByRole("button", { name: "Uložit úhradu" }).click();
  await expect(payment).toBeHidden();
  await expect(balances).toHaveText(["123 000,45 Kč", "500,99 Kč", "123 000,45 Kč", "0 Kč"]);
  await expect(due).not.toContainText(previous.customer.name);
  await expect(page).toHaveURL(path);
  expect(await page.evaluate(() => window.history.length)).toBe(historyLength);

  const repeat = page.getByRole("link", { name: "Vystavit fakturu pro " + previous.customer.name });
  const target = path + "/faktury/nova?customer=" + previous.customer.id;
  await expect(repeat).toHaveAttribute("href", target);
  await repeat.click();
  await expect(page).toHaveURL(target);
  await expect(page.getByRole("combobox", { name: "Odběratel" })).toContainText(
    previous.customer.name
  );
});
