import sharp from "sharp";
import { getLogo, putLogo } from "./logo-storage.ts";
import { logoMaxBytes, logoMaxPixels } from "./supplier.ts";

export class LogoError extends Error {
  readonly code: "invalid_logo" | "storage";
  constructor(code: LogoError["code"]) {
    super(code);
    this.code = code;
  }
}

// Never render or store original uploads. Decoding from memory also gives SVGs
// no file-system base URL. Embedded content and external resources are unsupported.
export async function normalizeLogo(base64: string) {
  try {
    const bytes = Buffer.from(base64, "base64");
    if (!bytes.length || bytes.length > logoMaxBytes || bytes.toString("base64") !== base64) {
      throw new LogoError("invalid_logo");
    }
    const raster =
      bytes.subarray(0, 8).toString("hex") === "89504e470d0a1a0a" ||
      bytes.subarray(0, 3).toString("hex") === "ffd8ff" ||
      (bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP");
    if (!raster) {
      const xml = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      if (
        !/^\s*</.test(xml) ||
        !/<svg[\s>]/i.test(xml) ||
        /\0|<!DOCTYPE|<!ENTITY|<\?xml-stylesheet|<(?:[\w-]+:)?(?:script|image|foreignObject)\b|\bon\w+\s*=|@import|\bhref\s*=\s*["'](?!#)/i.test(
          xml
        )
      ) {
        throw new LogoError("invalid_logo");
      }
    }
    const image = sharp(bytes, { limitInputPixels: logoMaxPixels, failOn: "warning" });
    const metadata = await image.metadata();
    if (
      !(raster ? ["png", "jpeg", "webp"].includes(metadata.format) : metadata.format === "svg") ||
      (metadata.pages ?? 1) !== 1 ||
      metadata.width * metadata.height > logoMaxPixels
    ) {
      throw new LogoError("invalid_logo");
    }
    const png = await image
      .autoOrient()
      .resize(840, 280, { fit: "inside", withoutEnlargement: raster })
      .toColorspace("srgb")
      .png()
      .timeout({ seconds: 4 })
      .toBuffer();
    if (png.length > logoMaxBytes) throw new LogoError("invalid_logo");
    return png;
  } catch {
    throw new LogoError("invalid_logo");
  }
}

export async function storeLogo(organizationId: string, base64: string) {
  const png = await normalizeLogo(base64);
  try {
    return await putLogo(organizationId, png);
  } catch {
    throw new LogoError("storage");
  }
}

// Call only after a permission-checked operation has resolved the stored reference.
export async function loadLogo(organizationId: string, logoId: string) {
  try {
    return await getLogo(organizationId, logoId);
  } catch {
    throw new LogoError("storage");
  }
}
