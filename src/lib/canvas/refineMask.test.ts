import { describe, expect, it } from "vitest";
import { maskStats, refineAlpha } from "./refineMask";

const W = 100;
const H = 100;

function mask(fill: (x: number, y: number) => number): Uint8ClampedArray {
  const a = new Uint8ClampedArray(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) a[y * W + x] = fill(x, y);
  return a;
}
const at = (a: Uint8ClampedArray, x: number, y: number) => a[y * W + x];
const dist = (x: number, y: number) => Math.hypot(x - 50, y - 50);

describe("maskStats", () => {
  it("counts visible / strong / solid pixels", () => {
    const s = maskStats(new Uint8ClampedArray([0, 7, 8, 127, 128, 249, 250, 255]));
    expect(s).toEqual({ visible: 6, strong: 4, solid: 2, total: 8 });
  });
});

describe("refineAlpha", () => {
  it("returns a solid (photo-like) mask untouched", () => {
    const a = mask((x, y) => (dist(x, y) < 30 ? 255 : dist(x, y) < 32 ? 120 : 0));
    const r = refineAlpha(a, W, H);
    expect(r.verdict).toBe("clean");
    expect(r.alpha).toBe(a);
  });

  it("fills the faint inside of an outline and keeps the outside empty", () => {
    // Illustration-like: a clear band, a faint interior, nothing outside.
    const a = mask((x, y) => {
      const d = dist(x, y);
      if (d >= 20 && d < 32) return 200;
      if (d < 20) return 30;
      return 0;
    });
    expect(at(a, 50, 50)).toBeLessThan(128); // would be a hole in a GIF
    const r = refineAlpha(a, W, H);
    expect(r.verdict).toBe("refined");
    expect(at(r.alpha, 50, 50)).toBe(255);
    expect(at(r.alpha, 50, 25)).toBeGreaterThanOrEqual(250);
    expect(at(r.alpha, 3, 3)).toBe(0);
    expect(at(r.alpha, 96, 50)).toBe(0);
  });

  it("closes a small gap in the outline", () => {
    const a = mask((x, y) => {
      const d = dist(x, y);
      if (d >= 28 && d < 32) return y < 25 && Math.abs(x - 50) < 1 ? 0 : 200;
      if (d < 28) return 30;
      return 0;
    });
    const r = refineAlpha(a, W, H);
    expect(at(r.alpha, 50, 50)).toBe(255);
  });

  it("does not hollow out a subject that is cut off at the bottom edge", () => {
    // Outline open at the bottom, like a bust shot: sides and top only.
    const a = mask((x, y) => {
      const side = (x >= 20 && x < 24) || (x >= 76 && x < 80);
      const top = y >= 20 && y < 24 && x >= 20 && x < 80;
      if (y >= 20 && (side || top)) return 200;
      if (y >= 24 && x >= 24 && x < 76) return 30;
      return 0;
    });
    const r = refineAlpha(a, W, H);
    expect(at(r.alpha, 50, 60)).toBe(255);
    expect(at(r.alpha, 50, 98)).toBe(255);
    expect(at(r.alpha, 5, 98)).toBe(0);
    expect(at(r.alpha, 50, 5)).toBe(0);
  });

  it("keeps a thin strand the model found outside the body", () => {
    const a = mask((x, y) => {
      const d = dist(x, y);
      if (d >= 18 && d < 22) return 200;
      if (d < 18) return 30;
      if (y === 90 && x >= 10 && x < 40) return 110; // below the GIF cut-off
      return 0;
    });
    const r = refineAlpha(a, W, H);
    expect(at(r.alpha, 20, 90)).toBeGreaterThanOrEqual(128);
  });

  it("flags a mask whose outline is too faint to trust", () => {
    const a = mask((x, y) => (dist(x, y) < 30 ? 60 : 0));
    const r = refineAlpha(a, W, H);
    expect(r.verdict).toBe("unreliable");
  });

  it("flags an empty mask and leaves it as is", () => {
    const a = mask(() => 0);
    const r = refineAlpha(a, W, H);
    expect(r.verdict).toBe("unreliable");
    expect(r.alpha).toBe(a);
  });

  it("rejects a length mismatch", () => {
    expect(() => refineAlpha(new Uint8ClampedArray(10), W, H)).toThrow();
  });
});
