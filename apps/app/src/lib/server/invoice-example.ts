import { randomUUID } from "node:crypto";
import { calculateDraftTotals, type InvoiceInput } from "@cinkbot/core/invoice";
import type { InvoiceAppearance } from "@cinkbot/core/supplier";
import type { InvoiceDocument } from "@cinkbot/documents";

// The sample uses the owner's saved billing details and unsaved design choices.
// No directory rows, invoice numbers or payment requests are created.
export function exampleDocument(
  prepared: InvoiceInput,
  appearance: InvoiceAppearance
): InvoiceDocument {
  const line = {
    sourceId: null,
    sourceVersion: null,
    description: "",
    vatRate: prepared.supplier.fields.vatStatus === "payer" ? 21 : 0,
  };
  const invoice: InvoiceInput = {
    ...prepared,
    appearance,
    customer: {
      kind: "customer",
      organizationId: prepared.organizationId,
      sourceId: randomUUID(),
      sourceVersion: 1,
      fields: {
        name: "Ukázková dílna s.r.o.",
        street: "Jarní 12",
        city: "Brno",
        postalCode: "602 00",
        ico: "00123456",
        dic: "",
        email: "",
        phone: "",
      },
    },
    items: [
      {
        ...line,
        id: randomUUID(),
        name: "Školení bezpečnosti práce",
        quantity: "18",
        unit: "osob",
        priceHalere: 70_000,
      },
      {
        ...line,
        id: randomUUID(),
        name: "Tištěná osvědčení",
        quantity: "1",
        unit: "sada",
        priceHalere: 0,
      },
    ],
    note: "Děkuji za spolupráci.",
  };
  return {
    invoice,
    totals: calculateDraftTotals(invoice.items),
    number: null,
    symbol: null,
    sample: true,
  };
}
