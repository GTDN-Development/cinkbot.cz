import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { buffer } from "node:stream/consumers";
import { parseColors } from "./colors.mjs";
import { socialImages } from "./social-images.mjs";
import { zipSync } from "fflate";
import PDFDocument from "pdfkit";
import sharp from "sharp";
import svgToPdf from "svg-to-pdfkit";

const ui = new URL("../../../packages/ui/src/", import.meta.url);
const output = new URL("../public/znacka/", import.meta.url);

function vectorPdf(svg) {
  const root = svg.slice(0, svg.indexOf(">"));
  const width = Number(root.match(/width="([\d.]+)"/)?.[1]);
  const height = Number(root.match(/height="([\d.]+)"/)?.[1]);
  if (!width || !height) throw new Error("Expected numeric SVG width and height");
  const pdf = new PDFDocument({ size: [width, height], margin: 0 });
  svgToPdf(pdf, svg, 0, 0, {
    assumePt: true,
    warningCallback(message) {
      throw new Error(message);
    },
  });
  pdf.end();
  return buffer(pdf);
}

/** @param {(path: URL) => void} addWatchFile */
export async function prepareBranding(addWatchFile) {
  function source(path) {
    const url = new URL(path, ui);
    addWatchFile(url);
    return readFileSync(url);
  }

  const files = {};
  files["LICENSE"] = source("../../../LICENSE");
  files["BRAND.md"] = source("../../../BRAND.md");
  const artwork = {};
  for (const name of ["logo", "logo-inverse", "symbol", "symbol-lime", "app-icon"]) {
    artwork[name] = source(`brand/${name}.svg`).toString();
  }
  // Keep the 128 × 118 mark clear of a circular crop, with a small lift for the wide base.
  artwork.profile = artwork["app-icon"].replace(
    /<g transform="[^"]+">/,
    '<g transform="translate(192 205) scale(5)">'
  );
  if (artwork.profile === artwork["app-icon"]) throw new Error("Missing app icon transform");

  for (const name of ["logo", "symbol"]) {
    artwork[`${name}-white`] = artwork[name].replaceAll(/fill="#[a-f0-9]{6}"/gi, 'fill="#FFFFFF"');
    artwork[`${name}-black`] = artwork[name].replaceAll(/fill="#[a-f0-9]{6}"/gi, 'fill="#000000"');
  }
  for (const [name, svg] of Object.entries(artwork)) {
    // Rasterize directly at 6× for wordmarks, 8× for symbols and 1× for the 1024px icons.
    const scale = name.startsWith("logo") ? 6 : name.startsWith("symbol") ? 8 : 1;
    const image = Buffer.from(svg);
    files[`${name}.svg`] = image;
    files[`${name}.png`] = await sharp(image, { density: 72 * scale })
      .png()
      .toBuffer();
    if (name !== "profile") files[`${name}.pdf`] = await vectorPdf(svg);
  }

  files["favicon.svg"] = source("brand/favicon.svg");
  files["favicon.png"] = await sharp(files["favicon.svg"], { density: 144 }).png().toBuffer();
  files["favicon.ico"] = source("brand/favicon.ico");
  files["apple-touch-icon.png"] = source("brand/apple-touch-icon.png");
  files["pismo/InstrumentSans.woff2"] = source("fonts/InstrumentSans.woff2");
  files["pismo/OFL.txt"] = source("fonts/OFL.txt");
  files["barvy.css"] = source("styles/tokens.css");
  const colors = parseColors(files["barvy.css"].toString());
  files["barvy.json"] = Buffer.from(JSON.stringify(colors, null, 2) + "\n");
  const render = new URL("../src/assets/cinkbot.webp", import.meta.url);
  addWatchFile(render);
  Object.assign(
    files,
    await socialImages(artwork, colors, files["pismo/InstrumentSans.woff2"], readFileSync(render))
  );
  files["cinkbot.zip"] = zipSync({ Cinkbot: files }, { level: 1 });

  mkdirSync(new URL("pismo/", output), { recursive: true });
  for (const [name, data] of Object.entries(files)) writeFileSync(new URL(name, output), data);
}
