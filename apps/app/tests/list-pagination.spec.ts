import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { prepareInvoiceProfile, recurringInput } from "./invoice-profile.ts";
import { invoke } from "./webmcp.ts";

test.use({ extraHTTPHeaders: { "x-test-client": "127.0.0.209" } });

function selector(page: Page) {
  return page.getByRole("button", { name: /Záznamů na stránku/ });
}

async function resize(page: Page, size: number) {
  await selector(page).click();
  await page.getByRole("menuitemradio", { name: String(size), exact: true }).click();
  await expect(selector(page)).toHaveText(String(size));
  await expect(page).toHaveURL(
    (url) => url.searchParams.get("limit") === String(size) && !url.searchParams.has("offset")
  );
}

test("invoice page size retains filters, resets selection and respects explicit URLs", async ({
  page,
}) => {
  test.setTimeout(60_000);
  const { path, customer, invoice } = await prepareInvoiceProfile(page);
  const ids = Array.from({ length: 12 }, () => randomUUID());
  for (const id of ids) {
    expect(
      await invoke(page, "issue_invoice", { id, version: 0, invoice, requestId: randomUUID() })
    ).toMatchObject({ id });
  }
  await invoke(page, "update_invoice_tags", { ids, add: [{ name: "Import" }] });
  const list = path + "/faktury";
  const filters = "?status=issued&tag=Import&search=Oprava&sort=amount&direction=asc";
  await page.goto(list + filters);
  const rows = page.getByRole("table", { name: "Faktury" }).locator("tbody tr");
  await expect(selector(page)).toHaveText("10");
  await expect(rows).toHaveCount(10);
  await page
    .getByRole("navigation", { name: "Stránky faktur" })
    .getByRole("link", { name: "Další" })
    .click();
  await expect(page).toHaveURL(list + filters + "&offset=10");
  await expect(rows).toHaveCount(2);
  await expect(page.getByText("11–12 z 12")).toBeVisible();
  const select = page.getByRole("checkbox", { name: "Vybrat všechny faktury na stránce" });
  await select.click();
  const period = page.getByRole("combobox", { name: "Období fakturace a úhrad" });
  const billed = page
    .getByRole("region", { name: "Souhrn vystavených dokladů po filtrování" })
    .locator("dd")
    .first();
  await expect(billed).toHaveText("1 800,24 Kč");
  await period.selectOption("previousYear");
  await expect(billed).toHaveText("0 Kč");
  await expect(page).toHaveURL(list + filters + "&offset=10");
  await expect(rows).toHaveCount(2);
  await expect(select).toBeChecked();
  await period.selectOption("year");
  await expect(billed).toHaveText("1 800,24 Kč");
  await expect(select).toBeChecked();
  await resize(page, 50);
  await expect(page).toHaveURL(list + filters + "&limit=50");
  await expect(rows).toHaveCount(12);
  await expect(select).not.toBeChecked();
  await expect(page.getByRole("button", { name: "Hromadné akce" })).toHaveCount(0);
  await page.goBack();
  await expect(rows).toHaveCount(2);
  await expect(selector(page)).toHaveText("10");
  await page.goto(list + "?limit=25");
  await expect(selector(page)).toHaveText("25");
  await page.goto(list + "?limit=999");
  await expect(selector(page)).toHaveText("10");
  await page.goto(list);
  await expect(selector(page)).toHaveText("50");

  await page.setViewportSize({ width: 320, height: 680 });
  await page.goto(path + "/kontakty/" + customer.id + "#faktury");
  await expect(page.getByText("1–10 z 12")).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await resize(page, 100);
  await expect(page.getByText("1–12 z 12")).toBeVisible();
  await expect(page).toHaveURL(/limit=100#faktury$/);
});

test("contacts, catalog and recurring tables keep independent limits and search", async ({
  page,
}) => {
  test.setTimeout(60_000);
  const business = await prepareInvoiceProfile(page);
  for (let i = 0; i < 11; i++) {
    await invoke(page, "create_customer", { name: "Vltava " + i });
  }
  await invoke(page, "create_catalog_item", { name: "Servis", priceHalere: 8500, unit: "hod" });
  await invoke(page, "save_recurring_invoice", {
    ...recurringInput(business),
    nextDate: Number(business.invoice.issueDate.slice(0, 4)) + 1 + "-01-01",
  });

  const directory = business.path + "/kontakty";
  await page.goto(directory + "?search=Vltava");
  await expect(selector(page)).toHaveText("10");
  await expect(page.getByText("1–10 z 11")).toBeVisible();
  await page
    .getByRole("navigation", { name: "Stránky kontaktů" })
    .getByRole("button", { name: "Další" })
    .click();
  await expect(page).toHaveURL(directory + "?search=Vltava&offset=10");
  await expect(page.getByText("11–11 z 11")).toBeVisible();
  await resize(page, 25);
  await expect(page.getByText("1–11 z 11")).toBeVisible();
  await page.goto(business.path + "/cenik");
  await expect(selector(page)).toHaveText("10");
  await resize(page, 50);
  await page.goto(business.path + "/faktury/pravidelne");
  await expect(selector(page)).toHaveText("10");
  await resize(page, 25);
  await page.getByRole("searchbox", { name: "Hledat pravidelnou fakturu" }).fill("servis");
  await expect(page).toHaveURL(/pravidelne\?q=servis&limit=25$/);
  const catalog = page
    .getByRole("navigation", { name: "Hlavní navigace" })
    .getByRole("link", { name: "Ceník" });
  await expect(catalog).toHaveAttribute("href", business.path + "/cenik?limit=50");
  const calls: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes("/findCatalogItems?")) calls.push(request.url());
  });
  await catalog.click();
  await expect(selector(page)).toHaveText("50");
  await expect(page.getByRole("tabpanel")).toHaveAttribute("aria-busy", "false");
  expect(calls).toHaveLength(1);
});
