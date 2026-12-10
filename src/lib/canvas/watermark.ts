/**
 * Preview watermark (docs/14 §A-5).
 *
 * While the visitor is in the "preview" tier (editor usable, nothing saveable)
 * every rendered sample carries a small corner mark that is *drawn into the
 * pixels* — not a CSS overlay — so a right-click save of the sample is not a
 * finished emote. After the unlock the outputs are regenerated without it.
 *
 * This is a deterrent for casual copying only: image processing runs in the
 * browser, so someone driving the code by hand can still produce clean pixels.
 */
import type { AccessSnapshot } from "@/types/auth";

/** True while samples must carry the watermark. */
export function isPreviewLocked(access: Pick<AccessSnapshot, "isUnlocked" | "tier">): boolean {
  return !access.isUnlocked && access.tier === "preview";
}

export interface WatermarkGeometry {
  /** Leg length of the bottom-right corner triangle, in px. */
  leg: number;
  /** Whether the 「試」 glyph fits (too small to read below this). */
  glyph: boolean;
  fontPx: number;
  /** Glyph centre. */
  cx: number;
  cy: number;
}

/** Pure geometry so the proportions are unit-testable without a canvas. */
export function watermarkGeometry(width: number, height: number): WatermarkGeometry {
  const side = Math.min(width, height);
  const leg = Math.max(8, Math.round(side * 0.38));
  const glyph = side >= 56;
  const fontPx = Math.max(8, Math.round(leg * 0.44));
  // Centroid of the right triangle sits one third of the leg from the corner.
  const inset = leg * 0.3;
  return { leg, glyph, fontPx, cx: width - inset, cy: height - inset };
}

const FILL = "#9147ff";
const INK = "#ffffff";

/** Draw the mark onto `canvas` in place (opaque, so it survives 1-bit GIF alpha). */
export function applyPreviewWatermark<T extends HTMLCanvasElement>(canvas: T): T {
  const ctx = canvas.getContext("2d");
  if (!ctx || canvas.width === 0 || canvas.height === 0) return canvas;
  const { width: w, height: h } = canvas;
  const g = watermarkGeometry(w, h);
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = "source-over";
  ctx.shadowColor = "transparent";
  ctx.filter = "none";
  ctx.fillStyle = FILL;
  ctx.beginPath();
  ctx.moveTo(w, h - g.leg);
  ctx.lineTo(w, h);
  ctx.lineTo(w - g.leg, h);
  ctx.closePath();
  ctx.fill();
  if (g.glyph) {
    ctx.fillStyle = INK;
    ctx.font = `700 ${g.fontPx}px "Noto Sans JP", sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("試", g.cx, g.cy);
  }
  ctx.restore();
  return canvas;
}
