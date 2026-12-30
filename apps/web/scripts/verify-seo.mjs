import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { test } from "node:test";
import { unzipSync } from "fflate";
import sharp from "sharp";
import { parse, TEXT_NODE } from "ultrahtml";
import { querySelectorAll } from "ultrahtml/selector";
import middleware from "../middleware.js";
import { socialImage } from "../src/data/brand.ts";

const origin = "https://cinkbot.cz";
const dist = new URL("../dist/", import.meta.url);
const read = (file) => readFile(new URL(file, dist), "utf8");
function text(node) {
  if (node.name === "br") return " ";
  if (node.type === TEXT_NODE) return node.value.replaceAll("&nbsp;", " ");
  return node.children?.map(text).join("") ?? "";
}
const line = (node) => text(node).trim().replace(/\s+/g, " ");

const pages = new Map();
const files = new Set(
  (await readdir(dist, { recursive: true })).map((file) => file.replaceAll("\\", "/"))
);
for (const file of files) {
  if (!file.endsWith(".html")) continue;
  const path = "/" + file.replace(/(?:^|\/)index\.html$|\.html$/, "");
  pages.set(path, parse(await read(file)));
}
const articles = [...pages.keys()].filter((path) => path.startsWith("/docs/"));
const guides = ["/docs", ...articles];
const textPages = ["/cookies", "/kontakt", "/soukromi"];
const indexable = ["/", ...textPages, ...guides];
const variants = new Map([
  ["/", "/index.md"],
  ["/docs", "/docs/index.md"],
  ...[...textPages, "/znacka", ...articles].map((path) => [path, path + ".md"]),
]);

for (const [path, name] of [
  ["/", "sdileni.png"],
  ["/znacka", "sdileni-znacka.png"],
  ...textPages.map((path) => [path, "sdileni.png"]),
]) {
  test(`Link preview for ${path}`, async () => {
    const doc = pages.get(path);
    function one(selector) {
      const matches = querySelectorAll(doc, selector);
      assert.equal(matches.length, 1, selector);
      return matches[0];
    }
    one("main#obsah");
    one("h1");
    for (const href of [...textPages, "/znacka"]) {
      one(`footer a[href="${href}"]`);
    }
    const meta = (key) =>
      one(`meta[${key.startsWith("og:") ? "property" : "name"}="${key}"]`).attributes.content;
    const url = origin + path;
    const image = "znacka/" + name;
    assert.equal(one('link[rel="canonical"]').attributes.href, url);
    assert.equal(meta("og:url"), url);
    assert.equal(meta("twitter:card"), "summary_large_image");
    if (path === "/") {
      assert.match(meta("og:title"), /^Cinkbot .*fakturace zdarma pro OSVČ a malé firmy/);
      assert.match(meta("og:image:alt"), /Faktury zdarma\. S AI i bez ní\./);
      assert.match(meta("og:description"), /QR kódem/);
    } else {
      assert.equal(meta("og:title"), one("title").children[0].value);
      assert.equal(meta("og:description"), meta("description"));
    }
    const preview = new URL(meta("og:image"));
    assert.equal(preview.origin + preview.pathname, origin + "/" + image);
    assert.equal(meta("og:image:type"), "image/png");
    assert.ok(meta("og:image:alt").trim());
    for (const key of ["title", "description", "image", "image:alt"]) {
      assert.equal(meta("twitter:" + key), meta("og:" + key));
    }

    const graph = JSON.parse(one('script[type="application/ld+json"]').children[0].value)["@graph"];
    const page = graph.find((item) => item["@type"] === "WebPage");
    assert.equal(page.url, url);
    assert.equal(page.image, meta("og:image"));
    assert.equal(page.mainEntity?.["@type"], path === "/" ? "WebApplication" : undefined);

    const png = await readFile(new URL(image, dist));
    const { format, width, height } = await sharp(png).metadata();
    assert.deepEqual([format, width, height], ["png", 1200, 630]);
    assert.equal(meta("og:image:width"), String(width));
    assert.equal(meta("og:image:height"), String(height));
    const kit = unzipSync(await readFile(new URL("znacka/cinkbot.zip", dist)));
    assert.deepEqual(Buffer.from(kit["Cinkbot/" + name]), png);
  });
}

