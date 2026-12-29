import { apiSpec, externalLink, hosted, isExternal } from "./data/links";

const appOrigin = new URL(
  import.meta.env.PUBLIC_APP_URL || (import.meta.env.DEV ? "http://127.0.0.1:5174" : hosted)
).origin;

export const loginUrl = new URL("/", appOrigin).href;
export const registerUrl = new URL("/registrace", appOrigin).href;
export const openApiUrl = apiSpec(appOrigin);
export const isPreview = import.meta.env.DEV || process.env.VERCEL_ENV === "preview";

export function robotsFor(path: string) {
  if (isPreview) return "noindex, nofollow";
  if (path === "/znacka" || path === "/404") return "noindex, follow";
  return "index, follow, max-image-preview:large";
}

// Markdown files are usable on their own. Point app links and MCP examples at this installation.
export function withAppOrigin(content: string) {
  return content.replaceAll(hosted + "/", () => appOrigin + "/");
}

// Deployments without a public repository can omit the source links.
export const repositoryUrl =
  import.meta.env.PUBLIC_REPOSITORY_URL?.trim().replace(/\/+$/, "") || undefined;
export { externalLink };

// Account actions still open in a new tab, without an external-link icon.
export function linkAttributes(href: string) {
  if (!isExternal(href)) return {};
  return href === loginUrl || href === registerUrl
    ? { ...externalLink, "data-account-link": "" }
    : externalLink;
}
