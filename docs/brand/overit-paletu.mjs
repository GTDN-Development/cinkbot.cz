import { createRequire } from "node:module";
import assert from "node:assert/strict";
const { chromium } = createRequire(new URL("../../apps/app/package.json", import.meta.url))(
  "@playwright/test"
);
const browser = await chromium.launch();
const rows = [],
  errors = [];
const fillOnly = [];
try {
  const page = await browser.newPage({ viewport: { width: 1300, height: 1450 } });
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("requestfailed", (req) => errors.push("Resource failed: " + req.url()));
  await page.goto(new URL("./ovocna-paleta.html", import.meta.url).href);
  await page.evaluate(() => document.fonts.ready);
  const panels = page.locator(".cb-panel");
  assert.equal(await panels.count(), 2, "Two panels expected");
  const selectors = panels.first().locator('.cb-pick input[type="radio"]');
  const ids = await selectors.evaluateAll((inputs) => inputs.map((i) => i.value));
  assert.equal(new Set(ids).size, 13);
  assert.equal(await panels.last().locator(".cb-pick input").count(), ids.length);
  const photo = page.locator(".cb-photo input");
  await page.locator('[data-version="new"]').click();
  await page.locator('[data-part="all"]').click();
  await panels.first().locator('[data-view="list"]').click();
  await photo.check();
  if (await panels.first().locator(".cb-paper").isHidden())
    await panels.first().locator(".cb-action").click();
  // Read only final computed styles. Canvas converts any CSS color and composites
  // translucent layers to the same 8-bit sRGB used by the app's Playwright tests.
  async function measure(id, part, index) {
    const results = await page.evaluate(
      ({ id, part, index }) => {
        const pairs = [];
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = 1;
        const ctx = canvas.getContext("2d", { willReadFrequently: true });
        const css = (el) => getComputedStyle(el);
        const composite = (...colors) => {
          ctx.clearRect(0, 0, 1, 1);
          for (const c of colors.filter(Boolean)) {
            ctx.fillStyle = c;
            ctx.fillRect(0, 0, 1, 1);
          }
          const rgba = ctx.getImageData(0, 0, 1, 1).data;
          if (rgba[3] !== 255) throw Error("No opaque base for " + colors.join(" / "));
          return "#" + [...rgba.slice(0, 3)].map((c) => c.toString(16).padStart(2, "0")).join("");
        };
        const bg = (el) => {
          const layers = [];
          for (let n = el; n; n = n.parentElement) layers.unshift(css(n).backgroundColor);
          return composite("#ffffff", ...layers);
        };
        const L = (c) =>
          c
            .slice(1)
            .match(/../g)
            .reduce((s, hex, j) => {
              const v = parseInt(hex, 16) / 255;
              return (
                s +
                [0.2126, 0.7152, 0.0722][j] *
                  (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
              );
            }, 0);
        for (const [i, pane] of [...document.querySelectorAll(".cb-panel")].entries()) {
          if (index != null && i !== index) continue;
          const mode = css(pane).colorScheme;
          const one = (q) => {
            const el = pane.querySelector(q);
            if (!el || !el.getClientRects().length || css(el).visibility !== "visible")
              throw Error([id, mode, part, q, "missing or hidden"].join(" / "));
            return el;
          };
          if (one(".cb-pick input:checked").value !== id)
            throw Error(id + " was not selected in " + mode);
          function pair(name, foreground, background, target = 4.5, note = false) {
            const fg = composite(background, foreground);
            const a = L(fg),
              b = L(background);
            const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
            pairs.push({ id, mode, name, fg, bg: background, ratio, target, note });
          }
          function text(name, q, target) {
            const el = one(q);
            pair(name, el instanceof SVGElement ? css(el).stroke : css(el).color, bg(el), target);
          }
          function edge(name, q, inside) {
            const el = one(q),
              surface = bg(el.parentElement);
            const shadow = css(el).boxShadow.match(/(?:rgba?|oklch|color)\([^)]+\)/)?.[0];
            const base = inside ? bg(el) : surface;
            const border =
              shadow && css(el).boxShadow.includes("0px 0px 0px 1px")
                ? composite(base, shadow)
                : base;
            pair(name, border === base ? bg(el) : border, surface, 3);
          }
          if (part === "hover") {
            text("CTA hover", ".cb-action:hover span");
            edge("CTA hover boundary", ".cb-action", true);
          } else if (part === "initials") {
            text("Initials", ".cb-avatar:not(.is-photo) span");
          } else if (part === "chart") {
            const a = one(".cb-bars i:first-child"),
              b = one(".cb-bars i+i");
            // Report the fill alone as well as the visible silhouette. For bright
            // samples the latter includes a continuous 1px high-contrast inset.
            pair("Chart 1 fill only", bg(a), bg(a.parentElement), 3, true);
            edge("Chart 1 boundary", ".cb-bars i:first-child", true);
            pair("Chart 2 / surface", bg(b), bg(b.parentElement), 3);
            pair("Chart 1 / 2", bg(a), bg(b), 2);
            edge("Legend 1 boundary", ".cb-legend span:first-child i", true);
            edge("Legend 2 boundary", ".cb-legend span:last-child i", true);
            if (
              bg(a) !== bg(one("input:checked + .cb-disc")) ||
              bg(a) !== bg(one(".cb-legend span:first-child i")) ||
              bg(b) !== bg(one(".cb-legend span:last-child i"))
            )
              throw Error("Series mismatch " + id);
            text("Legend", ".cb-legend span");
            text("Chart nav", ".cb-nav [data-view=chart][aria-pressed=true]");
          } else {
            const avatar = one(".cb-avatar.is-photo");
            if (parseFloat(css(avatar).outlineWidth) < 1 || !one(".cb-avatar img").naturalWidth)
              throw Error("Missing photo or frame");
            pair("Photo frame", css(avatar).outlineColor, bg(avatar.parentElement), 3);
            text("CTA", ".cb-action span");
            edge("CTA boundary", ".cb-action", true);
            text("CTA icon", ".cb-action svg", 3);
            text("Active nav", ".cb-nav [data-view=list][aria-pressed=true]");
            text("Other nav", ".cb-nav [aria-pressed=false]");
            text("Choice", ".cb-choice");
            text("Mode", ".cb-mode");
            text("Label", ".cb-pick:has(input:not(:checked)) .cb-name");
            text("Picked label", ".cb-pick:has(input:checked) .cb-name");
            text("Check", ".cb-pick input:checked + .cb-disc svg");
            const disc = one("input:checked + .cb-disc");
            const bell = css(one(".cb-logo svg > g:first-child path"));
            const ground = bg(one(".cb-bar"));
            const fill = composite(ground, bell.fill);
            if (!(mode === "dark" && id === "plum") && fill !== bg(disc))
              throw Error("Logo mismatch " + id);
            const edgeColor = composite(ground, bell.stroke);
            pair("Bell boundary", edgeColor === ground ? fill : edgeColor, ground, 3);
            if (bg(one(".cb-action")) !== bg(disc) || bg(one(".cb-tag i")) !== bg(disc))
              throw Error("Button or tag mismatch " + id);
            pair("Selection outline", css(disc).outlineColor, bg(disc.parentElement), 3);
            edge("Sample boundary", "input:checked + .cb-disc", true);
            text("Heading", ".cb-heading h2");
            text("Client", ".cb-client");
            text("Amount", ".cb-amount");
            for (const j of [1, 2]) {
              const tag = ".cb-item:nth-child(" + j + ") .cb-tag";
              text("Tag " + j, tag);
              edge("Dot " + j + " boundary", tag + " i", false);
            }
            for (const [name, q] of [
              ["Paid", ".cb-paid"],
              ["Late", ".cb-late"],
            ]) {
              text(name, q);
              text(name + " icon", q + " svg", 3);
            }
            text("Print small", ".cb-paper-top small");
            text("Print heading", ".cb-paper-top span");
            text("Print label", ".cb-paper-bottom span");
            text("Print customer", ".cb-paper-bottom strong");
            text("Print total", ".cb-total strong");
            const rule = one(".cb-paper-top");
            pair("Print rule", css(rule).borderBottomColor, bg(rule), 3);
          }
        }
        return pairs;
      },
      { id, part, index }
    );
    for (const result of results) (result.note ? fillOnly : rows).push(result);
  }
  for (const [i, id] of ids.entries()) {
    const pane = panels.nth(i % 2);
    await pane.locator(".cb-pick input").nth(i).check();
    await page.mouse.move(1, 1);
    await measure(id, "list");
    for (const k of [0, 1]) {
      await panels.nth(k).locator(".cb-action").hover();
      await measure(id, "hover", k);
    }
    await photo.uncheck();
    await measure(id, "initials");
    await photo.check();
    await pane.locator("[data-view=chart]").click();
    await measure(id, "chart");
    await pane.locator("[data-view=list]").click();
  }
  const minima = [];
  for (const [name, group] of Object.entries(Object.groupBy(rows, (r) => r.name))) {
    assert.equal(group.length, 2 * ids.length, name);
    const line = { name, target: group[0].target };
    for (const mode of ["light", "dark"]) {
      const worst = group.filter((r) => r.mode === mode).sort((a, b) => a.ratio - b.ratio)[0];
      line[mode] = worst.ratio.toFixed(3) + " " + worst.id;
    }
    if (name.startsWith("Print "))
      for (const id of ids) {
        const [a, b] = group.filter((r) => r.id === id);
        if (a.fg !== b.fg || a.bg !== b.bg) errors.push(id + " " + name + " differs across modes");
      }
    minima.push(line);
  }
  console.table(minima);
  const outlined = fillOnly.filter((r) => r.ratio < r.target);
  if (outlined.length) {
    console.log(
      "These fills need their contrasting contour to distinguish the bars from the background."
    );
    console.table(
      outlined.map(({ id, mode, fg, bg, ratio }) => ({
        id,
        mode,
        fg,
        bg,
        fillOnly: ratio.toFixed(3),
      }))
    );
  }
  const failures = rows.filter((r) => r.ratio < r.target);
  console.log(
    ids.length +
      " colors × 2 modes × " +
      minima.length +
      " checks = " +
      rows.length +
      " samples. Failures: " +
      failures.length
  );
  if (failures.length) console.table(failures.map((r) => ({ ...r, ratio: r.ratio.toFixed(5) })));
  if (errors.length) console.error(errors);
  if (errors.length || failures.length) process.exitCode = 1;
} finally {
  await browser.close();
}
