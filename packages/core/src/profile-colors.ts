// Shared by the settings picker and server validation. Invoice colors are independent.
export const profileColors = [
  "default",
  "blue",
  "teal",
  "green",
  "amber",
  "rose",
  "violet",
] as const;
export type ProfileColor = (typeof profileColors)[number];
