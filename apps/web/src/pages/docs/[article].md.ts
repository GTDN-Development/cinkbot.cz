import { getCollection, type CollectionEntry } from "astro:content";
import type { APIRoute } from "astro";
import { guideResponse } from "../../data/guides";
import { repositoryUrl, withAppOrigin } from "../../site";

export async function getStaticPaths() {
  const entries = await getCollection("docs", ({ data }) => !data.draft);
  return entries.map((entry) => ({
    params: { article: entry.id === "docs" ? "index" : entry.id.slice("docs/".length) },
    props: { entry },
  }));
}

export const GET: APIRoute<{ entry: CollectionEntry<"docs"> }> = ({ props: { entry }, site }) => {
  const body = withAppOrigin(entry.body!.trim()).replace(
    /\]\((\/[^)]*)\)/g,
    (_, href) => `](${new URL(href, site)})`
  );
  const install =
    entry.id === "docs/vlastni-instalace" && repositoryUrl
      ? `[Zdrojový kód](${repositoryUrl}) · [Podrobný návod pro správce](${repositoryUrl}/blob/main/docs/self-hosting.md)\n\n`
      : "";
  return guideResponse(`# ${entry.data.title}\n\n${install}${body}\n`, "markdown");
};
