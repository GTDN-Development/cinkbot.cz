import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { customerRecord } from "@cinkbot/core/directory";
import { copyCustomer, invoiceRecord } from "@cinkbot/core/invoice";
import { prepareInvoiceProfile } from "./invoice-profile.ts";
import { expectTools, invoke } from "./webmcp.ts";

test.use({ extraHTTPHeaders: { "x-test-client": "127.0.0.168" } });

test("contact rankings include later pages, follow search and update when a payment arrives", async ({
  page,
}) => {
  const { organizationId, path, invoice, customer } = await prepareInvoiceProfile(page);
  const garden = customerRecord.parse(
    await invoke(page, "create_customer", { name: "Zahradnictví Pod dlouhou strání" })
  );
  for (let i = 0; i < 10; i++) await invoke(page, "create_customer", { name: "Ateliér " + i });
  const issue = async (contact: typeof customer, priceHalere: number) =>
    invoiceRecord.parse(
      await invoke(page, "issue_invoice", {
        id: randomUUID(),
        version: 0,
        requestId: randomUUID(),
        invoice: {
          ...invoice,
          customer: copyCustomer(organizationId, contact),
          items: [{ ...invoice.items[0], quantity: "1", priceHalere }],
        },
      })
    );
  const largest = await issue(garden, 140_050);
  await issue(customer, 90_000);
  await page.goto(path + "/kontakty?limit=10");
  await expectTools(page, true);
  const turnover = page.getByRole("region", { name: "Nejvyšší fakturace" });
  const balances = page.getByRole("region", { name: "Nejvyšší pohledávky" });
  await expect(page.getByRole("table", { name: "Kontakty" })).not.toContainText(garden.name);
  const pagination = page.getByRole("navigation", { name: "Stránky kontaktů" });
  await pagination.scrollIntoViewIfNeeded();
  await expect(turnover.getByRole("link").first()).toContainText(garden.name);
  await expect(turnover).toContainText("1 400,50 Kč");
  await expect(balances.getByRole("link")).toHaveCount(2);
  const toggle = page.getByRole("button", { name: /^(Skrýt|Zobrazit) grafy$/ });
  const button = await toggle.boundingBox();
  expect(button!.y).toBeGreaterThan((await pagination.boundingBox())!.y);
  expect(button!.y).toBeLessThan((await turnover.boundingBox())!.y);
  await toggle.click();
  await expect(turnover).toBeHidden();
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await toggle.press("Enter");
  await expect(turnover.getByRole("heading")).toBeInViewport({ ratio: 1 });
  await expect(toggle).toBeFocused();
  expect(
    await invoke(page, "record_invoice_payment", {
      id: largest.id,
      version: largest.version,
      paymentVersion: 0,
      requestId: randomUUID(),
      amountHalere: 140_050,
      paidOn: largest.issueDate,
      method: "bank",
    })
  ).toMatchObject({ invoiceId: largest.id });
  await expect(balances.getByRole("link")).toHaveCount(1);
  await expect(balances).toContainText(customer.name);
  expect(await invoke(page, "read_customer_rankings", { search: "Zahradnictvi" })).toMatchObject({
    invoiced: [{ id: garden.id, name: garden.name, count: 1, amountHalere: "140050" }],
    outstanding: [],
  });

  await page.setViewportSize({ width: 320, height: 720 });
  await page.getByRole("searchbox", { name: "Hledat kontakt" }).fill("Zahradnictvi");
  await expect(balances).toContainText("vše uhrazeno");
  await expect(turnover.getByRole("link")).toHaveCount(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  const list = new URL(page.url());
  await turnover.getByRole("link").click();
  await expect(page).toHaveURL(
    path + "/kontakty/" + garden.id + "?year=" + invoice.issueDate.slice(0, 4)
  );
  await expect(
    page.getByRole("main").getByRole("link", { name: "Kontakty", exact: true })
  ).toHaveAttribute("href", list.pathname + list.search);
});
