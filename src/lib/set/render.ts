/**
 * セットの出力を作る（DOM を使う側）。1 項目ぶんの全サイズを、既存の生成経路
 * （processEmote / generateGif → Worker エンコード）で順に作る。新しい画像処理は足さない。
 */
import { generateGif } from "@/lib/animations";
import { processEmote, processEmoteWithHiRes } from "@/lib/canvasPipeline";
import { applyPreviewWatermark } from "@/lib/canvas/watermark";
import type { FileFormat } from "@/lib/download/profiles";
import type { EmoteConfig } from "@/types/emote";

export interface SetRenderedFile {
  size: number;
  format: FileFormat;
  blob: Blob;
}

const toPng = (c: HTMLCanvasElement): Promise<Blob> =>
  new Promise((resolve, reject) => c.toBlob((b) => (b ? resolve(b) : reject(new Error("png-failed"))), "image/png"));

const release = (c: HTMLCanvasElement | null) => {
  if (c) {
    c.width = 0;
    c.height = 0;
  }
};

/** 見本用の静止画（1 サイズ）。透かしは preview のときだけ。 */
export function renderSetThumb(source: HTMLCanvasElement, config: EmoteConfig, size: number, sub: HTMLCanvasElement | null, watermark: boolean): HTMLCanvasElement {
  const c = processEmote(source, size, config, sub ?? undefined);
  return watermark ? applyPreviewWatermark(c) : c;
}

/**
 * 1 項目の全サイズを作る。`isCancelled` が true になったら null を返す（途中の結果は捨てる）。
 * 動きなし → PNG、動きあり → GIF（256px の高解像度から各サイズへ縮小、単体の生成と同じ）。
 */
export async function renderSetItem(
  source: HTMLCanvasElement,
  config: EmoteConfig,
  sizes: readonly number[],
  sub: HTMLCanvasElement | null,
  watermark: boolean,
  isCancelled: () => boolean,
): Promise<SetRenderedFile[] | null> {
  const animated = config.animation.type !== "none";
  const out: SetRenderedFile[] = [];
  let hiRes: HTMLCanvasElement | null = null;
  try {
    if (animated) {
      const r = processEmoteWithHiRes(source, 256, config, sub ?? undefined);
      hiRes = r.hiRes;
      if (watermark) applyPreviewWatermark(hiRes);
      if (r.output !== r.hiRes) release(r.output);
    }
    for (const size of sizes) {
      if (isCancelled()) return null;
      const canvas = renderSetThumb(source, config, size, sub, watermark);
      try {
        const blob = animated && hiRes ? await generateGif(canvas, config.animation.type, size, config.animation.speed, hiRes) : await toPng(canvas);
        out.push({ size, format: animated ? "gif" : "png", blob });
      } finally {
        release(canvas);
      }
      // 次のサイズの前に画面へ処理を返す（スクロールと操作を止めない、B08）
      await new Promise((r) => setTimeout(r, 0));
    }
    return isCancelled() ? null : out;
  } finally {
    release(hiRes);
  }
}

let nextId = 1;
const ids = new WeakMap<object, number>();
/** 素材（背景処理済みの Canvas）の版。別の Canvas になれば別の番号になる。 */
export function sourceVersionOf(c: object | null): number {
  if (!c) return 0;
  let id = ids.get(c);
  if (!id) {
    id = nextId++;
    ids.set(c, id);
  }
  return id;
}