test("The website and guides share one versioned image and its accessible description", () => {
  const image = new URL(socialImage.image, origin);
  assert.ok(image.searchParams.get("v"));
  for (const path of indexable) {
    const doc = pages.get(path);
    for (const [selector, value] of [
      ['meta[property="og:image"]', image.href],
      ['meta[property="og:image:alt"]', socialImage.imageAlt],
      ['meta[name="twitter:image"]', image.href],
      ['meta[name="twitter:image:alt"]', socialImage.imageAlt],
    ]) {
      const tags = querySelectorAll(doc, selector);
      assert.deepEqual(
        tags.map((tag) => tag.attributes.content),
        [value],
        path + " " + selector
      );
    }
  }
});

test("The brand kit includes the GitHub social preview", async () => {
  const file = "sdileni-github.png";
  const png = await readFile(new URL("znacka/" + file, dist));
  const { format, width, height } = await sharp(png).metadata();
  assert.deepEqual([format, width, height], ["png", 1280, 640]);
  assert.ok(png.length < 1_000_000);
  const kit = unzipSync(await readFile(new URL("znacka/cinkbot.zip", dist)));
  assert.deepEqual(Buffer.from(kit["Cinkbot/" + file]), png);
});

test("The brand kit includes the code license and separate artwork rules", async () => {
  const kit = unzipSync(await readFile(new URL("znacka/cinkbot.zip", dist)));
  for (const file of ["BRAND.md", "LICENSE"]) {
    const source = await readFile(new URL(`../../../${file}`, import.meta.url));
    assert.deepEqual(Buffer.from(kit[`Cinkbot/${file}`]), source);
    assert.deepEqual(await readFile(new URL(`znacka/${file}`, dist)), source);
  }
  const brand = pages.get("/znacka");
  assert.equal(querySelectorAll(brand, "section#pravidla").length, 1);
});

test("Homepage search content and navigation", async () => {
  const doc = pages.get("/");
  const heading = line(querySelectorAll(doc, "h1")[0]);
  assert.match(heading, /fakturu/i);
  assert.match(heading, /agent/i);
  assert.match(text(querySelectorAll(doc, "title")[0]), /Fakturace online zdarma .*OSVČ.*Cinkbot/);
  assert.match(querySelectorAll(doc, 'meta[name="description"]')[0].attributes.content, /MCP/);

  const graph = JSON.parse(
    querySelectorAll(doc, 'script[type="application/ld+json"]')[0].children[0].value
  )["@graph"];
  const app = graph.find((item) => item["@type"] === "WebPage").mainEntity;
  const { src, alt } = querySelectorAll(doc, "picture img")[0].attributes;
  assert.ok(alt.trim());
  assert.equal(app.screenshot, new URL(src, origin).href);
  const mobile = querySelectorAll(doc, "picture source")[0].attributes.srcset;
  assert.notEqual(src, mobile);
  for (const path of [src, mobile]) {
    const { format } = await sharp(await readFile(new URL(path.slice(1), dist))).metadata();
    assert.equal(format, "webp");
  }

  const links = querySelectorAll(doc, "header a");
  const href = (name) => links.find((a) => text(a).trim() === name)?.attributes.href;
  const login = new URL(href("Přihlásit se"));
  assert.equal(href("Nápověda"), "/docs");
  assert.equal(login.pathname, "/");
  const registration = new URL("/registrace", login).href;
  assert.equal(href("Registrovat se"), registration);
  assert.notEqual(login.origin, origin);
  const github = href("GitHub");
  if ("PUBLIC_REPOSITORY_URL" in process.env) {
    assert.equal(github, process.env.PUBLIC_REPOSITORY_URL.trim().replace(/\/+$/, "") || undefined);
  }
  assert.equal(app.sameAs, github);
  assert.equal(app.license, github && `${github}/blob/main/LICENSE`);
  const main = querySelectorAll(doc, "main")[0];
  const actions = querySelectorAll(main, 'a[data-slot="button"]');
  assert.deepEqual(
    actions.map((a) => a.attributes.href),
    github ? [registration, github, registration] : [registration, registration]
  );
  assert.equal(text(main).includes("open source"), !!github);
  assert.match(text(main), /Vystavit\. Poslat\. Cink!/);
  if (github) {
    assert.match(text(actions[1]), /Zdroják\? Poslužte si\./);
    assert.ok(actions[1].loc[0].start < querySelectorAll(main, "picture")[0].loc[0].start);
  }
  const markdown = await read("index.md");
  const sourceCard = querySelectorAll(main, "#funkce #open-source");
  assert.equal(sourceCard.length, github ? 1 : 0);
  if (github) {
    const links = querySelectorAll(sourceCard[0], "a[href]").map((a) => a.attributes.href);
    assert.ok(links.includes(github));
    assert.ok(links.includes("/docs/vlastni-instalace"));
    assert.ok(markdown.includes(line(querySelectorAll(sourceCard[0], "h2")[0])));
  }
  for (const url of [login.href, registration, github, origin + "/vzor-faktury.pdf"].filter(
    Boolean
  )) {
    assert.ok(markdown.includes(`](${url})`), url);
  }
  const questions = querySelectorAll(doc, "#otazky details");
  assert.equal(questions.length, github ? 6 : 5);
  for (const question of questions) {
    assert.ok(markdown.includes("### " + line(querySelectorAll(question, "summary")[0])));
    assert.ok(querySelectorAll(question, 'a[href^="/docs/"]').length);
  }
  assert.equal(querySelectorAll(doc, '#otazky a[href="/docs/licence"]').length, github ? 1 : 0);
  assert.equal(querySelectorAll(doc, "dialog#prehled button[aria-label]").length, 1);
  assert.equal(querySelectorAll(doc, 'main a[href="/vzor-faktury.pdf"]').length, 1);
  const sample = await readFile(new URL("vzor-faktury.pdf", dist));
  assert.equal(sample.toString("ascii", 0, 5), "%PDF-");
});

