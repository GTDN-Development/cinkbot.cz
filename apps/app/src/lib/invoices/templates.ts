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

export const colorLabels = {
  plum: "Švestková",
  graphite: "Grafitová",
  slate: "Šedá",
  navy: "Tmavě modrá",
  forest: "Tmavě zelená",
  rust: "Cihlová",
  blue: "Modrá",
  violet: "Fialová",
  pink: "Růžová",
  red: "Červená",
  orange: "Oranžová",
  green: "Zelená",
} satisfies Record<InvoiceAppearance["color"], string>;
