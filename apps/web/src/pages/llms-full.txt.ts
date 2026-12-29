import type { APIRoute } from "astro";
import { guideMarkdown, guideSections } from "../data/guide-content";
import { guideResponse } from "../data/guides";

export const GET: APIRoute = async ({ site }) => {
  const sections = await guideSections();
  const articles = sections.flatMap(({ entries }) =>
    entries.map((entry) => guideMarkdown(entry, site, "full"))
  );
  return guideResponse(articles.join("\n\n---\n\n") + "\n", "plain");
};
