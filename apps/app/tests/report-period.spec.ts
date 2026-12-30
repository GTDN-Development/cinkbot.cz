import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { invoiceRecord } from "@cinkbot/core/invoice";
import { prepareInvoiceProfile } from "./invoice-profile.ts";
import { expectTools, invoke } from "./webmcp.ts";

test.use({ extraHTTPHeaders: { "x-test-client": "127.0.0.210" } });

test("invoice activity uses payment dates without narrowing the list or losing earlier debts", async ({
  page,
}) => {
  test.setTimeout(60_000);
  const { path, invoice, id } = await prepareInvoiceProfile(page);
  const year = Number(invoice.issueDate.slice(0, 4));
  const previous = invoiceRecord.parse(
    await invoke(page, "issue_invoice", {
      id,
      version: 0,
      requestId: randomUUID(),
      invoice: { ...invoice, issueDate: year - 1 + "-12-01", dueDate: year - 1 + "-12-15" },
    })
  );
  const current = invoiceRecord.parse(
    await invoke(page, "issue_invoice", {
      id: randomUUID(),
      version: 0,
      requestId: randomUUID(),
      invoice,
    })
  );
  expect(
    await invoke(page, "record_invoice_payment", {
      id,
      version: previous.version,
      paymentVersion: 0,
      requestId: randomUUID(),
      amountHalere: 10000,
      paidOn: invoice.issueDate,
      method: "bank",
    })
  ).toMatchObject({ invoiceId: id });
  const summary = page.getByRole("region", { name: "Souhrn vystavených dokladů po filtrování" });
  const period = summary.getByRole("combobox", { name: "Období fakturace a úhrad" });
  const amounts = summary.locator("dt + dd");
  const table = page.getByRole("table", { name: "Faktury", exact: true });
  await expect(period).toHaveValue("year");
  await expect(amounts).toHaveText(["150,02 Kč", "100 Kč", "200,04 Kč", "50,02 Kč"]);
  await summary.getByRole("button", { name: "Přijaté úhrady", exact: true }).click();
  const receipts = summary.getByRole("region", { name: "Přijaté úhrady podle data platby" });
  await expect(receipts.getByRole("link")).toContainText(previous.number!);
  await expect(receipts.getByRole("link")).toContainText("100 Kč");
  await expect(receipts.locator("time")).toHaveAttribute("datetime", invoice.issueDate);
  await receipts.getByRole("button", { name: "Zavřít" }).click();
  await expect(summary.getByRole("button", { name: "Přijaté úhrady", exact: true })).toBeFocused();
  const choice = table.getByRole("checkbox", { name: "Vybrat fakturu " + current.number });
  await choice.click();
  await period.selectOption("previousYear");
  await expect(amounts).toHaveText(["150,02 Kč", "0 Kč", "200,04 Kč", "50,02 Kč"]);
  await expect(choice).toBeChecked();
  await expect(table.locator("tbody tr")).toHaveCount(2);
  await choice.click();
  await summary.getByRole("button", { name: "Vyfakturováno" }).click();
  const docs = summary.getByRole("region", { name: "Doklady podle data vystavení" });
  await expect(docs.getByRole("link")).toContainText(previous.number!);
  await period.selectOption("year");
  await expect(docs.getByRole("link")).toContainText(current.number!);
  await docs.getByRole("button", { name: "Zavřít" }).click();
  await period.selectOption("all");
  await expect(amounts).toHaveText(["300,04 Kč", "100 Kč", "200,04 Kč", "50,02 Kč"]);
  await page.getByRole("button", { name: "Skrýt souhrn" }).press("Space");
  await expect(summary).toHaveCount(0);
  await expect(table.locator("tbody tr")).toHaveCount(2);
  const response = await page.reload();
  await expectTools(page, true);
  expect(await response!.headerValue("server-timing")).not.toContain("read_invoice_activity;");
  await expect(summary).toHaveCount(0);
  await page.getByRole("button", { name: "Zobrazit souhrn" }).press("Enter");
  await expect(period).toHaveValue("all");
  await page.goto(path + "/faktury?period=year");
  await expect(period).toHaveValue("year");
  await expectTools(page, true);
  await summary.getByRole("link", { name: "Z toho po splatnosti" }).click();
  await expect(table.locator("tbody tr")).toHaveCount(1);
  await expect(table).toContainText(previous.number!);
  await expect(amounts).toHaveText(["0 Kč", "100 Kč", "50,02 Kč", "50,02 Kč"]);
  await expect(period).toHaveValue("year");
  await page.goto(path + "/faktury");
  await expect(period).toHaveValue("all");
  await page.setViewportSize({ width: 320, height: 780 });
  await period.selectOption("rollingYear");
  await expect(period).toHaveValue("rollingYear");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
});

