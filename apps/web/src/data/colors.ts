import tokens from "@cinkbot/ui/styles/tokens.css?raw";
import { parseColors } from "../../scripts/colors.mjs";

export type BrandColor = {
  name: string;
  description: string;
  values: Record<"HEX" | "RGB" | "HSL" | "OKLCH", string>;
};

const palette = parseColors(tokens);
const round = (value: number, precision = 2) => Number(value.toFixed(precision));

function hsl(r: number, g: number, b: number) {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const lightness = (max + min) / 2;
  const delta = max - min;
  if (!delta) return `hsl(0 0% ${round(lightness * 100)}%)`;

  const saturation = delta / (1 - Math.abs(2 * lightness - 1));
  let sector = (r - g) / delta + 4;
  if (max === r) sector = (g - b) / delta;
  else if (max === g) sector = (b - r) / delta + 2;
  const hue = (sector * 60 + 360) % 360;
  return `hsl(${round(hue)} ${round(saturation * 100)}% ${round(lightness * 100)}%)`;
}

function linear(value: number) {
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
}

function oklch(red: number, green: number, blue: number) {
  // Convert linear sRGB to Oklab, then take the polar coordinates of a and b.
  const [r, g, b] = [red, green, blue].map(linear);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const lightness = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const bAxis = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  const chroma = round(Math.hypot(a, bAxis), 4);
  const hue = chroma ? ((Math.atan2(bAxis, a) * 180) / Math.PI + 360) % 360 : 0;
  return `oklch(${round(lightness * 100)}% ${chroma} ${round(hue)})`;
}

function color(token: string, name: string, description: string): BrandColor {
  const hex = palette[token];
  if (!/^#[0-9a-f]{6}$/i.test(hex))
    throw new Error(`Expected a six-digit hex color for --${token}`);
  const rgb = [1, 3, 5].map((start) => parseInt(hex.slice(start, start + 2), 16));
  const [r, g, b] = rgb.map((value) => value / 255);
  return {
    name,
    description,
    values: {
      HEX: hex.toUpperCase(),
      RGB: `rgb(${rgb.join(" ")})`,
      HSL: hsl(r, g, b),
      OKLCH: oklch(r, g, b),
    },
  };
}

export const brandColors: BrandColor[] = [
  color("plum", "Švestková", "Logo, hlavní text a částky"),
  color("lime", "Limetková", "Zvonek na tmavém pozadí a stav Zaplaceno"),
  color("background", "Bílá", "Pozadí aplikace a dokladů"),
];

export const uiColors: BrandColor[] = [
  color("muted", "Podklad", "Jemné zvýraznění ploch"),
  color("muted-foreground", "Vedlejší text", "Popisky a nápověda"),
  color("chart-1", "Fialová", "Vyfakturované částky v grafech"),
  color("chart-2", "Zelená", "Uhrazené částky v grafech"),
];