test("Feature guides and help after the FAQ are available in HTML and Markdown", async () => {
  const doc = pages.get("/");
  const markdown = await read("index.md");
  const questions = querySelectorAll(doc, "#otazky details");
  for (const href of ["/docs", "/kontakt"]) {
    const [link] = querySelectorAll(doc, `#otazky a[href="${href}"]`);
    assert.ok(link && link.loc[0].start > questions.at(-1).loc[1].end, href);
    assert.ok(markdown.includes(`](${origin}${href})`), href);
  }
  const guides = querySelectorAll(doc, '#funkce a[href^="/docs/"]').map((a) => a.attributes.href);
  for (const href of ["/docs/pravidelne-faktury", "/docs/uhrady-a-upominky", "/docs/ucetni"]) {
    assert.ok(guides.includes(href), href);
  }
  for (const href of guides) {
    assert.ok(markdown.includes(`](${new URL(href, origin)})`), href);
  }
});

test("Guide links use the same app origin in HTML and Markdown", async () => {
  const homepage = pages.get("/");
  const login = querySelectorAll(homepage, 'header a[data-slot="button"]')[0].attributes.href;
  for (const [guide, path] of [
    ["prvni-faktura", "/registrace"],
    ["ucet", "/"],
    ["ucet", "/zapomenute-heslo"],
  ]) {
    const url = new URL(path, login).href;
    const article = pages.get(`/docs/${guide}`);
    assert.ok(querySelectorAll(article, `main a[href="${url}"]`).length, url);
    assert.ok((await read(`docs/${guide}.md`)).includes(`](${url})`), url);
  }
});

