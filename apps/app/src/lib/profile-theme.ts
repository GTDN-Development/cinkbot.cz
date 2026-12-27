import plugin from "tailwindcss/plugin";
import {
  fruitPalette,
  paletteKeyFor,
  profileColors,
  type ProfileColor,
} from "@cinkbot/core/profile-colors";
import { checkColor, contrast, legacySlate, mix } from "./colors.ts";

const white = "#ffffff";
const plum = fruitPalette.plum.day;
// Lift light-mode accents only. Keep the original plum for text and saved HEX values.
const lightPlum = mix(plum, fruitPalette.plum.night, 0.92);

// Preserve the picker and stored HEX. Small marks need more hue separation
// than large swatches, especially on the light invoice table.
const greens = {
  green: {
    light: { chart: "#208940", dot: "#229943", text: "#155d2d", edge: "#208940", tint: 14 },
    dark: { chart: "#58cf62", dot: "#51cf69", text: "#86e49a", edge: "#51cf69", tint: 16 },
  },
  lime: {
    light: { chart: "#79a002", dot: "#94bf06", text: "#465909", edge: "#6b8d03", tint: 23 },
    dark: { chart: "#bbfb3c", dot: "#a1d52c", text: "#c5e874", edge: "#a1d52c", tint: 18 },
  },
} as const;

// Resolve the scale once at build time. Graphics must stand on their own,
// while a labeled action can keep a brighter fill with a dark foreground.
function scale(base: string, ink: string, dark: boolean, accentPercent: number, chart?: string) {
  const page = dark ? "#0a0a0a" : white;
  const toward = dark ? white : ink;
  const accent = mix(base, page, accentPercent / 100);
  for (let step = 0; step <= 100; step++) {
    const solid = mix(base, toward, 1 - step / 100);
    if (contrast(solid, page) < 3.02) continue;
    const action = !dark && contrast(base, page) < 3 ? mix(base, solid, 0.7) : solid;
    // Check both the normal state and shadcn's hover:bg-primary/80.
    const hover = mix(action, page, 0.8);
    const text = [white, plum, "#0c0810"].find(
      (candidate) => Math.min(contrast(candidate, action), contrast(candidate, hover)) >= 4.6
    );
    if (!text) continue;
    return {
      "--fruit": base,
      "--fruit-accent-tint": `${accentPercent}%`,
      "--fruit-on-base": checkColor(base),
      "--fruit-ink": ink,
      "--fruit-action": action,
      "--fruit-on-action": text,
      "--fruit-solid": chart ?? (dark ? base : solid),
      "--fruit-edge": contrast(base, accent) >= 3.1 ? base : mix(solid, ink, 0.74),
    };
  }
  throw new Error("Missing accessible shade for " + base);
}

function profilePalette(color: ProfileColor) {
  const key = paletteKeyFor(color);
  const { day: base, night, ink, pair } = key ? fruitPalette[key] : legacySlate;
  const isPlum = key === "plum";
  const day = isPlum ? lightPlum : base;
  const detail = key === "green" || key === "lime" ? greens[key] : undefined;
  const lightChart = isPlum ? "#704080" : detail?.light.chart;
  return {
    light: {
      ...scale(day, isPlum ? day : ink, false, isPlum ? 12 : 16, lightChart),
      "--fruit-pair": pair.light,
      "--fruit-symbol": key === "lime" ? mix(day, ink, 0.7) : day,
    },
    dark: {
      ...scale(night, mix(night, white, 0.82), true, 18, detail?.dark.chart),
      "--fruit-pair": pair.dark,
      "--fruit-symbol": isPlum ? "var(--lime)" : night,
    },
  };
}

// A single, static stylesheet covers the server render, live previews and
// portaled menus. Other avatars, tags and swatches use their own local scale.
export default plugin(({ addBase }) => {
  // Scope tag tokens locally so custom colors never inherit the profile's tag.
  for (const [key, { light, dark }] of Object.entries(greens)) {
    const tag = `[data-palette="${key}"]:not([data-color-sample])`;
    addBase({
      [tag]: {
        "--tag-dot": `light-dark(${light.dot}, ${dark.dot})`,
        "--tag-text": `light-dark(${light.text}, ${dark.text})`,
        "--tag-edge": `light-dark(${light.edge}, ${dark.edge})`,
        "--tag-tint": `${light.tint}%`,
      },
      [`.dark ${tag}`]: { "--tag-tint": `${dark.tint}%` },
    });
  }
  for (const color of profileColors) {
    const { light, dark } = profilePalette(color);
    const profile = `:has([data-profile-color="${color}"])`;
    const local = `:is([data-profile-swatch="${color}"], [data-palette="${paletteKeyFor(color) ?? "slate"}"])`;
    addBase({
      [`:root${profile}, ${local}`]: light,
      [`:root.dark${profile}, .dark ${local}`]: dark,
    });
  }
});
