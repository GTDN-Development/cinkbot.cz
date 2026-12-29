import type { CollectionEntry } from "astro:content";
import type { APIRoute } from "astro";
import { guideMarkdown, guideSections } from "../../data/guide-content";
import { guideResponse, markdownArticle } from "../../data/guides";

export async function getStaticPaths() {
  const sections = await guideSections();
  return sections.flatMap(({ entries }) =>
    entries.map((entry) => ({
      params: { article: markdownArticle(entry.id) },
      props: { entry },
    }))
  );
}

export const GET: APIRoute<{ entry: CollectionEntry<"docs"> }> = ({ props: { entry }, site }) => {
  return guideResponse(guideMarkdown(entry, site, "article") + "\n", "markdown");
};
