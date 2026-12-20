import { randomUUID } from "node:crypto";
import { customerRecord } from "@cinkbot/core/directory";
import { copyCustomer, invoiceInput } from "@cinkbot/core/invoice";
import { expect, type Page } from "@playwright/test";
import { currentProfile } from "./profile.ts";
import { expectTools, installToolManager, invoke } from "./webmcp.ts";

export async function prepareInvoiceProfile(page: Page) {
  await installToolManager(page);
  await page.goto("/registrace");
  await page.getByLabel("Jméno a příjmení").fill("Test faktur");
  await page.getByLabel("E-mail").fill("invoice-tools-" + randomUUID() + "@example.test");
  await page.getByLabel("Heslo").fill(randomUUID());
  await page.getByRole("button", { name: "Vytvořit účet" }).click();
  await page.getByRole("button", { name: "Pokračovat" }).click();
  await page.getByLabel("IČO", { exact: true }).fill("12345678");
  await page.getByLabel("Ulice a číslo").fill("Příkladná 7");
  await page.getByLabel("PSČ").fill("301 00");
  await page.getByLabel("Obec").fill("Plzeň");
  await page.getByRole("button", { name: "Pokračovat" }).click();
  const bankAccount = "123457/0710";
  await page.getByLabel("Číslo účtu a kód banky").fill(bankAccount);
  await page.getByRole("button", { name: "Uložit profil" }).click();
  await expect(page.getByRole("heading", { name: "Přehled", exact: true })).toBeVisible();
  const { id: organizationId, path } = await currentProfile(page);
  const replyTo = "billing@example.test";
  const recipient = "invoice-agent-" + randomUUID() + "@example.test";
  await page.goto(path + "/nastaveni/fakturacni-udaje");
  await expectTools(page, true);
  await page.getByLabel("E-mail na faktuře").fill(replyTo);
  await page.getByRole("button", { name: "Uložit změny" }).click();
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
    appearance: { template: "bold-v1", color: "forest", qrPayment: true },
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
  return { organizationId, path, id, invoice, customer, bankAccount, recipient, replyTo };
}
