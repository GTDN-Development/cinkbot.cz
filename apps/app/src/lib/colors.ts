import { fruitPalette, paletteKeys, type PaletteKey } from "@cinkbot/core/profile-colors";
import { fruitInkFor, type FruitInk, type InvoiceAppearance } from "@cinkbot/core/supplier";

// Retain the original descriptions in the revision log and on older invoices.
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
  ...(Object.fromEntries(
    paletteKeys.map((key) => [fruitInkFor(key), fruitPalette[key].name])
  ) as Record<FruitInk, string>),
} satisfies Record<InvoiceAppearance["color"], string>;

// Only profiles with this historical color can still select it.
export const legacySlate = {
  day: "#414f66",
  night: "#c3cfdf",
  ink: "#414f66",
  pair: { light: "#0d9baf", dark: "#138d9f" },
};

export const paletteOptions = paletteKeys.map((key) => ({ key, value: key }));

export type ColorOption =
  | { value: string; key: PaletteKey; label?: string }
  | { value: string; hex: string; nightHex?: string; label: string };

function rgb(hex: string) {
  return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
}

export function mix(a: string, b: string, weightOfA: number) {
  const other = rgb(b);
  return (
    "#" +
    rgb(a)
      .map((channel, i) =>
        Math.round(channel * weightOfA + other[i]! * (1 - weightOfA))
          .toString(16)
          .padStart(2, "0")
      )
      .join("")
  );
}

function luminance(hex: string) {
  const weights = [0.2126, 0.7152, 0.0722];
  return rgb(hex).reduce((sum, channel, i) => {
    const c = channel / 255;
    return sum + weights[i]! * (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  }, 0);
}

export function contrast(a: string, b: string) {
  const x = luminance(a);
  const y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

export function checkColor(hex: string) {
  return contrast("#ffffff", hex) > contrast("#000000", hex) ? "#ffffff" : "#000000";
}

// Only custom HEX colors and saved inks fall outside the generated palette.
export function fixedPalette(day: string, night = day) {
  const dayEdge = contrast(day, "#ededed") >= 3.2 ? day : "var(--muted-foreground)";
  const nightEdge = contrast(night, "#333333") >= 3.2 ? night : "var(--muted-foreground)";
  return `--fruit:light-dark(${day},${night});
    --fruit-on-base:light-dark(${checkColor(day)},${checkColor(night)});
    --fruit-ink:var(--foreground);
    --fruit-edge:light-dark(${dayEdge},${nightEdge})`;
}
