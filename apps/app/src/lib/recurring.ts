import type { InvoiceInput } from "@cinkbot/core/invoice";
import type { RecurringInvoice } from "@cinkbot/core/recurring";

export type RecurringEditorData = {
  id: string;
  version: number;
  draft: InvoiceInput;
  today: string;
  copy: boolean;
  template: RecurringInvoice | null;
};
