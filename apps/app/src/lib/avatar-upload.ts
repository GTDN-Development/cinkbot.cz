import { logoMaxBytes, logoMaxPixels } from "@cinkbot/core/supplier";

export const avatarAccept = "image/png,image/jpeg,image/webp";
export const avatarMaxMB = 20;
const thumbnailSize = 192;

export async function prepareAvatar(file: File): Promise<File> {
  if (!file.size || !avatarAccept.split(",").includes(file.type))
    throw new Error("Vyberte soubor JPG, PNG nebo WebP.");
  if (file.size > avatarMaxMB * 1024 * 1024)
    throw new Error(`Vyberte soubor do ${avatarMaxMB} MB.`);

  const image = new Image();
  const url = URL.createObjectURL(file);
  const invalid = new Error("Fotku se nepodařilo načíst. Vyberte jiný obrázek.");
  try {
    // Check intrinsic dimensions before requesting a full decode on large camera photos.
    await new Promise<void>((resolve, reject) => {
      image.decoding = "async";
      image.onload = () => resolve();
      image.onerror = () => reject(invalid);
      image.src = url;
    });
    const pixels = image.naturalWidth * image.naturalHeight;
    if (!pixels || pixels > 50_000_000) throw new Error("Vyberte obrázek do 50 Mpx.");
    await image.decode().catch(() => {
      throw invalid;
    });
    const blob = await squarePng(image).catch(() => null);
    if (blob && blob.size && blob.size <= logoMaxBytes)
      return new File([blob], "avatar.png", { type: "image/png" });

    // If the canvas is unavailable, the server can still handle a small original.
    if (file.size <= logoMaxBytes && pixels <= logoMaxPixels) return file;
    throw new Error("Obrázek se nepodařilo zmenšit. Vyberte soubor do 2 MB a 16 Mpx.");
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function squarePng(image: HTMLImageElement) {
  // The browser applies the photo's EXIF orientation before we crop it.
  const { naturalWidth: width, naturalHeight: height } = image;
  const canvas = document.createElement("canvas");
  const size = Math.min(width, height);
  canvas.width = canvas.height = Math.min(size, thumbnailSize);
  const context = canvas.getContext("2d");
  if (!context) return null;
  context.imageSmoothingQuality = "high";
  context.drawImage(
    image,
    (width - size) / 2,
    (height - size) / 2,
    size,
    size,
    0,
    0,
    canvas.width,
    canvas.height
  );
  // Keep transparency and avoid lossy compression before the server encodes WebP.
  return new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
}
