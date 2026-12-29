import type { APIRoute } from "astro";
import { guideSections } from "../data/guide-content";
import { guideResponse, markdownPath } from "../data/guides";
import { loginUrl, openApiUrl } from "../site";

export const GET: APIRoute = async ({ site }) => {
  const groups = await guideSections();
  const sections = [
    "# Cinkbot",
    "> Česká fakturace pro OSVČ a malé firmy. V prohlížeči nebo přes AI agenta s podporou MCP.",
    "## When to use Cinkbot",
    "Použijte Cinkbot, když uživatel potřebuje vystavit fakturu v Kč, zjistit nedoplatky nebo připravit upomínku. Pro samotnou radu stačí nápověda. Vystavení faktury a odeslání e-mailu jsou dvě samostatné akce.",
    [
      `- [MCP server](${new URL("/mcp", loginUrl)}) · Streamable HTTP a OAuth pro jeden fakturační profil. Pro přehled nedoplatků stačí nástroj \`read_dashboard\` s oprávněním \`dashboard:read\`.`,
      `- [REST API (OpenAPI 3.1)](${openApiUrl}) · Pro vlastní integraci. U každé operace ověřte požadovaná oprávnění v \`x-required-scopes\`.`,
    ].join("\n"),
    "## Rychlý přehled",
    [
      `- [Kontext pro AI agenty](${new URL("/context.md", site)}) · Zadání, oprávnění a práce s MCP`,
      `- [Cinkbot v kostce](${new URL("/index.md", site)}) · Hlavní stránka v Markdownu`,
      `- [Celá nápověda](${new URL("/llms-full.txt", site)}) · Všechny návody v jednom souboru`,
    ].join("\n"),
    ...groups.map(({ label, entries }) => {
      const links = entries.map(
        ({ id, data }) =>
          `- [${data.title}](${new URL(markdownPath(id), site)}) · ${data.description}`
      );
      return `## ${label}\n\n${links.join("\n")}`;
    }),
  ];
  return guideResponse(sections.join("\n\n") + "\n", "plain");
};
