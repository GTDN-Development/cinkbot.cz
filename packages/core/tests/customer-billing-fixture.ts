import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, vi } from "vitest";
import { readCustomerBilling } from "../src/customer-billing-operations.ts";
import { createCustomer } from "../src/directory-operations.ts";
import { issueInvoice, prepareInvoice } from "../src/invoice-operations.ts";
import { recordInvoicePayment } from "../src/invoice-payment-operations.ts";
import { copyCustomer, type Invoice, type InvoiceInput } from "../src/invoice.ts";
import { execute } from "../src/operations.ts";
import { updateSupplierSettings } from "../src/supplier-operations.ts";
import { defaultSupplierSettings } from "../src/supplier.ts";
import { db, fixture } from "./profile-fixture.ts";

// The new year has begun in Prague, but not yet in UTC.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2040-12-31T23:30:00Z"));
});
afterEach(() => {
  vi.useRealTimers();
});

export async function customerBillingFixture() {
  const profile = await fixture();
  const { actor, organizationId } = profile;
  const setup = async (id: string) => {
    await execute(db, actor, updateSupplierSettings, {
      ...defaultSupplierSettings(id, "Studio"),
      ico: "01234567",
      street: "U Lesa 8",
      city: "Písek",
      postalCode: "397 01",
    });
    const create = () =>
      execute(db, actor, createCustomer, {
        organizationId: id,
        name: "Pekárna",
        note: "Private contact note",
      });
    const customer = await create();
    const base = await execute(db, actor, prepareInvoice, { organizationId: id });
    function write(gross: number, patch: Partial<InvoiceInput> = {}) {
      return {
        organizationId: id,
        id: randomUUID(),
        version: 0,
        requestId: randomUUID(),
        invoice: {
          ...base,
          paymentMethod: "cash" as const,
          customer: copyCustomer(id, customer),
          issueDate: "2040-12-01",
          dueDate: "2040-12-15",
          items: [
            {
              id: randomUUID(),
              sourceId: null,
              sourceVersion: null,
              quantity: String(gross || 1),
              vatRate: 0,
              name: "Návrh",
              description: "",
              unit: "ks",
              priceHalere: gross ? 1 : 0,
            },
          ],
          ...patch,
        },
      };
    }
    const issue = (gross: number, patch?: Partial<InvoiceInput>) =>
      execute(db, actor, issueInvoice, write(gross, patch));
    const key = { organizationId: id, customerId: customer.id };
    const read = (year?: number) => execute(db, actor, readCustomerBilling, { ...key, year });
    return { customer, key, read, create, write, issue };
  };
  function pay(
    { organizationId, id, version }: Invoice,
    amountHalere: number,
    paidOn: string,
    paymentVersion = 0
  ) {
    return execute(db, actor, recordInvoicePayment, {
      organizationId,
      id,
      version,
      paymentVersion,
      requestId: randomUUID(),
      method: "bank",
      amountHalere,
      paidOn,
      note: "Private payment note",
    });
  }
  return { ...profile, ...(await setup(organizationId)), pay, setup };
}
