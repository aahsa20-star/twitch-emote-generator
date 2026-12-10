import { describe, expect, it } from "vitest";
import { isPreviewLocked, watermarkGeometry } from "./watermark";

describe("preview watermark (docs/14 §A-5)", () => {
  it("is applied only in the preview tier while not unlocked", () => {
    expect(isPreviewLocked({ isUnlocked: false, tier: "preview" })).toBe(true);
    expect(isPreviewLocked({ isUnlocked: true, tier: "unlocked" })).toBe(false);
    expect(isPreviewLocked({ isUnlocked: false, tier: "locked" })).toBe(false);
    expect(isPreviewLocked({ isUnlocked: false, tier: "trial" })).toBe(false);
  });

  it("stays visible at every output size and inside the canvas", () => {
    for (const size of [18, 28, 32, 36, 56, 64, 72, 96, 112, 128, 224, 256]) {
      const g = watermarkGeometry(size, size);
      expect(g.leg, `${size}`).toBeGreaterThanOrEqual(8);
      expect(g.leg, `${size}`).toBeLessThanOrEqual(size / 2);
      expect(g.cx).toBeLessThan(size);
      expect(g.cy).toBeLessThan(size);
      expect(g.cx).toBeGreaterThan(size - g.leg);
    }
  });

  it("draws the glyph only where it can be read", () => {
    expect(watermarkGeometry(28, 28).glyph).toBe(false);
    expect(watermarkGeometry(56, 56).glyph).toBe(true);
    expect(watermarkGeometry(112, 112).glyph).toBe(true);
  });
});
