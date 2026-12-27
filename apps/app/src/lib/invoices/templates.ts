import type { InvoiceAppearance } from "@cinkbot/core/supplier";

export const currentTemplates = {
  "classic-v3": "Klasická",
  "compact-v2": "Úsporná",
  "bold-v2": "Výrazná",
};

export const templateLabels = {
  ...currentTemplates,
  "classic-v2": "Klasická – předchozí",
  "classic-v1": "Klasická – původní",
  "compact-v1": "Úsporná – původní",
  "bold-v1": "Výrazná – původní",
} satisfies Record<InvoiceAppearance["template"], string>;
