export function isRasterImage(bytes: Buffer) {
  return (
    bytes.subarray(0, 8).toString("hex") === "89504e470d0a1a0a" ||
    bytes.subarray(0, 3).toString("hex") === "ffd8ff" ||
    (bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP")
  );
}