test("customer rankings can be hidden independently, keep balances and remember the detail year", async ({
  page,
}) => {
  const { path, invoice, id, customer } = await prepareInvoiceProfile(page);
  const year = Number(invoice.issueDate.slice(0, 4));
  const previousYear = String(year - 1);
  await invoke(page, "issue_invoice", {
    id,
    version: 0,
    requestId: randomUUID(),
    invoice: { ...invoice, issueDate: previousYear + "-12-01", dueDate: previousYear + "-12-15" },
  });
  await page.getByRole("button", { name: "Skrýt souhrn" }).click();
  await page.goto(path + "/kontakty");
  await expectTools(page, true);
  const period = page.getByRole("combobox", { name: "Období fakturace kontaktů" });
  const turnover = page.getByRole("region", { name: "Nejvyšší fakturace" });
  const balances = page.getByRole("region", { name: "Nejvyšší pohledávky" });
  await expect(period).toHaveValue("year");
  await expect(turnover).toContainText("nemá žádný");
  await expect(balances).toContainText("150,02 Kč");
  await period.selectOption("previousYear");
  await expect(turnover).toContainText("150,02 Kč");
  await expect(balances).toContainText("150,02 Kč");
  await page.getByRole("button", { name: "Skrýt grafy" }).click();
  let reads = 0;
  page.on("request", (r) => {
    if (r.url().includes("/getCustomerRankings?")) reads++;
  });
  await page.reload();
  await expectTools(page, true);
  await expect(turnover).toHaveCount(0);
  await expect(page.getByRole("table", { name: "Kontakty" })).toContainText(customer.name);
  expect(reads).toBe(0);
  await page.getByRole("button", { name: "Zobrazit grafy" }).click();
  await expect(period).toHaveValue("previousYear");
  await turnover.getByRole("link").click();
  const detailPeriod = page.getByRole("combobox", { name: "Období fakturace a úhrad" });
  await expect(detailPeriod).toHaveValue("previousYear");
  const yearField = page.getByLabel("Rok fakturace");
  await expect(yearField).toHaveValue(previousYear);
  await yearField.selectOption(String(year));
  await expect(page).toHaveURL(new RegExp("year=" + year));
  await expect(detailPeriod).toHaveValue("previousYear");
  await yearField.selectOption(previousYear);
  await expect(page).toHaveURL(new RegExp("year=" + previousYear));
  await page.goto(path + "/kontakty/" + customer.id + "?year=" + year);
  await expect(yearField).toHaveValue(String(year));
  await page.goto(path + "/kontakty/" + customer.id);
  await expect(yearField).toHaveValue(previousYear);
  await expect(detailPeriod).toHaveValue("year");
  await page.goto(path + "/faktury");
  await expect(page.getByRole("button", { name: "Zobrazit souhrn" })).toHaveAttribute(
    "aria-expanded",
    "false"
  );
  await expectTools(page, true);
  await page.getByRole("button", { name: /Přepnout fakturační profil/ }).click();
  await page.getByRole("link", { name: "Přidat profil" }).click();
  await page.getByLabel("Jméno nebo název firmy").fill("Druhý profil");
  await page.getByRole("button", { name: "Vytvořit profil" }).click();
  await expect(page.getByRole("button", { name: /Druhý profil.*Přepnout/ })).toBeVisible();
  await page
    .getByRole("navigation", { name: "Hlavní navigace" })
    .getByRole("link", { name: "Faktury", exact: true })
    .click();
  await expect(page.getByRole("button", { name: "Skrýt souhrn" })).toHaveAttribute(
    "aria-expanded",
    "true"
  );
  await expect(page.getByRole("combobox", { name: "Období fakturace a úhrad" })).toHaveValue(
    "year"
  );
  await page
    .getByRole("navigation", { name: "Hlavní navigace" })
    .getByRole("link", { name: "Kontakty" })
    .click();
  await invoke(page, "create_customer", { name: "Nová dílna" });
  await expect(period).toHaveValue("year");
  await page.goto(path + "/kontakty?period=bad");
  await expect(period).toHaveValue("previousYear");
});

