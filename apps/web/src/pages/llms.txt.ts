import { getCollection } from "astro:content";
import type { APIRoute } from "astro";
import { guideResponse, guides, markdownPath } from "../data/guides";

export const GET: APIRoute = async ({ site }) => {
  const entries = await getCollection("docs", ({ data }) => !data.draft);
  const byId = new Map(entries.map(({ id, data }) => [id, data]));
  const item = (id: string) => {
    const guide = byId.get(id);
    if (!guide) throw new Error(`Missing guide: ${id}`);
    return `- [${guide.title}](${new URL(markdownPath(id), site)}): ${guide.description}`;
  };
  const sections = [
    "# Cinkbot",
    "> Česká fakturace pro OSVČ a malé firmy. V prohlížeči nebo přes AI agenta s podporou MCP.",
    "## Nápověda\n\n" + item("docs"),
    ...guides.map(({ label, items }) => `## ${label}\n\n${items.map(item).join("\n")}`),
  ];
  return guideResponse(sections.join("\n\n") + "\n", "plain");
};
