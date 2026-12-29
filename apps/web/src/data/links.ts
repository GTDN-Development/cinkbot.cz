export const site = "https://cinkbot.cz";

export const externalLink = {
  target: "_blank",
  rel: "noopener noreferrer",
  "aria-description": "Otevře se v nové kartě",
} as const;

export function isExternal(href: string) {
  const url = new URL(href, site);
  return (url.protocol === "https:" || url.protocol === "http:") && url.origin !== site;
}
