import { readFile, writeFile } from "node:fs/promises";
import { parse, TEXT_NODE } from "ultrahtml";
import { querySelector, querySelectorAll } from "ultrahtml/selector";

// Keep the public site's copy in Astro. Include every FAQ and example, even when collapsed.
function markdown(doc, site) {
  const links = new Set();
  function render(node) {
    if (node.type === TEXT_NODE) return node.value;
    const { name, attributes: attrs = {}, children = [], parent } = node;
    if (attrs["aria-hidden"] === "true" || attrs.class?.split(" ").includes("sr-only")) return "";
    if (["svg", "script", "style", "dialog", "button", "picture", "img"].includes(name)) return "";
    const content = children.map(render).join("");
    const line = content.replace(/\s+/g, " ").trim();
    if (name === "br") return " ";
    if (name === "code") return `\`${line}\``;
    if (name === "a") {
      if (!line || !attrs.href || attrs.href.startsWith("#")) return "";
      links.add(attrs.href);
      const link = `[${line}](${new URL(attrs.href, site)})`;
      if (parent.name === "p") return link;
      if (attrs["data-client"]) return `- ${link}\n`;
      return `\n\n${link}\n\n`;
    }
    if (name === "figcaption") return `- ${line}\n`;
    if (name === "dt") return `- ${line} `;
    if (name === "dd") return `${line}\n`;
    if (name === "p") return `\n\n${line}\n\n`;
    if (name === "summary")
      return `\n\n${parent.attributes["data-menu"] !== undefined ? "##" : "###"} ${line}\n\n`;
    if (name === "label") return `\n\n### ${line}\n\n`;
    if (/^h[1-3]$/.test(name)) return `\n\n${"#".repeat(Number(name[1]))} ${line}\n\n`;
    return content;
  }

  const body = render(querySelector(doc, "main"));
  const resources = [
    ...querySelectorAll(doc, 'header a[data-slot="button"]'),
    ...querySelectorAll(doc, 'footer a[href="/docs"]'),
  ]
    .filter(({ attributes: { href } }) => href !== "/" && !links.has(href))
    .map((node) => render(node).trim());
  resources.push(`[llms.txt](${new URL("/llms.txt", site)})`);
  return `${body}\n\n## Odkazy\n\n- ${resources.join("\n- ")}`
    .replaceAll("&nbsp;", " ")
    .replaceAll("&amp;", "&")
    .replace(/[ \t]*\n[ \t]*/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export async function writePublicMarkdown(dir, site) {
  for (const page of ["index", "cookies", "kontakt", "soukromi", "znacka"]) {
    const source = new URL(page === "index" ? "index.html" : `${page}/index.html`, dir);
    const doc = parse(await readFile(source, "utf8"));
    await writeFile(new URL(`${page}.md`, dir), `\uFEFF${markdown(doc, site)}\n`);
  }
}
