import { getCollection, type CollectionEntry } from "astro:content";
import { repositoryUrl, withAppOrigin } from "../site";
import { guides, markdownPath } from "./guides";

type Guide = CollectionEntry<"docs">;

export async function guideSections() {
  const entries = await getCollection("docs", ({ data }) => !data.draft);
  const byId = new Map(entries.map((entry) => [entry.id, entry]));
  return [{ label: "Nápověda", items: ["docs"] }, ...guides].map(({ label, items }) => ({
    label,
    entries: items.map((id) => {
      const guide = byId.get(id);
      if (!guide) throw new Error(`Missing guide: ${id}`);
      return guide;
    }),
  }));
}

export function guideMarkdown(entry: Guide, site: URL | undefined, format: "article" | "full") {
  const page = new URL(`/${entry.id}`, site);
  const body = withAppOrigin(entry.body!.trim()).replace(
    /\]\(([/#][^)]*)\)/g,
    (link, href: string) => {
      // Local fragments only refer to the right article when it is read on its own.
      if (format === "article" && href.startsWith("#")) return link;
      return `](${new URL(href, page)})`;
    }
  );
  const install =
    entry.id === "docs/vlastni-instalace" && repositoryUrl
      ? `[Zdrojový kód](${repositoryUrl}) · [Podrobný návod pro správce](${repositoryUrl}/blob/main/docs/self-hosting.md)`
      : "";
  const source =
    format === "full"
      ? `[Zdroj](${page}) · [Markdown](${new URL(markdownPath(entry.id), site)})`
      : "";
  return [`# ${entry.data.title}`, source, install, body].filter(Boolean).join("\n\n");
}
