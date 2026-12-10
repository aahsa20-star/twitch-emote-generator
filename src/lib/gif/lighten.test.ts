import { describe, expect, it } from "vitest";
import { encodeGifSync, type GifFrameInput } from "./encoder-core";
import { applyLightenStep, decodeGifFrames, lightenGif, LIGHTEN_STEPS, posterize, thinFrames } from "./lighten";

/** ノイズの多い（= 圧縮しにくい）コマ列。中央の円だけ不透明。 */
function noisy(size: number, count: number, delayMs = 50): GifFrameInput[] {
  let seed = 12345;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  return Array.from({ length: count }, (_, k) => {
    const rgba = new Uint8ClampedArray(size * size * 4);
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4;
      const inside = (x - size / 2) ** 2 + (y - size / 2) ** 2 < (size * 0.42) ** 2;
      if (!inside) continue;
      rgba[i] = Math.floor(rnd() * 256);
      rgba[i + 1] = Math.floor(((x + k * 3) / size) * 255 * rnd()) % 256;
      rgba[i + 2] = Math.floor(rnd() * 256);
      rgba[i + 3] = 255;
    }
    return { rgba, width: size, height: size, delayMs };
  });
}
const encode = (frames: GifFrameInput[], opts: Parameters<typeof encodeGifSync>[1]) => encodeGifSync(frames, opts).bytes;
const toBuffer = (b: Uint8Array) => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
const total = (fs: readonly GifFrameInput[]) => fs.reduce((n, f) => n + f.delayMs, 0);

describe("thinFrames / posterize", () => {
  it("間引いても合計の再生時間は変わらず、最初のコマは残る", () => {
    const frames = noisy(8, 20, 50);
    for (const t of [15, 10, 7, 2, 1]) {
      const out = thinFrames(frames, t);
      expect(out).toHaveLength(t);
      expect(total(out)).toBe(1000);
      expect(out[0].rgba).toBe(frames[0].rgba);
    }
    expect(thinFrames(frames, 99)).toHaveLength(20);
  });

  it("色を丸めても透明度は変えない", () => {
    const out = posterize([10, 120, 250, 255, 7, 7, 7, 0], 8);
    expect([out[3], out[7]]).toEqual([255, 0]);
    expect(new Set([out[0], out[1], out[2]]).size).toBe(3);
    for (const v of [out[0], out[1], out[2]]) expect(Math.round(v / (255 / 7)) * (255 / 7)).toBeCloseTo(v, 0);
  });

  it("段階はコマ数と色を規定どおりに変える", () => {
    const frames = noisy(8, 20);
    expect(applyLightenStep(frames, LIGHTEN_STEPS[0])).toHaveLength(20);
    expect(applyLightenStep(frames, LIGHTEN_STEPS[3])).toHaveLength(15);
    expect(applyLightenStep(frames, LIGHTEN_STEPS[4])).toHaveLength(10);
    expect(total(applyLightenStep(frames, LIGHTEN_STEPS[4]))).toBe(total(frames));
  });
});

describe("decodeGifFrames", () => {
  it("生成済み GIF をコマ数・表示時間・透明部分を保って読み戻す", () => {
    const src = noisy(16, 6, 80);
    const frames = decodeGifFrames(toBuffer(encodeGifSync(src, { dither: false }).bytes));
    expect(frames).toHaveLength(6);
    expect(frames.map((f) => f.delayMs)).toEqual([80, 80, 80, 80, 80, 80]);
    expect([frames[0].width, frames[0].height]).toEqual([16, 16]);
    for (let k = 0; k < 6; k++) for (let i = 3; i < src[k].rgba.length; i += 4) {
      expect(frames[k].rgba[i] === 255).toBe(src[k].rgba[i] === 255);
    }
  });
});

describe("lightenGif (C05)", () => {
  const frames = noisy(56, 20);
  const original = encodeGifSync(frames, { dither: "FloydSteinberg" }).bytes.byteLength;

  it("上限に収まる段階で止まり、実バイト数が上限以下になる", async () => {
    const colors8 = encodeGifSync(applyLightenStep(frames, LIGHTEN_STEPS[2]), { dither: false }).bytes.byteLength;
    expect(colors8).toBeLessThan(original);
    const r = await lightenGif(frames, colors8, encode);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.bytes.byteLength).toBeLessThanOrEqual(colors8);
      expect(r.frameCount).toBe(20); // コマを間引く前に止まった
      expect(r.tried).toBeLessThanOrEqual(3);
      // 出力は読める GIF で、透明部分が残っている
      const back = decodeGifFrames(toBuffer(r.bytes));
      expect(back).toHaveLength(20);
      expect(back[0].rgba[3]).toBe(0);
    }
  });

  it("色だけで足りなければコマを間引き、再生時間は保つ", async () => {
    const half = encodeGifSync(applyLightenStep(frames, LIGHTEN_STEPS[4]), { dither: false }).bytes.byteLength;
    const r = await lightenGif(frames, half, encode);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.frameCount).toBeLessThan(20);
      expect(total(decodeGifFrames(toBuffer(r.bytes)))).toBe(total(frames));
    }
  });

  it("収まらないときは成功にしない", async () => {
    const r = await lightenGif(frames, 100, encode);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.tried).toBe(LIGHTEN_STEPS.length);
      expect(r.smallest).toBeGreaterThan(100);
    }
  });

  it("中止されたら以降の段階を試さない", async () => {
    let calls = 0;
    const r = await lightenGif(frames, 100, (f, o) => { calls++; return encode(f, o); }, { isCancelled: () => calls >= 1 });
    expect(r.ok).toBe(false);
    expect(calls).toBe(1);
  });
});