test("Agent examples, setup guides and local navigation", async () => {
  const doc = pages.get("/");
  const ids = querySelectorAll(doc, "[id]").map((node) => node.attributes.id);
  assert.equal(new Set(ids).size, ids.length, "IDs are unique");
  for (const { attributes } of querySelectorAll(doc, 'a[href^="#"]')) {
    assert.ok(ids.includes(attributes.href.slice(1)), attributes.href);
  }
  const endpoint = new URL(
    "/mcp",
    querySelectorAll(doc, 'header a[data-slot="button"]')[0].attributes.href
  ).href;
  const markdown = await read("index.md");
  const clients = querySelectorAll(doc, "#vyber-agenta a[data-client]");
  const guide = pages.get("/docs/pripojeni");
  const source = await read("docs/pripojeni.md");
  assert.deepEqual(
    clients.map((link) => link.attributes["data-client"]),
    ["ChatGPT", "Claude", "Grok Bot", "Cursor", "Codex"]
  );
  for (const link of clients) {
    const name = link.attributes["data-client"];
    const icon = querySelectorAll(link, "use")[0].attributes.href;
    assert.ok(ids.includes(icon.slice(1)), `Missing icon for ${name}`);
    const url = new URL(link.attributes.href, origin);
    assert.equal(url.pathname, "/docs/pripojeni");
    assert.ok(markdown.includes(`](${url})`), name);
    const title = querySelectorAll(guide, `h2${url.hash}`)[0];
    assert.ok(title && text(title).startsWith(name), `Missing guide for ${name}`);
    const section = source.split(`## ${name}\n`)[1].split("\n## ")[0];
    assert.ok(section.includes(endpoint), `Missing endpoint for ${name}`);
    assert.match(section, /\]\(https:\/\//);
  }
  assert.equal(
    querySelectorAll(guide, "main pre").filter((el) => text(el).includes(endpoint)).length,
    clients.length
  );
  const examples = querySelectorAll(doc, '#agenti input[type="radio"]');
  assert.equal(examples.length, 3);
  for (const { attributes } of examples) {
    const id = attributes["aria-describedby"];
    assert.ok(ids.includes(id));
    const example = querySelectorAll(doc, `#${id} p`);
    assert.equal(example.length, 2, id);
    for (const paragraph of example) {
      assert.ok(markdown.includes(line(paragraph)), id);
    }
    assert.equal(querySelectorAll(doc, `label[for="${attributes.id}"]`).length, 1);
  }
});

test("Every public page advertises matching standalone Markdown", async () => {
  for (const [page, path] of variants) {
    const doc = pages.get(page);
    const title = line(querySelectorAll(doc, "h1")[0]);
    const alternate = querySelectorAll(doc, 'link[type="text/markdown"]');
    assert.equal(alternate.length, 1, page);
    assert.equal(alternate[0].attributes.rel, "alternate", page);
    assert.equal(alternate[0].attributes.href, path, page);
    assert.equal(
      querySelectorAll(doc, 'link[rel="describedby"]')[0].attributes.href,
      "/llms.txt",
      page
    );
    const markdown = await read(path.slice(1));
    assert.ok(markdown.startsWith(`\uFEFF# ${title}\n\n`), path);
    assert.doesNotMatch(markdown, /\]\(\//, `Relative link in ${path}`);
  }
});

test("The help index and guides link to each section in both tables of contents", () => {
  for (const page of guides) {
    const doc = pages.get(page);
    const sections = querySelectorAll(doc, "main h2[id]");
    assert.ok(sections.length, page);
    for (const toc of ["starlight-toc", "mobile-starlight-toc"]) {
      const links = querySelectorAll(doc, `${toc} a[href]`).map((a) => a.attributes.href);
      for (const { attributes } of sections) {
        assert.ok(links.includes(`#${attributes.id}`), `${page} ${toc} #${attributes.id}`);
      }
    }
  }
});

test("Starlight guides can be copied, opened, searched and read in bulk", async () => {
  const index = await read("llms.txt");
  const full = await read("llms-full.txt");
  const context = await read("context.md");
  assert.ok(index.startsWith("\uFEFF# Cinkbot\n"));
  assert.ok(full.startsWith("\uFEFF# "));
  assert.ok(context.startsWith("\uFEFF# Cinkbot"));
  const login = querySelectorAll(pages.get("/"), 'header a[data-slot="button"]')[0].attributes.href;
  assert.ok(context.includes(new URL("/mcp", login).href));
  const spec = new URL("/api/v1/openapi.json", login).href;
  assert.ok(index.includes(`](${spec})`) && full.includes(`](${spec})`));
  assert.match(index, /^## When to use Cinkbot$/m);
  for (const [page, doc] of pages) {
    assert.equal(querySelectorAll(doc, 'link[rel="service-desc"]')[0].attributes.href, spec, page);
  }
  for (const path of ["/context.md", "/llms.txt", "/llms-full.txt"]) {
    assert.ok(querySelectorAll(pages.get("/docs"), `main a[href="${path}"]`).length, path);
  }
  for (const path of ["/context.md", "/index.md", "/llms-full.txt"]) {
    assert.ok(index.includes(`](${origin}${path})`), path);
  }
  for (const content of [context, full]) assert.doesNotMatch(content, /\]\([/#]/);
  for (const page of guides) {
    const doc = pages.get(page);
    const path = variants.get(page);
    assert.equal(querySelectorAll(doc, 'html[lang="cs"]').length, 1);
    assert.equal(querySelectorAll(doc, 'link[rel="canonical"]')[0].attributes.href, origin + page);
    assert.equal(querySelectorAll(doc, "button.guide-copy").length, 1, page);
    const link = querySelectorAll(doc, "a.guide-markdown")[0].attributes;
    assert.equal(link.type, "text/markdown");
    assert.equal(link.href, path);
    const title = line(querySelectorAll(doc, "h1")[0]);
    assert.ok(index.includes(`[${title}](${origin}${path})`), path);
    const source = `[Zdroj](${origin}${page}) · [Markdown](${origin}${path})`;
    const article = await read(path.slice(1));
    const body = article
      .slice(article.indexOf("\n\n"))
      .trim()
      .replace(/\]\((#[^)]+)\)/g, (_, hash) => `](${new URL(hash, origin + page)})`);
    assert.ok(full.includes(`# ${title}\n\n${source}\n\n${body}`), path);
  }
  const search = JSON.parse(await read("pagefind/pagefind-entry.json"));
  assert.equal(search.languages.cs.page_count, guides.length);
});

test("Contact links stay on the Cinkbot website and in its Markdown", async () => {
  assert.equal(line(querySelectorAll(pages.get("/kontakt"), "h1")[0]), "Kontakt");
  const mailto = "mailto:info@cinkbot.cz";
  assert.equal(querySelectorAll(pages.get("/kontakt"), `main a[href="${mailto}"]`).length, 1);
  assert.ok((await read("kontakt.md")).includes(`](${mailto})`));
  for (const page of ["/", "/soukromi", "/znacka", "/docs"]) {
    assert.ok(querySelectorAll(pages.get(page), 'main a[href="/kontakt"]').length, page);
    const markdown = await read(variants.get(page).slice(1));
    assert.ok(markdown.includes(`](${origin}/kontakt)`), page);
  }
});

test("Internal links, sign-in and registration stay in the current tab", () => {
  const login = querySelectorAll(pages.get("/"), 'header a[data-slot="button"]')[0].attributes.href;
  const accountLinks = [login, new URL("/registrace", login).href];
  for (const [page, doc] of pages) {
    for (const { attributes } of querySelectorAll(doc, "a[href]")) {
      const url = new URL(attributes.href, origin + page);
      const { pathname, hash } = url;
      if (accountLinks.includes(url.href)) {
        assert.equal(attributes.target, undefined, `${page} → ${url}`);
        assert.equal(attributes["aria-description"], undefined, `${page} → ${url}`);
        continue;
      }
      if (url.origin !== origin) {
        if (!["http:", "https:"].includes(url.protocol)) continue;
        if (url.hostname.replace(/^www\./, "") === "gtdn.online") {
          assert.doesNotMatch(pathname, /^\/kontakt(?:\/|$)/, page);
        }
        const rel = attributes.rel?.split(/\s+/) ?? [];
        assert.equal(attributes.target, "_blank", `${page} → ${url}`);
        assert.ok(rel.includes("noopener") && rel.includes("noreferrer"), `${page} → ${url}`);
        continue;
      }
      assert.notEqual(attributes.target, "_blank", `${page} → ${url}`);
      const target = pages.get(pathname);
      if (!target) {
        assert.ok(files.has(pathname.slice(1)), `${page} links to ${pathname}`);
        continue;
      }
      if (hash) {
        const id = decodeURIComponent(hash.slice(1));
        assert.ok(
          querySelectorAll(target, `[id="${id}"]`).length,
          `${page} links to ${pathname}${hash}`
        );
      }
    }
  }
});

test("Robots allow public content only on production builds", async () => {
  const preview = process.env.VERCEL_ENV === "preview";
  const rules = preview ? "Disallow: /" : `Allow: /\n\nSitemap: ${origin}/sitemap-index.xml`;
  assert.equal((await read("robots.txt")).trim(), `User-agent: *\n${rules}`);
  for (const [page, doc] of pages) {
    const expected = preview
      ? "noindex, nofollow"
      : indexable.includes(page)
        ? "index, follow, max-image-preview:large"
        : "noindex, follow";
    const tags = querySelectorAll(doc, 'meta[name="robots"]');
    assert.deepEqual(
      tags.map((tag) => tag.attributes.content),
      [expected],
      page
    );
  }
  const vercel = JSON.parse(await readFile(new URL("../vercel.json", import.meta.url), "utf8"));
  assert.equal(vercel.trailingSlash, false);
  const brand = vercel.headers.find((rule) => rule.source === "/znacka.md");
  assert.ok(brand.headers.some(({ key, value }) => key === "X-Robots-Tag" && value === "noindex"));
  const rulesForAll = vercel.headers.filter(
    ({ source, headers }) => source === "/(.*)" && headers.some(({ key }) => key === "X-Robots-Tag")
  );
  assert.equal(rulesForAll.length, 1);
  const hosts = new RegExp(rulesForAll[0].has.find(({ type }) => type === "host").value);
  assert.ok(hosts.test("preview.vercel.app") && !hosts.test(new URL(origin).host));
  const tag = rulesForAll[0].headers.find(({ key }) => key === "X-Robots-Tag");
  assert.equal(tag.value, "noindex, nofollow");
});

test("Sitemap lists the homepage, contact, policies and every guide exactly once", async () => {
  for (const [page, doc] of pages) {
    const links = querySelectorAll(doc, 'link[rel="sitemap"]').map((link) => link.attributes.href);
    assert.deepEqual(links, ["/sitemap-index.xml"], page);
  }
  const locations = async (file) =>
    querySelectorAll(parse(await read(file)), "loc").map((el) => el.children[0].value);
  assert.deepEqual(await locations("sitemap-index.xml"), [origin + "/sitemap-0.xml"]);
  assert.deepEqual(
    (await locations("sitemap-0.xml")).sort(),
    indexable.map((path) => origin + path).sort()
  );
});

function headers(path, accept, method = "GET") {
  const request = new Request(origin + path, { method, headers: accept ? { accept } : {} });
  return middleware(request).headers;
}

test("Middleware maps each HTML page to its Markdown alternate and back", () => {
  for (const [page, path] of variants) {
    const html = headers(page);
    assert.equal(html.get("x-middleware-next"), "1", page);
    assert.equal(html.get("Vary"), "Accept");
    assert.equal(html.get("Link"), `<${path}>; rel="alternate"; type="text/markdown"`);
    const canonical = `<${origin}${page}>; rel="canonical"`;
    const markdown = headers(page + "?lang=cs", "text/markdown");
    assert.equal(markdown.get("x-middleware-rewrite"), origin + path + "?lang=cs");
    assert.equal(markdown.get("Content-Type"), "text/markdown; charset=utf-8");
    assert.equal(markdown.get("Vary"), "Accept");
    assert.equal(markdown.get("Link"), canonical);
    const direct = headers(path, "text/html");
    assert.equal(direct.get("x-middleware-next"), "1", path);
    assert.equal(direct.get("Link"), canonical);
    assert.equal(direct.get("Vary"), null);
  }
});

test("Middleware respects Accept weights, methods and paths outside negotiation", () => {
  for (const accept of [
    "*/*",
    "text/*",
    "text/markdown;q=0.1, text/html",
    "text/markdown;q=0, */*",
  ]) {
    assert.equal(headers("/", accept).get("x-middleware-next"), "1", accept);
  }
  assert.equal(
    headers("/", "text/html;q=0.2, text/markdown;q=0.9", "HEAD").get("x-middleware-rewrite"),
    origin + "/index.md"
  );
  for (const [path, method] of [
    ["/", "POST"],
    ["/docs/index.md", "POST"],
    ["/docs/"],
    ["/znacka/LICENSE"],
    ["/context.md"],
    ["/llms.txt"],
    ["/_astro/style.css"],
  ]) {
    const result = headers(path, "text/markdown", method);
    assert.equal(result.get("x-middleware-next"), "1", path);
    assert.equal(result.get("Vary"), null, path);
    assert.equal(result.get("Link"), null, path);
  }
});

test("Agents can find the live API and recover from missing pages", async () => {
  const spec = new URL(
    "/api/v1/openapi.json",
    process.env.PUBLIC_APP_URL || "https://app.cinkbot.cz"
  ).href;
  const response = (path, accept, method = "GET") =>
    middleware(new Request(origin + path, { method, headers: { accept } }));
  const redirect = response("/openapi.json", "application/json");
  assert.equal(redirect.status, 307);
  assert.equal(redirect.headers.get("location"), spec);
  for (const path of ["/missing", "/docs/unknown", "/api/unknown"]) {
    assert.equal(response(path, "text/html").headers.get("x-middleware-next"), "1");
    const markdown = response(path, "text/markdown");
    assert.equal(markdown.status, 404);
    assert.equal(markdown.headers.get("Vary"), "Accept");
    assert.match(markdown.headers.get("Content-Type"), /^text\/markdown/);
    assert.ok((await markdown.text()).includes(`](${origin}/llms.txt)`));
    const json = response(path, "application/json");
    assert.equal(json.status, 404);
    assert.equal((await json.json()).openapi, spec);
    const head = response(path, "text/markdown", "HEAD");
    assert.equal(head.status, 404);
    assert.equal(head.body, null);
  }
});
