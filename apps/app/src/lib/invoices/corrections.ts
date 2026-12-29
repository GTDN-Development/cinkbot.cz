import { bulkSelection, billingField, type BulkPreview } from "@cinkbot/core/accounting";
import {
  customerCorrectionField,
  customerCorrectionSelection,
} from "@cinkbot/core/customer-corrections";
import type { Customer } from "@cinkbot/core/directory";
import type { SupplierSettings } from "@cinkbot/core/supplier";
import type { z } from "zod";
import { applyCorrections, previewCorrections } from "../accounting.remote.ts";
import { applyCustomerChanges, previewCustomerChanges } from "../customer-corrections.remote.ts";
import { saveErrors } from "../supplier-form.ts";

export type Party = SupplierSettings | Customer;

export function availableFields(party: Party) {
  return "id" in party ? customerCorrectionField.options : billingField.options;
}

export function filledFields(party: Party) {
  return "id" in party
    ? customerCorrectionField.options.filter((key) => !!party[key])
    : billingField.options.filter((key) => !!party[key]);
}

type Rows = BulkPreview["items"];
type Selection = z.input<typeof bulkSelection>;
export type Review = {
  items: Rows;
  total: number;
  version: number;
  apply: (rows: Rows) => ReturnType<typeof applyCorrections>;
};

export function correctionRequest(party: Party, input: Omit<Selection, "organizationId">) {
  const { organizationId } = party;
  if ("id" in party) {
    const parsed = customerCorrectionSelection.safeParse({
      organizationId,
      customerId: party.id,
      from: input.from ?? undefined,
      to: input.to,
      fields: input.fields,
    });
    if (!parsed.success) return;
    return async (offset: number): Promise<Review | string> => {
      const result = await previewCustomerChanges({ ...parsed.data, offset });
      if (!result.ok) return saveErrors[result.reason];
      const { items, total, customerVersion } = result.record;
      return {
        version: customerVersion,
        items,
        total,
        apply: (rows) =>
          applyCustomerChanges({
            ...parsed.data,
            customerVersion,
            selected: rows.map(({ id, version, lockVersion }) => ({ id, version, lockVersion })),
          }),
      };
    };
  }

  // Bind the write to the exact filters and values sent for review, even if a
  // background refresh replaces the loaded profile while the dialog is open.
  const parsed = bulkSelection.safeParse({ organizationId, ...input });
  if (!parsed.success) return;
  return async (offset: number): Promise<Review | string> => {
    const result = await previewCorrections({ ...parsed.data, offset });
    if (!result.ok) return saveErrors[result.reason];
    const { items, invoices, credits, cancellations, supplierVersion } = result.record;
    return {
      version: supplierVersion,
      items,
      total: invoices + credits + cancellations,
      apply: (rows) =>
        applyCorrections({
          ...parsed.data,
          supplierVersion,
          selected: rows.map(({ id, version, lockVersion, accountApproval }) => ({
            id,
            version,
            lockVersion,
            accountApproval,
          })),
        }),
    };
  };
}
