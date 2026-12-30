import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { customerRecord } from "@cinkbot/core/directory";
import { copyCustomer, invoiceRecord } from "@cinkbot/core/invoice";
import { prepareInvoiceProfile } from "./invoice-profile.ts";
import { invoke } from "./webmcp.ts";

test.use({ extraHTTPHeaders: { "x-test-client": "127.0.0.65" } });

test("a contact keeps its own invoice history through renames, filtering and archiving", async ({
  page,
}) => {
  test.setTimeout(60_000);
  const { organizationId, path, invoice } = await prepareInvoiceProfile(page);
  const name = "Ateliér Zahrada";
  const customer = customerRecord.parse(
    await invoke(page, "create_customer", {
      name,
      ico: "00123456",
      dic: "CZ00123456",
      email: "studio@example.test",
      phone: "+420 123 456 789",
      street: "Jarní 7",
      city: "Plzeň",
      postalCode: "301 00",
      note: "Faktury posílat vždy na konci měsíce.",
    })
  );
  const other = customerRecord.parse(await invoke(page, "create_customer", { name }));
  const year = Number(invoice.issueDate.slice(0, 4)) - 1;
  async function issue(month: number, priceHalere: number, owner = customer, y = year) {
    const prefix = y + "-" + String(month).padStart(2, "0");
    return invoiceRecord.parse(
      await invoke(page, "issue_invoice", {
        id: randomUUID(),
        version: 0,
        requestId: randomUUID(),
        invoice: {
          ...invoice,
          customer: copyCustomer(organizationId, owner),
          issueDate: prefix + "-01",
          dueDate: prefix + "-15",
          items: [{ ...invoice.items[0], name: "Návrh zahrady", quantity: "1", priceHalere }],
        },
      })
    );
  }
  const paid = await issue(2, 1_800_000);
  const partial = await issue(6, 2_500_000);
  await issue(9, 1_200_000);
  await issue(11, 900_000);
  const separate = await issue(12, 4_000_000, other);
  const oldest = await issue(1, 200_000, customer, year - 1);

  for (const [index, document] of [paid, partial].entries()) {
    expect(
      await invoke(page, "record_invoice_payment", {
        id: document.id,
        version: document.version,
        paymentVersion: 0,
        requestId: randomUUID(),
        amountHalere: index === 0 ? 1_800_000 : 500_000,
        paidOn: document.issueDate.slice(0, 8) + "12",
        method: "bank",
      })
    ).toMatchObject({ invoiceId: document.id });
  }
  await page.goto(path + "/kontakty");
  await page.getByRole("searchbox", { name: "Hledat kontakt" }).fill("00123456");
  const list = path + "/kontakty?search=00123456";
  await expect(page).toHaveURL(list);
  const link = page.getByRole("link", { name, exact: true });
  await expect(link).toHaveCount(1);
  await link.click();
  const url = path + "/kontakty/" + customer.id;
  await expect(page).toHaveURL(url);
  const back = page.getByRole("main").getByRole("link", { name: "Kontakty", exact: true });
  await expect(back).toHaveAttribute("href", list);
  const graph = page.getByRole("region", { name: "Fakturace kontaktu" });
  const invoices = page.getByRole("region", { name: "Faktury kontaktu" });
  const yearSelector = graph.getByLabel("Rok fakturace");
  const chart = graph.locator('[data-slot="chart"]');
  await expect(chart).toHaveCount(0);
  await expect(graph).toContainText("3 dny před splatností");
  await expect(graph).toContainText("43 000 Kč");
  await expect(invoices.getByRole("table").locator("tbody tr")).toHaveCount(5);
  await expect(invoices).not.toContainText(separate.number!);
  const summary = graph.getByRole("region", { name: "Souhrn faktur" });
  const totals = summary.locator("dt + dd");
  await summary.getByLabel("Období fakturace a úhrad").selectOption("previousYear");
  await expect(totals).toHaveText(["64 000 Kč", "23 000 Kč", "43 000 Kč", "43 000 Kč"]);
  await summary.getByRole("button", { name: "Vyfakturováno" }).click();
  const documents = summary.getByRole("region", { name: "Doklady podle data vystavení" });
  await expect(documents.getByRole("link")).toHaveCount(4);
  await expect(documents).not.toContainText(separate.number!);
  await documents.getByRole("button", { name: "Zavřít" }).click();
  await yearSelector.selectOption(String(year - 1));
  await expect(graph).toContainText("2 000 Kč");
  await expect(chart).toHaveCount(0);
  await yearSelector.selectOption(String(year));
  await expect(graph).toContainText("64 000 Kč");
  await expect(chart.locator("svg").first()).toBeVisible();
  await graph.getByText("Zobrazit čísla v tabulce").click();
  await expect(graph.getByRole("table").locator("tbody tr")).toHaveCount(12);
  await expect(graph.getByRole("row", { name: /Červen / })).toContainText("25 000 Kč");
  await graph.getByText("Skrýt tabulku").click();
  await graph.getByRole("link", { name: "Z toho po splatnosti" }).click();
  await expect(invoices.getByRole("table").locator("tbody tr")).toHaveCount(4);
  await expect(invoices).not.toContainText(paid.number!);
  await invoices.getByRole("button", { name: "Stav faktur" }).click();
  await page.getByRole("menuitemradio", { name: /^Uhrazené/ }).click();
  await expect(invoices.getByRole("table").locator("tbody tr")).toHaveCount(1);
  await expect(invoices).toContainText(paid.number!);
  await expect(yearSelector).toHaveValue(String(year));
  const search = invoices.getByRole("searchbox", { name: "Hledat fakturu" });
  await search.fill(separate.number!);
  await expect(invoices).toContainText("Nic jsme nenašli");
  await search.clear();
  await expect(invoices).toContainText(paid.number!);

  // An agent settles the remaining balance while the paid tab is open.
  await summary.getByRole("button", { name: "Přijaté úhrady" }).click();
  const receipts = summary.getByRole("region", { name: "Přijaté úhrady podle data platby" });
  await expect(receipts.getByRole("link")).toHaveCount(2);
  expect(
    await invoke(page, "record_invoice_payment", {
      id: partial.id,
      version: partial.version,
      paymentVersion: 1,
      requestId: randomUUID(),
      amountHalere: 2_000_000,
      paidOn: partial.issueDate.slice(0, 8) + "18",
      method: "bank",
    })
  ).toMatchObject({ invoiceId: partial.id });
  await expect(receipts.getByRole("link")).toHaveCount(3);
  await expect(totals).toHaveText(["64 000 Kč", "43 000 Kč", "23 000 Kč", "23 000 Kč"]);
  await receipts.getByRole("button", { name: "Zavřít" }).click();
  await expect(graph).toContainText("23 000 Kč");
  await expect(graph).toContainText("V den splatnosti");
  await expect(invoices.getByRole("table").locator("tbody tr")).toHaveCount(2);
  await expect(invoices).toContainText(partial.number!);
  await expect(yearSelector).toHaveValue(String(year));

  await graph.getByRole("link", { name: "Z toho po splatnosti" }).click();
  await expect(invoices.getByRole("table").locator("tbody tr")).toHaveCount(3);
  const overdueUrl = page.url();
  await invoices.getByRole("button", { name: "Akce pro " + oldest.number }).click();
  await page.getByRole("menuitem", { name: "Zapsat úhradu" }).click();
  const payment = page.getByRole("dialog", { name: "Zapsat úhradu" });
  await expect(payment.getByLabel("Přijatá částka")).toHaveValue("2000");
  await expect(page).toHaveURL(overdueUrl);
  await payment.getByRole("button", { name: "Uložit úhradu" }).click();
  await expect(payment).toBeHidden();
  await expect(graph).toContainText("21 000 Kč");
  await expect(invoices.getByRole("table").locator("tbody tr")).toHaveCount(2);
  await expect(invoices).not.toContainText(oldest.number!);
  await expect(yearSelector).toHaveValue(String(year));
  await expect(page).toHaveURL(overdueUrl);
  await back.click();
  await expect(page).toHaveURL(list);
  await link.click();

  await page.setViewportSize({ width: 320, height: 740 });
  await expect(yearSelector).toHaveValue(String(year));
  await expect(chart.locator("svg").first()).toBeVisible();
  await expect(invoices.getByRole("listitem")).toHaveCount(5);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  const beforeJump = new URL(page.url());
  beforeJump.hash = "faktury";
  await page.getByRole("main").getByRole("link", { name: "Faktury", exact: true }).click();
  await expect(page).toHaveURL(beforeJump.href);
  await expect(invoices.getByRole("listitem").first()).toBeInViewport();
  const edit = page.getByRole("button", { name: "Upravit", exact: true });
  await edit.click();
  const sheet = page.getByRole("dialog", { name: "Upravit kontakt" });
  const newName = "Nový ateliér";
  await sheet.getByLabel("Jméno nebo název firmy").fill(newName);
  await sheet.getByRole("button", { name: "Zrušit" }).press("Enter");
  await page.getByRole("button", { name: "Pokračovat v úpravách" }).click();
  await expect(sheet.getByLabel("Jméno nebo název firmy")).toHaveValue(newName);
  await sheet.getByRole("button", { name: "Uložit změny" }).click();
  await expect(page.getByRole("heading", { name: newName })).toBeVisible();
  await expect(invoices.getByRole("listitem")).toHaveCount(5);
  await expect(invoices).toContainText(name);
  await page.getByRole("button", { name: "Další akce kontaktu" }).click();
  await page.getByRole("menuitem", { name: "Archivovat kontakt" }).click();
  await expect(page.getByText("V archivu", { exact: true })).toBeVisible();
  const create = page.getByRole("link", { name: "Nová faktura", exact: true });
  await expect(create).toHaveCount(0);
  await expect(graph).toContainText("64 000 Kč");
  await page.getByRole("button", { name: "Obnovit kontakt" }).click();
  await create.click();
  await expect(page).toHaveURL(path + "/faktury/nova?customer=" + customer.id);
  await expect(page.getByRole("combobox", { name: "Odběratel", exact: true })).toContainText(
    newName
  );
});
