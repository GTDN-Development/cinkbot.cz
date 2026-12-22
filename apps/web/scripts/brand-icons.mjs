// Run with Node after changing the two SVG masters. The app builds independently of Astro.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import sharp from "sharp";

const brand = new URL("../../../packages/ui/src/brand/", import.meta.url);
const favicon = await readFile(new URL("favicon.svg", brand));
const sizes = [16, 24, 32, 48, 64];
const images = await Promise.all(
  sizes.map((size) =>
    sharp(favicon, { density: (72 * size) / 16 })
      .png()
      .toBuffer()
  )
);

// A Windows ICO header followed by one directory entry per transparent PNG.
const header = Buffer.alloc(6 + sizes.length * 16);
header.writeUInt16LE(1, 2);
header.writeUInt16LE(sizes.length, 4);
let offset = header.length;
for (const [i, image] of images.entries()) {
  const pos = 6 + i * 16;
  header[pos] = header[pos + 1] = sizes[i];
  header.writeUInt16LE(1, pos + 4);
  header.writeUInt16LE(32, pos + 6);
  header.writeUInt32LE(image.length, pos + 8);
  header.writeUInt32LE(offset, pos + 12);
  offset += image.length;
}
await writeFile(new URL("favicon.ico", brand), Buffer.concat([header, ...images]));

const appIcon = await readFile(new URL("app-icon.svg", brand));
const icons = new URL("../../app/static/icons/", import.meta.url);
await mkdir(icons, { recursive: true });

async function writeIcon(file, size, inset = 0) {
  const image = sharp(appIcon)
    .resize(size - 2 * inset)
    .removeAlpha();
  if (inset) {
    image.extend({ top: inset, bottom: inset, left: inset, right: inset, extendWith: "copy" });
  }
  await writeFile(file, await image.png().toBuffer());
}

await writeIcon(new URL("apple-touch-icon.png", brand), 180);
await writeIcon(new URL("icon-192.png", icons), 192);
await writeIcon(new URL("icon-512.png", icons), 512);
// Keep the bell inside the central 80% diameter safe circle, extending the lime background.
await writeIcon(new URL("maskable-512.png", icons), 512, 51);
