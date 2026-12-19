import type { Page } from "@playwright/test";

// Navigation uses the public slug. API calls and WebMCP still use the organization ID.
export async function currentProfile(page: Page) {
  const id = await page.locator("#main[data-profile-id]").getAttribute("data-profile-id");
  const slug = /^\/p\/([a-z0-9-]+)(?=\/|$)/.exec(new URL(page.url()).pathname)?.[1];
  if (!id || !slug) throw new Error("Missing billing profile on " + page.url());
  return { id, slug, path: "/p/" + slug };
}
