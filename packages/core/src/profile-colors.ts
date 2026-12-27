// Picker order and base inks. These hex values also appear on issued invoices.
export const palette = {
  plum: "#2b1936",
  blue: "#2563eb",
  teal: "#00859c",
  green: "#059669",
  amber: "#bd7300",
  orange: "#ea580c",
  tomato: "#e54d2e",
  raspberry: "#bb1153",
  pink: "#db2777",
  violet: "#7c3aed",
  indigo: "#5149cf",
  slate: "#64748b",
} as const;

export type PaletteKey = keyof typeof palette;
export const paletteKeys = Object.keys(palette) as PaletteKey[];

// Keep the two original profile IDs that differ from the document IDs.
export type ProfileColor = Exclude<PaletteKey, "plum" | "pink"> | "default" | "rose";
export function profileColorFor(key: PaletteKey): ProfileColor {
  if (key === "plum") return "default";
  if (key === "pink") return "rose";
  return key;
}

export const profileColors = paletteKeys.map(profileColorFor);
