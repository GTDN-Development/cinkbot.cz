import type { APIRoute } from "astro";
import { isPreview } from "../site";

export const GET: APIRoute = ({ site }) => {
  const rules = isPreview
    ? "Disallow: /"
    : `Allow: /\n\nSitemap: ${new URL("/sitemap-index.xml", site)}`;

  return new Response(`User-agent: *\n${rules}\n`, {
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
};
