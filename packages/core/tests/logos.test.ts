import sharp from "sharp";
import { GetObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { expect, it, vi } from "vitest";
import { loadLogo, normalizeLogo } from "../src/logos.ts";
import { logoMaxBytes } from "../src/supplier.ts";

const invalid = { code: "invalid_logo" };

it("cancels the individual S3 read while keeping storage failures distinct", async () => {
  vi.stubEnv("S3_ENDPOINT", "https://storage.example.test");
  vi.stubEnv("S3_BUCKET", "assets");
  vi.stubEnv("S3_REGION", "us-east-1");
  vi.stubEnv("S3_ACCESS_KEY_ID", "test");
  vi.stubEnv("S3_SECRET_ACCESS_KEY", "test");
  const controller = new AbortController();
  const reason = new DOMException("Export cancelled", "AbortError");
  const send = vi.spyOn(S3Client.prototype, "send").mockImplementation(() => {
    throw new Error("Storage unavailable");
  });
  try {
    const read = () => loadLogo("profile", "a".repeat(64), controller.signal);
    await expect(read()).rejects.toMatchObject({ code: "storage" });
    send.mockImplementationOnce(() => {
      controller.abort(reason);
      throw new Error("S3 request aborted");
    });
    await expect(read()).rejects.toBe(reason);
    expect(send).toHaveBeenLastCalledWith(expect.any(GetObjectCommand), {
      abortSignal: controller.signal,
    });
    await expect(read()).rejects.toBe(reason);
    expect(send).toHaveBeenCalledTimes(2);
  } finally {
    send.mockRestore();
    vi.unstubAllEnvs();
  }
});

function bitmap(width: number, height: number) {
  return sharp({ create: { width, height, channels: 4, background: "#227755" } });
}

function svg(content: string, width = 90, height = 30) {
  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${content}</svg>`
  ).toString("base64");
}

it.each(["png", "jpeg", "webp"] as const)(
  "normalizes %s to a bounded PNG without metadata",
  async (format) => {
    const file = await bitmap(1400, 700).withMetadata().toFormat(format).toBuffer();
    const logo = await normalizeLogo(file.toString("base64"));
    const metadata = await sharp(logo).metadata();
    expect(metadata).toMatchObject({ format: "png", width: 560, height: 280, space: "srgb" });
    expect(metadata.exif).toBeUndefined();
    expect(metadata.icc).toBeUndefined();
    expect(logo.length).toBeLessThanOrEqual(logoMaxBytes);
  }
);

it("preserves small raster dimensions and rasterizes transparent SVG artwork", async () => {
  const file = await bitmap(50, 20).png().toBuffer();
  const small = await normalizeLogo(file.toString("base64"));
  expect(await sharp(small).metadata()).toMatchObject({ width: 50, height: 20 });
  const vector = svg('<rect width="45" height="30" fill="#227755"/>');
  const logo = await normalizeLogo(vector);
  expect(await sharp(logo).metadata()).toMatchObject({
    format: "png",
    width: 840,
    height: 280,
    hasAlpha: true,
  });
  const pixels = await sharp(logo).raw().toBuffer();
  expect(pixels[3]).toBe(255);
  expect(pixels.at(-1)).toBe(0);
});

it("rejects malformed, unsupported and oversized uploads", async () => {
  const gif = await bitmap(10, 10).gif().toBuffer();
  const png = await bitmap(10, 10).png().toBuffer();
  const oversized = Buffer.concat([png, Buffer.alloc(logoMaxBytes + 1 - png.length)]);
  for (const input of [
    "",
    "not base64",
    png.toString("base64") + "\n",
    png.subarray(0, 12).toString("base64"),
    gif.toString("base64"),
    oversized.toString("base64"),
    svg("", 4097, 4096),
  ]) {
    await expect(normalizeLogo(input)).rejects.toMatchObject(invalid);
  }
});

it("rejects SVG scripts, event handlers, external references and embedded documents", async () => {
  for (const content of [
    "<script>void 0</script>",
    '<rect onload="void 0"/>',
    '<use href="https://example.test/shape.svg#mark"/>',
    '<image href="data:image/png;base64,AAAA"/>',
    "<foreignObject><p>Example</p></foreignObject>",
    '<style>@import "https://example.test/styles.css";</style>',
  ]) {
    await expect(normalizeLogo(svg(content))).rejects.toMatchObject(invalid);
  }
});
