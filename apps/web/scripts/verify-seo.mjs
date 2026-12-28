import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { unzipSync } from "fflate";
import sharp from "sharp";
import { parse } from "ultrahtml";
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