test("custom periods include both endpoints and keep separate dashboard, invoice and contact preferences", async ({
  page,
}) => {
  test.setTimeout(60_000);
  const { path, invoice, customer } = await prepareInvoiceProfile(page);
  const year = Number(invoice.issueDate.slice(0, 4)) - 1;
  const earlier = year + "-11-29";
  const from = year + "-11-30";
  const to = year + "-12-02";
  async function issue(issueDate: string) {
    return invoiceRecord.parse(
      await invoke(page, "issue_invoice", {
        id: randomUUID(),
        version: 0,
        requestId: randomUUID(),
        invoice: { ...invoice, issueDate, dueDate: year + "-12-15" },
      })
    );
  }
  const previous = await issue(earlier);
  const current = await issue(from);
  expect(
    await invoke(page, "record_invoice_payment", {
      id: previous.id,
      version: previous.version,
      paymentVersion: 0,
      requestId: randomUUID(),
      amountHalere: 10000,
      paidOn: to,
      method: "bank",
    })
  ).toMatchObject({ invoiceId: previous.id });

  await page.setViewportSize({ width: 320, height: 780 });
  const period = page.getByRole("combobox", { name: /^Období fakturace (a úhrad|kontaktů)$/ });
  const dialog = page.getByRole("dialog", { name: "Vlastní období" });
  const start = dialog.getByRole("textbox", { name: "Datum od", exact: true });
  const end = dialog.getByRole("textbox", { name: "Datum do", exact: true });
  const apply = dialog.getByRole("button", { name: "Použít", exact: true });
  async function choose(first: string, last: string) {
    await expect(period).toHaveValue("year");
    await period.selectOption("custom");
    await start.fill(first);
    await end.fill(last);
    await apply.click();
    await expect(dialog).toBeHidden();
    await expect(period).toHaveValue("custom");
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      320
    );
  }
  const summary = page.getByRole("region", {
    name: /^Souhrn (faktur|vystavených dokladů po filtrování)$/,
  });
  const amounts = summary.locator("dt + dd");
  const linked = "?from=" + to + "&to=" + to;
  const balances = ["200,04 Kč", "200,04 Kč"];

  await page.goto(path);
  await period.selectOption("custom");
  await start.fill(to);
  await end.fill(from);
  await expect(apply).toBeDisabled();
  await end.fill(to);
  await expect(apply).toBeEnabled();
  await end.fill("1. 1. " + (year + 2));
  await expect(apply).toBeDisabled();
  expect(await dialog.evaluate((el) => el.scrollWidth)).toBeLessThanOrEqual(320);
  await dialog.getByRole("button", { name: "Zrušit" }).click();
  await expect(dialog).toBeHidden();
  await expect(page).toHaveURL(path);
  await choose("30. 11. " + year, to);
  await expect(page).toHaveURL(path + "?from=" + from + "&to=" + to);
  await expect(amounts).toHaveText(["150,02 Kč", "100 Kč", ...balances]);
  const detail = path + "/kontakty/" + customer.id;
  const range = "?from=" + from + "&to=" + to;
  await expect(
    page
      .getByRole("region", { name: "Kontakty podle obratu" })
      .getByRole("link", { name: customer.name })
  ).toHaveAttribute("href", detail + range);
  await summary.getByRole("button", { name: "Přijaté úhrady", exact: true }).click();
  const receipt = summary.getByRole("region", { name: "Přijaté úhrady podle data platby" });
  await expect(receipt.getByRole("link")).toContainText(previous.number!);
  await expect(receipt.locator("time")).toHaveAttribute("datetime", to);
  await page.goto(path + linked);
  await expect(amounts).toHaveText(["0 Kč", "100 Kč", ...balances]);
  await page.goto(path);
  await expect(amounts).toHaveText(["150,02 Kč", "100 Kč", ...balances]);
  await summary.getByRole("button", { name: /Upravit období/ }).click();
  await start.fill(to);
  await apply.click();
  await expect(page).toHaveURL(path + linked);
  await expect(amounts).toHaveText(["0 Kč", "100 Kč", ...balances]);
  await period.selectOption("previousYear");
  await expect(page).toHaveURL(path + "?period=previousYear");
  await expect(amounts).toHaveText(["300,04 Kč", "100 Kč", ...balances]);

  await page.goto(path + "/faktury");
  await choose(from, from);
  await expect(amounts).toHaveText(["150,02 Kč", "0 Kč", ...balances]);
  await summary.getByRole("button", { name: "Vyfakturováno" }).click();
  const docs = summary.getByRole("region", { name: "Doklady podle data vystavení" });
  await expect(docs.getByRole("link")).toContainText(current.number!);
  await page.goto(path + "/faktury" + linked);
  await expect(amounts).toHaveText(["0 Kč", "100 Kč", ...balances]);
  await page.goto(path + "/faktury");
  await expect(amounts).toHaveText(["150,02 Kč", "0 Kč", ...balances]);

  const turnover = page.getByRole("region", { name: "Nejvyšší fakturace" });
  const debts = page.getByRole("region", { name: "Nejvyšší pohledávky" });
  await page.goto(path + "/kontakty");
  await choose(earlier, from);
  await expect(turnover).toContainText("300,04 Kč");
  await expect(debts).toContainText("200,04 Kč");
  await page.goto(path + "/kontakty" + linked);
  await expect(turnover).toContainText("nemá žádný");
  await expect(debts).toContainText("200,04 Kč");
  await page.goto(path + "/kontakty");
  await expect(turnover).toContainText("300,04 Kč");
  await turnover.getByRole("link").click();
  await expect(page).toHaveURL(detail + "?from=" + earlier + "&to=" + from);
  await expect(amounts).toHaveText(["300,04 Kč", "0 Kč", ...balances]);

  // The ranking link only overrides this visit. Detail preferences are independent.
  await page.goto(detail);
  await choose(from, to);
  await expect(page).toHaveURL(detail + range);
  await expect(amounts).toHaveText(["150,02 Kč", "100 Kč", ...balances]);
  await summary.getByRole("button", { name: "Vyfakturováno" }).click();
  await expect(docs.getByRole("link")).toContainText(current.number!);
  await summary.getByRole("button", { name: "Přijaté úhrady" }).click();
  await expect(receipt.getByRole("link")).toContainText(previous.number!);
  await expect(receipt.locator("time")).toHaveAttribute("datetime", to);
  await summary.getByRole("link", { name: "Z toho po splatnosti" }).click();
  await expect(page).toHaveURL(detail + range + "&status=overdue#faktury");
  await expect(amounts).toHaveText(["150,02 Kč", "100 Kč", ...balances]);
  await page.goto(detail + linked);
  await expect(amounts).toHaveText(["0 Kč", "100 Kč", ...balances]);
  await expectTools(page, true);
  // Changing the graph year must neither replace nor remember the linked summary dates.
  await page.getByLabel("Rok fakturace").selectOption(String(year));
  await expect(page).toHaveURL(detail + "?year=" + year + "&from=" + to + "&to=" + to);
  await expect(amounts).toHaveText(["0 Kč", "100 Kč", ...balances]);
  await page.goto(detail);
  await expectTools(page, true);
  await expect(page.getByLabel("Rok fakturace")).toHaveValue(String(year));
  await expect(amounts).toHaveText(["150,02 Kč", "100 Kč", ...balances]);
  await period.selectOption("all");
  await expect(page).toHaveURL(detail + "?period=all");
  await expect(amounts).toHaveText(["300,04 Kč", "100 Kč", ...balances]);
});
