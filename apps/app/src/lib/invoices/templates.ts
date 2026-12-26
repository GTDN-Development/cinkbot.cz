import type { InvoiceAppearance } from "@cinkbot/core/supplier";

export const templateLabels = {
  "classic-v2": "Klasická",
  "compact-v1": "Úsporná",
  "bold-v1": "Výrazná",
  "classic-v1": "Klasická – původní",
} satisfies Record<InvoiceAppearance["template"], string>;
