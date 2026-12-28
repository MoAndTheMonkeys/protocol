import { loadImage } from "../../lib/cardRender.ts";

const KEEP_UNSHRUNK_BELOW_BYTES = 1_500_000;

export async function shrinkPicture(file: File, max: number, quality: number): Promise<Blob> {
  const url = URL.createObjectURL(file);
  try {
    const img = await loadImage(url);
    if (!img) return file;
    const k = Math.min(1, max / Math.max(img.width, img.height));
    if (k === 1 && file.size < KEEP_UNSHRUNK_BELOW_BYTES && /^image\/(jpeg|png|webp)$/.test(file.type)) return file;
    const c = document.createElement("canvas");
    c.width = Math.round(img.width * k);
    c.height = Math.round(img.height * k);
    c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
    return await new Promise<Blob>((r, j) => c.toBlob((b) => (b ? r(b) : j(new Error("encode"))), "image/jpeg", quality));
  } finally {
    URL.revokeObjectURL(url);
  }
}
