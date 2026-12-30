import { create } from "fontkit";
import sharp from "sharp";
import { headline, tagline } from "../src/data/brand.ts";

// Outline the actual brand font so the build does not depend on system fonts.
function line(face, text, size, baseline, fill, tracking = -0.024, left = 76) {
  const scale = size / face.unitsPerEm;
  const { glyphs, positions } = face.layout(text);
  let x = -glyphs[0].bbox.minX;
  const paths = glyphs.map((glyph, index) => {
    if (!glyph.id) throw new Error(`Missing glyph in "${text}"`);
    const { xOffset, yOffset, xAdvance } = positions[index];
    const path = `<path transform="translate(${x + xOffset} ${yOffset})" d="${glyph.path.toSVG()}"/>`;
    x += xAdvance + face.unitsPerEm * tracking;
    return path;
  });
  return `<g transform="translate(${left} ${baseline}) scale(${scale} ${-scale})" fill="${fill}">${paths.join("")}</g>`;
}

function card(body, width = 1200, height = 630) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${body}</svg>`;
  return sharp(Buffer.from(svg), { density: 144 }).resize(width);
}

export async function socialImages(artwork, colors, font, render) {
  const { plum, lime } = colors;
  const family = create(font);
  const title = family.getVariation({ wght: 650 });
  const caption = family.getVariation({ wght: 500 });
  const bell = await sharp(render)
    .rotate(10, { background: "transparent" })
    .resize(600)
    .png()
    .toBuffer();

  function productCard(width, height, copy) {
    const body = `
    <defs>
      <radialGradient id="light">
        <stop stop-color="#50305e"/><stop offset="1" stop-color="${plum}"/>
      </radialGradient>
      <radialGradient id="shadow">
        <stop stop-color="#160822" stop-opacity=".7"/><stop offset="1" stop-color="#160822" stop-opacity="0"/>
      </radialGradient>
    </defs>
    <rect width="100%" height="100%" fill="${plum}"/>
    <ellipse cx="${width - 314}" cy="296" rx="536" ry="516" fill="url(#light)"/>
    <ellipse cx="${width - 305}" cy="566" rx="247" ry="34" fill="url(#shadow)"/>
    <g transform="translate(76 58) scale(.5)">${artwork["logo-inverse"]}</g>
    ${copy}`;
    return card(body, width, height)
      .composite([{ input: bell, top: -4, left: width - 599 }])
      .png()
      .toBuffer();
  }

  const home = await productCard(
    1200,
    630,
    `
    ${line(title, headline[0], 140, 295, "white", -0.03)}
    ${line(title, headline[1], 140, 440, lime, -0.03)}
    ${line(caption, tagline, 54, 550, "#e2d9e6", -0.015)}
  `
  );

  const github = await productCard(
    1280,
    640,
    `
    <path d="M357 61v46" stroke="white" stroke-opacity=".32" stroke-width="2"/>
    ${line(caption, "Open source", 39, 98, "#e2d9e6", -0.015, 390)}
    ${line(title, "Česká", 112, 249, "white", -0.03)}
    ${line(title, "fakturace", 112, 363, "white", -0.03)}
    ${line(title, "zdarma.", 112, 477, lime, -0.03)}
    ${line(caption, "Pro vás i vašeho agenta.", 54, 565, "#e2d9e6", -0.015)}
  `
  );

  const brand = await card(`
    <rect width="1200" height="630" fill="${lime}"/>
    <g transform="translate(76 58) scale(.46)">${artwork.logo}</g>
    ${line(title, "Značka", 128, 307, plum)}
    ${line(title, "Cinkbot", 128, 433, plum)}
    ${line(caption, "Logo, barvy a písmo", 36, 566, plum, -0.015)}
    <g transform="translate(684 130.625)">
      <g fill="none" stroke="${plum}" opacity=".28" stroke-width="2">
        <path d="M0 -132V500M400 -132V500M-92 0H520M-92 368.75H520"/>
        <circle cx="200" cy="184.375" r="284" stroke-dasharray="8 8"/>
      </g>
      <g transform="scale(3.125)">${artwork.symbol}</g>
    </g>
  `)
    .png()
    .toBuffer();

  return { "sdileni.png": home, "sdileni-znacka.png": brand, "sdileni-github.png": github };
}
