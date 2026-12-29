import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { unzipSync } from "fflate";
import sharp from "sharp";
import { parse, TEXT_NODE } from "ultrahtml";
import { querySelectorAll } from "ultrahtml/selector";

const origin = "https://cinkbot.cz";
const dist = new URL("../dist/", import.meta.url);
const read = (file) => readFile(new URL(file, dist), "utf8");

for (const [path, name] of [
  ["/", "sdileni.png"],
  ["/znacka", "sdileni-znacka.png"],
  ["/soukromi", "sdileni.png"],
  ["/cookies", "sdileni.png"],
]) {
  test(`Link preview for ${path}`, async () => {
    const doc = parse(await read(path === "/" ? "index.html" : path.slice(1) + "/index.html"));
    function one(selector) {
      const matches = querySelectorAll(doc, selector);
      assert.equal(matches.length, 1, selector);
      return matches[0];
    }
    one("main#obsah");
    one("h1");
    for (const href of ["/soukromi", "/cookies", "/znacka"]) {
      one(`footer a[href="${href}"]`);
    }
    const meta = (key) =>
      one(`meta[${key.startsWith("og:") ? "property" : "name"}="${key}"]`).attributes.content;
    const url = origin + path;
    const image = "znacka/" + name;
    assert.equal(one('link[rel="canonical"]').attributes.href, url);
    assert.equal(meta("og:url"), url);
    assert.equal(meta("twitter:card"), "summary_large_image");
    assert.equal(meta("og:title"), one("title").children[0].value);
    assert.equal(meta("og:description"), meta("description"));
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
    assert.match(meta("robots"), /\bnoindex\b/);

    const png = await readFile(new URL(image, dist));
    const { format, width, height } = await sharp(png).metadata();
    assert.deepEqual([format, width, height], ["png", 1200, 630]);
    assert.equal(meta("og:image:width"), String(width));
    assert.equal(meta("og:image:height"), String(height));
    const kit = unzipSync(await readFile(new URL("znacka/cinkbot.zip", dist)));
    assert.deepEqual(Buffer.from(kit["Cinkbot/" + name]), png);
  });
}

test("The brand kit includes the code license and separate artwork rules", async () => {
  const kit = unzipSync(await readFile(new URL("znacka/cinkbot.zip", dist)));
  for (const file of ["BRAND.md", "LICENSE"]) {
    const source = await readFile(new URL(`../../../${file}`, import.meta.url));
    assert.deepEqual(Buffer.from(kit[`Cinkbot/${file}`]), source);
    assert.deepEqual(await readFile(new URL(`znacka/${file}`, dist)), source);
  }
  const brand = parse(await read("znacka/index.html"));
  assert.equal(querySelectorAll(brand, "section#pravidla").length, 1);
});

test("Homepage search content and navigation", async () => {
  const doc = parse(await read("index.html"));
  const text = (node) =>
    node.type === TEXT_NODE ? node.value : (node.children?.map(text).join("") ?? "");
  const heading = text(querySelectorAll(doc, "h1")[0]).trim().replace(/\s+/g, " ");
  assert.match(heading, /faktura/i);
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
  assert.equal(login.pathname, "/");
  const registration = new URL("/registrace", login).href;
  assert.equal(href("Registrovat se"), registration);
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
    assert.match(text(actions[1]), /Ukradněte nám kód\. Legálně\./);
    assert.ok(actions[1].loc[0].start < querySelectorAll(main, "picture")[0].loc[0].start);
  }
  assert.deepEqual(
    querySelectorAll(querySelectorAll(doc, "#otazky")[0], "details a").map(
      (a) => a.attributes.href
    ),
    github
      ? [
          `${github}/blob/main/docs/self-hosting.md`,
          `${github}/blob/main/LICENSE`,
          "/znacka#pravidla",
        ]
      : []
  );
  assert.equal(querySelectorAll(doc, 'main a[href="/vzor-faktury.pdf"]').length, 1);
  const sample = await readFile(new URL("vzor-faktury.pdf", dist));
  assert.equal(sample.toString("ascii", 0, 5), "%PDF-");
});

test("Agent examples, setup guides and local navigation", async () => {
  const doc = parse(await read("index.html"));
  const ids = querySelectorAll(doc, "[id]").map((node) => node.attributes.id);
  assert.equal(new Set(ids).size, ids.length, "IDs are unique");
  for (const { attributes } of querySelectorAll(doc, 'a[href^="#"]')) {
    assert.ok(ids.includes(attributes.href.slice(1)), attributes.href);
  }
  const endpoint = new URL(
    "/mcp",
    querySelectorAll(doc, 'header a[data-slot="button"]')[0].attributes.href
  ).href;
  const clients = querySelectorAll(doc, "#vyber-agenta a[data-client]");
  assert.deepEqual(
    clients.map((link) => link.attributes["data-client"]),
    ["ChatGPT", "Claude", "Grok Bot", "Cursor", "Codex"]
  );
  for (const link of clients) {
    const name = link.attributes["data-client"];
    const icon = querySelectorAll(link, "use")[0].attributes.href;
    assert.ok(ids.includes(icon.slice(1)), `Missing icon for ${name}`);
    const guide = querySelectorAll(doc, `[data-guide="${name}"]`)[0];
    assert.equal(link.attributes.href, `#${guide.attributes.id}`);
    assert.match(querySelectorAll(guide, "a")[0].attributes.href, /^https:\/\//);
    assert.ok(querySelectorAll(guide, "code")[0].children[0].value.includes(endpoint));
  }
  const examples = querySelectorAll(doc, '#agenti input[type="radio"]');
  assert.equal(examples.length, 3);
  for (const { attributes } of examples) {
    assert.ok(ids.includes(attributes["aria-describedby"]));
    assert.equal(querySelectorAll(doc, `label[for="${attributes.id}"]`).length, 1);
  }
});

test("Pre-launch search restrictions and the public sitemap", async () => {
  const robots = await read("robots.txt");
  assert.match(robots, /User-agent: \*\s+Disallow: \/\s*$/);
  assert.doesNotMatch(robots, /^Sitemap:/im);
  const vercel = JSON.parse(await readFile(new URL("../vercel.json", import.meta.url), "utf8"));
  const headers = vercel.headers.find((rule) => rule.source === "/(.*)").headers;
  assert.match(headers.find(({ key }) => key === "X-Robots-Tag").value, /\bnoindex\b/);
  const locations = async (file) =>
    querySelectorAll(parse(await read(file)), "loc").map((el) => el.children[0].value);
  assert.deepEqual(await locations("sitemap-index.xml"), [origin + "/sitemap-0.xml"]);
  assert.deepEqual(await locations("sitemap-0.xml"), [origin + "/"]);
});
