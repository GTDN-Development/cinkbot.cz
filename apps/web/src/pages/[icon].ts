import { readFile } from "node:fs/promises";
import type { APIRoute } from "astro";

// Keep the conventional public URLs for bookmarks and devices that request icons directly.
export function getStaticPaths() {
  return [
    ["favicon.ico", "image/x-icon"],
    ["favicon.svg", "image/svg+xml"],
    ["apple-touch-icon.png", "image/png"],
  ].map(([icon, contentType]) => ({ params: { icon }, props: { contentType } }));
}

export const GET: APIRoute = async ({ params, props }) => {
  const url = new URL(import.meta.resolve(`@cinkbot/ui/brand/${params.icon}`));
  return new Response(new Uint8Array(await readFile(url)), {
    headers: { "Content-Type": props.contentType },
  });
};
