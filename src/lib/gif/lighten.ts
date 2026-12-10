/**
 * 「軽くする」（docs/14 §C-3）。生成済みの GIF を読み直し、上限に収まるまで
 * 1 段ずつ軽い設定で作り直す。元の生成パイプラインには触らない。
 *
 * 段階（収まった時点で止める）:
 *   1. 色のにじませ（ディザ）を切る
 *   2. 色数を減らす（各色 16 段階 → 8 段階）
 *   3. コマを間引く（元の 3/4 → 1/2。再生時間は保つ）
 * 収まらなかったときは成功にしない（ok: false）。
 *
 * DOM に触らない純粋なロジック。エンコードは呼び出し側が渡す（ブラウザでは
 * Worker 経路の encodeGifFrames、テストでは encodeGifSync）。
 */
import { parseGIF, decompressFrames } from "gifuct-js";
import type { GifEncodeOptions, GifFrameInput } from "./encoder-core";

export interface LightenStep {
  id: string;
  /** 利用者に見せる説明。 */
  label: string;
  /** 各色チャンネルの段階数（null = そのまま）。 */
  levels: number | null;
  /** 残すコマの割合（1 = 全部）。 */
  keep: number;
}

export const LIGHTEN_STEPS: readonly LightenStep[] = [
  { id: "no-dither", label: "色のにじませを切る", levels: null, keep: 1 },
  { id: "colors-16", label: "色数を減らす", levels: 16, keep: 1 },
  { id: "colors-8", label: "色数をさらに減らす", levels: 8, keep: 1 },
  { id: "frames-75", label: "色数を減らし、コマを 3/4 に間引く", levels: 8, keep: 0.75 },
  { id: "frames-50", label: "色数を減らし、コマを半分に間引く", levels: 8, keep: 0.5 },
];

/** 生成済み GIF を全面 RGBA のコマに戻す（このツールの出力 = 全面コマ・disposal 2 を前提に、部分コマも合成する）。 */
export function decodeGifFrames(bytes: ArrayBuffer): GifFrameInput[] {
  const parsed = parseGIF(bytes);
  const raw = decompressFrames(parsed, true);
  const width = parsed.lsd.width;
  const height = parsed.lsd.height;
  const out: GifFrameInput[] = [];
  let canvas = new Uint8ClampedArray(width * height * 4);
  for (const f of raw) {
    const before = f.disposalType === 3 ? canvas.slice() : null;
    const { left, top, width: w, height: h } = f.dims;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const s = (y * w + x) * 4;
      if (f.patch[s + 3] === 0) continue;
      const tx = left + x;
      const ty = top + y;
      if (tx < 0 || ty < 0 || tx >= width || ty >= height) continue;
      const d = (ty * width + tx) * 4;
      canvas[d] = f.patch[s];
      canvas[d + 1] = f.patch[s + 1];
      canvas[d + 2] = f.patch[s + 2];
      canvas[d + 3] = 255;
    }
    out.push({ rgba: canvas.slice(), width, height, delayMs: Math.max(20, f.delay || 50) });
    if (f.disposalType === 2) {
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const tx = left + x;
        const ty = top + y;
        if (tx < 0 || ty < 0 || tx >= width || ty >= height) continue;
        canvas.fill(0, (ty * width + tx) * 4, (ty * width + tx) * 4 + 4);
      }
    } else if (before) {
      canvas = before;
    }
  }
  return out;
}

/** 各色チャンネルを `levels` 段階に丸める（透明度は変えない）。 */
export function posterize(rgba: ArrayLike<number>, levels: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(rgba.length);
  const step = 255 / (levels - 1);
  for (let i = 0; i < rgba.length; i += 4) {
    out[i] = Math.round(Math.round(rgba[i] / step) * step);
    out[i + 1] = Math.round(Math.round(rgba[i + 1] / step) * step);
    out[i + 2] = Math.round(Math.round(rgba[i + 2] / step) * step);
    out[i + 3] = rgba[i + 3];
  }
  return out;
}

/**
 * コマを `target` 枚に間引く。等間隔に残し、捨てたコマの表示時間は直前の残すコマに足す
 * （合計の再生時間は変わらない）。最初のコマは必ず残す。
 */
export function thinFrames(frames: readonly GifFrameInput[], target: number): GifFrameInput[] {
  const n = frames.length;
  const t = Math.max(1, Math.min(n, Math.round(target)));
  if (t >= n) return frames.map((f) => ({ ...f }));
  const keepIdx: number[] = [];
  for (let k = 0; k < t; k++) keepIdx.push(Math.floor((k * n) / t));
  return keepIdx.map((start, k) => {
    const end = k + 1 < t ? keepIdx[k + 1] : n;
    let delayMs = 0;
    for (let i = start; i < end; i++) delayMs += frames[i].delayMs;
    return { ...frames[start], delayMs };
  });
}

/** 1 段ぶんの加工をしたコマ列を返す（元の配列は変えない）。 */
export function applyLightenStep(frames: readonly GifFrameInput[], step: LightenStep): GifFrameInput[] {
  const thinned = step.keep < 1 ? thinFrames(frames, Math.max(2, Math.round(frames.length * step.keep))) : frames.map((f) => ({ ...f }));
  const levels = step.levels;
  // 毎回あたらしいバッファを渡す（Worker 経路は渡したバッファを転送して空にするため、元のコマを守る）。
  return thinned.map((f) => ({ ...f, rgba: levels === null ? new Uint8ClampedArray(f.rgba) : posterize(f.rgba, levels) }));
}

export type LightenEncoder = (frames: GifFrameInput[], opts: GifEncodeOptions) => Promise<Uint8Array> | Uint8Array;

export type LightenResult =
  | { ok: true; bytes: Uint8Array; step: LightenStep; frameCount: number; tried: number }
  | { ok: false; smallest: number; tried: number };

/**
 * `maxBytes` 以下になるまで段階を進める。収まらなければ ok: false（成功と表示しない）。
 * `isCancelled` が true を返したら途中でやめる（ok: false, tried はそこまでの数）。
 */
export async function lightenGif(
  frames: readonly GifFrameInput[],
  maxBytes: number,
  encode: LightenEncoder,
  opts: { repeat?: number; isCancelled?: () => boolean } = {},
): Promise<LightenResult> {
  let smallest = Infinity;
  let tried = 0;
  for (const step of LIGHTEN_STEPS) {
    if (opts.isCancelled?.()) break;
    if (step.keep < 1 && frames.length <= 2) break; // これ以上は間引けない
    const next = applyLightenStep(frames, step);
    const bytes = await encode(next, { repeat: opts.repeat ?? 0, quality: 10, dither: false });
    tried++;
    smallest = Math.min(smallest, bytes.byteLength);
    if (bytes.byteLength <= maxBytes) return { ok: true, bytes, step, frameCount: next.length, tried };
  }
  return { ok: false, smallest, tried };
}
