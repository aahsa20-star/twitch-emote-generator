import type { BgRemovalQuality } from "@/types/emote";
import { refineAlpha, type MaskVerdict } from "@/lib/canvas/refineMask";

export async function removeBackground(
  imageBlob: Blob,
  onProgress?: (progress: number) => void,
  quality: BgRemovalQuality = "speed"
): Promise<Blob> {
  const { removeBackground: removeBg } = await import(
    "@imgly/background-removal"
  );

  const result = await removeBg(imageBlob, {
    model: quality === "quality" ? "isnet" : "isnet_quint8",
    output: {
      format: "image/png",
      quality: 1,
    },
    progress: (key: string, current: number, total: number) => {
      if (onProgress && total > 0) {
        onProgress(Math.round((current / total) * 100));
      }
    },
  });

  return result;
}

/**
 * Tidy the mask the model returned (see `refineMask.ts`). A clean result
 * (photos, mostly) is handed back as the very same blob. Otherwise the alpha
 * is rebuilt and the colours are taken from the original image, because a
 * canvas round-trip loses the colour of pixels that were nearly transparent.
 * Runs in the browser only; nothing leaves the device.
 */
export async function refineRemovedBackground(
  resultBlob: Blob,
  originalBlob: Blob
): Promise<{ blob: Blob; verdict: MaskVerdict }> {
  const [result, original] = await Promise.all([createImageBitmap(resultBlob), createImageBitmap(originalBlob)]);
  try {
    const w = result.width;
    const h = result.height;
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return { blob: resultBlob, verdict: "clean" };
    ctx.drawImage(result, 0, 0);
    const removed = ctx.getImageData(0, 0, w, h).data;
    const alpha = new Uint8ClampedArray(w * h);
    for (let i = 0; i < alpha.length; i++) alpha[i] = removed[i * 4 + 3];

    const refined = refineAlpha(alpha, w, h);
    if (refined.alpha === alpha) return { blob: resultBlob, verdict: refined.verdict };

    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(original, 0, 0, w, h);
    const image = ctx.getImageData(0, 0, w, h);
    const px = image.data;
    for (let i = 0; i < alpha.length; i++) {
      // Never make a pixel more opaque than it was in the original image.
      px[i * 4 + 3] = Math.round((refined.alpha[i] * px[i * 4 + 3]) / 255);
    }
    ctx.putImageData(image, 0, 0);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
    return blob ? { blob, verdict: refined.verdict } : { blob: resultBlob, verdict: "clean" };
  } finally {
    result.close();
    original.close();
  }
}
