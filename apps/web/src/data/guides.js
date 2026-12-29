// @ts-check
// Shared by Astro and Vercel's Node middleware, which loads plain JavaScript at runtime.
export const guides = [
  { label: "Začínáme", items: ["docs/prvni-faktura", "docs/nastaveni", "docs/ucet"] },
  {
    label: "Fakturace",
    items: [
      "docs/faktury",
      "docs/vzhled-faktur",
      "docs/pravidelne-faktury",
      "docs/uhrady-a-upominky",
    ],
  },
  {
    label: "Práce s aplikací",
    items: ["docs/kontakty-a-cenik", "docs/tym-a-pristupy", "docs/ucetni"],
  },
  { label: "AI agenti", items: ["docs/agenti", "docs/pripojeni", "docs/opravneni"] },
  { label: "Open source", items: ["docs/vlastni-instalace", "docs/licence"] },
];

/** @param {string} id */
export function markdownArticle(id) {
  return id === "docs" ? "index" : id.slice("docs/".length);
}

/** @param {string} id */
export function markdownPath(id) {
  return `/docs/${markdownArticle(id)}.md`;
}

// Static hosts can drop the charset. The UTF-8 signature keeps Czech readable in a browser.
/**
 * @param {string} text
 * @param {"plain" | "markdown"} type
 */
export function guideResponse(text, type) {
  return new Response("\uFEFF" + text, {
    headers: { "Content-Type": `text/${type}; charset=utf-8` },
  });
}
