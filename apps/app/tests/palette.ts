import { fruitPalette, paletteKeys } from "@cinkbot/core/profile-colors";
import { expect, type Locator } from "@playwright/test";

export const lightPlum = "rgb(53, 31, 63)";

// Verify the actual rendered fills, including order and local CSS overrides.
export async function expectSwatches(group: Locator, scheme: "light" | "dark") {
  const samples = group.locator("[data-palette]");
  await expect(samples).toHaveCount(paletteKeys.length);
  const expected = paletteKeys.map((key) => {
    if (key === "plum" && scheme === "light") return [key, lightPlum];
    const hex = fruitPalette[key][scheme === "light" ? "day" : "night"];
    const rgb = [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16));
    return [key, "rgb(" + rgb.join(", ") + ")"];
  });
  const fills = await samples.evaluateAll((nodes) =>
    nodes.map((el) => [el.getAttribute("data-palette"), getComputedStyle(el).backgroundColor])
  );
  expect(fills).toEqual(expected);
}
