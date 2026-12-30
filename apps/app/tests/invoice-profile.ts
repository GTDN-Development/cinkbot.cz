import { randomUUID } from "node:crypto";
import { customerRecord } from "@cinkbot/core/directory";
import { copyCustomer, invoiceInput } from "@cinkbot/core/invoice";
import { expect, type Page } from "@playwright/test";
import { register } from "./auth.ts";
import { currentProfile } from "./profile.ts";
import { expectTools, installToolManager, invoke } from "./webmcp.ts";

export async function prepareInvoiceProfile(
  page: Page,
  mailbox?: string,
  bankAccount = "123457/0710"
) {
  await installToolManager(page);
  await page.goto("/registrace");
  const password = await register(
    page,
    "Test faktur",
    `invoice-tools-${randomUUID()}@example.test`,
    mailbox
  );
  await page.getByRole("button", { name: "Pokračovat" }).click();
  await page.getByLabel("IČO", { exact: true }).fill("12345678");
  await page.getByLabel("Ulice a číslo").fill("Příkladná 7");
  await page.getByLabel("PSČ").fill("301 00");
  await page.getByLabel("Obec").fill("Plzeň");
  await page.getByRole("button", { name: "Pokračovat" }).click();
  await page.getByLabel("Číslo účtu a kód banky").fill(bankAccount);
  await page.getByRole("button", { name: "Uložit profil" }).click();
  await expect(page.getByRole("heading", { name: "Přehled", exact: true })).toBeVisible();
  const { id: organizationId, path } = await currentProfile(page);
  const replyTo = "billing@example.test";
  const recipient = "invoice-agent-" + randomUUID() + "@example.test";
  await page.goto(path + "/nastaveni/fakturacni-udaje");
  await expectTools(page, true);
  await page.getByLabel("E-mail na faktuře").fill(replyTo);
  await page.getByRole("button", { name: "Uložit fakturační profil" }).click();
  await expect(page.getByRole("status")).toContainText("Uloženo v");
  await page.goto(path + "/faktury");
  await expectTools(page, true);

  const id = randomUUID();
  const customer = customerRecord.parse(
    await invoke(page, "create_customer", {
      name: "Šicí dílna",
      email: recipient,
      note: "Soukromá poznámka",
    })
  );
  const invoice = invoiceInput.parse({
    ...invoiceInput.parse(await invoke(page, "prepare_invoice")),
    customer: copyCustomer(organizationId, customer),
    paymentMethod: "bank",
    appearance: { template: "bold-v2", color: "forest", qrPayment: true },
    items: [
      {
        id: randomUUID(),
        sourceId: null,
        sourceVersion: null,
        name: "Oprava",
        description: "",
        quantity: "1,5",
        unit: "hod",
        priceHalere: 10001,
        vatRate: 0,
      },
    ],
  });
  return { organizationId, path, id, invoice, customer, bankAccount, recipient, replyTo, password };
}

export function recurringInput(business: Awaited<ReturnType<typeof prepareInvoiceProfile>>) {
  return {
    id: randomUUID(),
    version: 0,
    customerId: business.customer.id,
    name: "Pravidelný servis",
    items: [{ ...business.invoice.items[0], name: "Servis {rok}" }],
    note: "",
    orderNumber: "",
    previousMonthTax: false,
    dueDays: 7,
    bankAccountOverride: null,
    paymentMethod: "bank",
    unit: "months",
    every: 1,
    monthEnd: false,
    nextDate: business.invoice.issueDate,
    endDate: null,
  };
}
