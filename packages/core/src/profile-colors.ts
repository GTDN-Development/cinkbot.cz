// Related fruits share one companion hue. Use deeper plum and a lighter
// lime for the midtone reds so the series also separate in grayscale.
const chartPairs = {
  lime: { light: "#849a00", dark: "#d9f849" },
  violet: { light: "#522e8b", dark: "#8b4fd1" },
  plum: { light: "#211338", dark: "#f0ffcc" },
  mono: { light: "#757575", dark: "#808080" },
} as const;

// Order is shared by the three pickers. Day and night are screen colors.
// Pair supplies the companion color for charts in each mode.
// Ink, rule and the document key must remain stable for issued invoices.
export const fruitPalette = {
  plum: {
    name: "Švestka",
    day: "#2a1832",
    night: "#b373d0",
    pair: chartPairs.lime,
    ink: "#2a1832",
    rule: "#683472",
  },
  violet: {
    name: "Fík",
    day: "#932d67",
    night: "#d5859e",
    pair: chartPairs.lime,
    ink: "#792249",
    rule: "#a53c74",
  },
  indigo: {
    name: "Ostružina",
    day: "#422f80",
    night: "#7e6efd",
    pair: chartPairs.lime,
    ink: "#41216d",
    rule: "#623db2",
  },
  blue: {
    name: "Borůvka",
    day: "#2756a3",
    night: "#5698f1",
    pair: chartPairs.lime,
    ink: "#26437e",
    rule: "#365db0",
  },
  teal: {
    name: "Máta",
    day: "#00bd9a",
    night: "#2addae",
    pair: chartPairs.violet,
    ink: "#005d4b",
    rule: "#008970",
  },
  green: {
    name: "Jablko",
    day: "#6bb734",
    night: "#7cc946",
    pair: chartPairs.violet,
    ink: "#375d00",
    rule: "#528600",
  },
  lime: {
    name: "Limetka",
    day: "#bcf92f",
    night: "#bbfb3c",
    pair: chartPairs.violet,
    ink: "#3c6300",
    rule: "#578900",
  },
  amber: {
    name: "Banán",
    day: "#fac700",
    night: "#f7cc0e",
    pair: chartPairs.violet,
    ink: "#804900",
    rule: "#bd7900",
  },
  orange: {
    name: "Mandarinka",
    day: "#ff8008",
    night: "#ff9d00",
    pair: chartPairs.violet,
    ink: "#9e3500",
    rule: "#e45500",
  },
  tomato: {
    name: "Jahoda",
    day: "#f83623",
    night: "#f9694e",
    pair: chartPairs.plum,
    ink: "#9f0712",
    rule: "#e70022",
  },
  raspberry: {
    name: "Malina",
    day: "#ce0a4e",
    night: "#ff3278",
    pair: chartPairs.plum,
    ink: "#a50042",
    rule: "#d60055",
  },
  pink: {
    name: "Dračí ovoce",
    day: "#fa32b6",
    night: "#ff76cf",
    pair: chartPairs.plum,
    ink: "#92045d",
    rule: "#d20982",
  },
  mono: {
    name: "Mono",
    day: "#000000",
    night: "#ffffff",
    pair: chartPairs.mono,
    ink: "#000000",
    rule: "#000000",
  },
} as const;

export type PaletteKey = keyof typeof fruitPalette;
export const paletteKeys = Object.keys(fruitPalette) as PaletteKey[];

// Tags always carry a usable sRGB value, even for clients that don't know about presets.
export const palette = Object.fromEntries(
  paletteKeys.map((key) => [key, fruitPalette[key].day])
) as Record<PaletteKey, string>;

// These values are still used by saved documents and custom tags.
export const legacyPalette = {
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

// Profiles stored two aliases from the start. Only existing profiles offer slate.
export type ProfileColor = Exclude<PaletteKey, "plum" | "pink"> | "default" | "rose" | "slate";
export function profileColorFor(key: PaletteKey): ProfileColor {
  if (key === "plum") return "default";
  if (key === "pink") return "rose";
  return key;
}

export function paletteKeyFor(profile: ProfileColor): PaletteKey | undefined {
  if (profile === "default") return "plum";
  if (profile === "rose") return "pink";
  if (profile === "slate") return undefined;
  return profile;
}

export const profileColors: ProfileColor[] = [...paletteKeys.map(profileColorFor), "slate"];
