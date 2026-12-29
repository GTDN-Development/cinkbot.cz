// @ts-check
export const site = "https://cinkbot.cz";
export const hosted = "https://app.cinkbot.cz";

/** @param {string} [origin] */
export function apiSpec(origin) {
  return new URL("/api/v1/openapi.json", origin || hosted).href;
}

export const externalLink = {
  target: "_blank",
  rel: "noopener noreferrer",
  "aria-description": "Otevře se v nové kartě",
};

/** @param {string} href */
export function isExternal(href) {
  const url = new URL(href, site);
  return (url.protocol === "https:" || url.protocol === "http:") && url.origin !== site;
}
