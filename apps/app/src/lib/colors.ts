import type { InvoiceAppearance } from "@cinkbot/core/supplier";

export const colorLabels = {
  plum: "Švestková",
  blue: "Modrá",
  teal: "Tyrkysová",
  green: "Zelená",
  amber: "Jantarová",
  orange: "Oranžová",
  tomato: "Rajčatová",
  raspberry: "Malinová",
  pink: "Růžová",
  violet: "Fialová",
  indigo: "Indigová",
  slate: "Šedá",
  red: "Červená",
  rust: "Cihlová",
  burgundy: "Vínová",
  forest: "Tmavě zelená",
  navy: "Tmavě modrá",
  graphite: "Grafitová",
} satisfies Record<InvoiceAppearance["color"], string>;

// These midtones give black checks better contrast than white.
export function checkColor(key: InvoiceAppearance["color"]) {
  return ["teal", "green", "amber", "orange", "tomato"].includes(key) ? "black" : "white";
}
