import type { InvoiceInput } from "@cinkbot/core/invoice";
import type { RecurringInvoice } from "@cinkbot/core/recurring";

export type RecurringEditorData = {
  id: string;
  version: number;
  draft: InvoiceInput;
  defaultUnit: string;
  today: string;
  mailAvailable: boolean;
  copy: boolean;
  template: RecurringInvoice | null;
};
