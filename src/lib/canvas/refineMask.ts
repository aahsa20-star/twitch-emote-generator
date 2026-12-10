/**
 * Clean up the alpha mask that background removal returns.
 *
 * The model is trained mostly on photos. On illustrations it often finds the
 * outline but returns the inside as half-transparent, so a PNG looks washed
 * out and a GIF (1-bit alpha, cut at 128) gets holes in the mouth and clothes.
 *
 * Pure functions on typed arrays (no DOM), so they can be unit-tested.
 *
 *  - A mask that is already solid ("clean") is returned untouched, so photos
 *    come out exactly as before.
 *  - A weak mask is rebuilt from its outline: close small gaps, flood the
 *    outside from the image border, and treat everything not reached as the
 *    subject. Thin strands the model did find outside that area are kept.
 *  - When even the outline is too faint to trust, the result is still the
 *    best effort, but the verdict is "unreliable" so the UI can say so.
 */

export type MaskVerdict = "clean" | "refined" | "unreliable";

export interface MaskStats {
  /** Pixels the model kept at all (alpha >= VISIBLE_ALPHA). */
  visible: number;
  /** Pixels at or above the GIF cut-off (alpha >= 128). */
  strong: number;
  /** Pixels that are effectively opaque (alpha >= SOLID_ALPHA). */
  solid: number;
  total: number;
}

export interface RefineResult {
  alpha: Uint8ClampedArray;
  verdict: MaskVerdict;
  stats: MaskStats;
}

export const VISIBLE_ALPHA = 8;
export const SOLID_ALPHA = 250;
/** solid / visible at or above this: the mask is fine, leave it alone. */
export const CLEAN_SOLID_SHARE = 0.5;
/** strong / visible below this: the outline itself is too faint to trust. */
export const UNRELIABLE_STRONG_SHARE = 0.35;
/** Alpha at or above this counts as "the model saw something here". */
const OUTLINE_ALPHA = 40;
/** The outline work runs on a copy no larger than this on its long side. */
const WORK_MAX = 512;
/** Gap-closing radius as a share of the work copy's short side. */
const CLOSE_SHARE = 0.012;

export function maskStats(alpha: ArrayLike<number>): MaskStats {
  let visible = 0;
  let strong = 0;
  let solid = 0;
  for (let i = 0; i < alpha.length; i++) {
    const a = alpha[i];
    if (a >= VISIBLE_ALPHA) visible++;
    if (a >= 128) strong++;
    if (a >= SOLID_ALPHA) solid++;
  }
  return { visible, strong, solid, total: alpha.length };
}

/** Box-average downscale of a single channel. */
function downscale(src: ArrayLike<number>, w: number, h: number, sw: number, sh: number): Uint8Array {
  const out = new Uint8Array(sw * sh);
  for (let y = 0; y < sh; y++) {
    const y0 = Math.floor((y * h) / sh);
    const y1 = Math.max(y0 + 1, Math.floor(((y + 1) * h) / sh));
    for (let x = 0; x < sw; x++) {
      const x0 = Math.floor((x * w) / sw);
      const x1 = Math.max(x0 + 1, Math.floor(((x + 1) * w) / sw));
      let sum = 0;
      for (let yy = y0; yy < y1; yy++) {
        const row = yy * w;
        for (let xx = x0; xx < x1; xx++) sum += src[row + xx];
      }
      out[y * sw + x] = Math.round(sum / ((y1 - y0) * (x1 - x0)));
    }
  }
  return out;
}

/** One pass of 4-neighbour dilation (grow=true) or erosion (grow=false). */
function morphStep(src: Uint8Array, w: number, h: number, grow: boolean): Uint8Array {
  const out = new Uint8Array(src.length);
  const hit = grow ? 1 : 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      let v = src[i];
      if (v !== hit) {
        // Outside the array counts as empty for both passes (the caller pads).
        const up = y > 0 ? src[i - w] : 0;
        const down = y < h - 1 ? src[i + w] : 0;
        const left = x > 0 ? src[i - 1] : 0;
        const right = x < w - 1 ? src[i + 1] : 0;
        if (grow ? up || down || left || right : !(up && down && left && right)) v = hit;
      }
      out[i] = v;
    }
  }
  return out;
}

/** Morphological closing with radius r: seals gaps up to about 2r wide. */
function closeGaps(mask: Uint8Array, w: number, h: number, r: number): Uint8Array {
  const pw = w + r * 2;
  const ph = h + r * 2;
  let padded: Uint8Array = new Uint8Array(pw * ph);
  for (let y = 0; y < h; y++) padded.set(mask.subarray(y * w, y * w + w), (y + r) * pw + r);
  for (let i = 0; i < r; i++) padded = morphStep(padded, pw, ph, true);
  for (let i = 0; i < r; i++) padded = morphStep(padded, pw, ph, false);
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) out.set(padded.subarray((y + r) * pw + r, (y + r) * pw + r + w), y * w);
  return out;
}

/**
 * Mark everything reachable from the image border without crossing the
 * outline. On the bottom edge only the parts left and right of the subject
 * are seeded: a portrait is usually cut off at the bottom, and seeding the
 * whole edge would hollow out the body.
 */
function floodOutside(mask: Uint8Array, w: number, h: number): Uint8Array {
  const outside = new Uint8Array(w * h);
  const stack: number[] = [];
  const seed = (i: number) => {
    if (!mask[i] && !outside[i]) {
      outside[i] = 1;
      stack.push(i);
    }
  };
  for (let x = 0; x < w; x++) seed(x);
  for (let y = 0; y < h; y++) {
    seed(y * w);
    seed(y * w + w - 1);
  }
  const band = Math.max(1, Math.floor(h / 50));
  let first = -1;
  let last = -1;
  for (let x = 0; x < w; x++) {
    for (let y = h - band; y < h; y++) {
      if (mask[y * w + x]) {
        if (first < 0) first = x;
        last = x;
        break;
      }
    }
  }
  const bottom = (h - 1) * w;
  for (let x = 0; x < w; x++) {
    if (first < 0 || x < first || x > last) seed(bottom + x);
  }
  while (stack.length) {
    const i = stack.pop() as number;
    const x = i % w;
    if (i >= w) seed(i - w);
    if (i < w * (h - 1)) seed(i + w);
    if (x > 0) seed(i - 1);
    if (x < w - 1) seed(i + 1);
  }
  return outside;
}

const smoothstep = (lo: number, hi: number, v: number) => {
  const t = Math.min(1, Math.max(0, (v - lo) / (hi - lo)));
  return t * t * (3 - 2 * t);
};

/**
 * Refine a background-removal alpha channel (`w * h` values, 0–255).
 * Returns the input array itself when the verdict is "clean".
 */
export function refineAlpha(alpha: Uint8ClampedArray, w: number, h: number): RefineResult {
  if (alpha.length !== w * h) throw new Error("alpha length mismatch");
  const stats = maskStats(alpha);
  if (stats.visible === 0) return { alpha, verdict: "unreliable", stats };
  if (stats.solid / stats.visible >= CLEAN_SOLID_SHARE) return { alpha, verdict: "clean", stats };

  const scale = Math.min(1, WORK_MAX / Math.max(w, h));
  const sw = Math.max(1, Math.round(w * scale));
  const sh = Math.max(1, Math.round(h * scale));
  const small = downscale(alpha, w, h, sw, sh);
  const outline = new Uint8Array(sw * sh);
  for (let i = 0; i < small.length; i++) outline[i] = small[i] >= OUTLINE_ALPHA ? 1 : 0;
  const radius = Math.max(1, Math.round(Math.min(sw, sh) * CLOSE_SHARE));
  const closed = closeGaps(outline, sw, sh, radius);
  const outside = floodOutside(closed, sw, sh);

  const out = new Uint8ClampedArray(alpha.length);
  for (let y = 0; y < h; y++) {
    // Bilinear sample of the "inside" map (1 - outside) at full resolution.
    const fy = Math.min(sh - 1, Math.max(0, ((y + 0.5) * sh) / h - 0.5));
    const y0 = Math.floor(fy);
    const y1 = Math.min(sh - 1, y0 + 1);
    const ty = fy - y0;
    for (let x = 0; x < w; x++) {
      const fx = Math.min(sw - 1, Math.max(0, ((x + 0.5) * sw) / w - 0.5));
      const x0 = Math.floor(fx);
      const x1 = Math.min(sw - 1, x0 + 1);
      const tx = fx - x0;
      const inside =
        (1 - outside[y0 * sw + x0]) * (1 - tx) * (1 - ty) +
        (1 - outside[y0 * sw + x1]) * tx * (1 - ty) +
        (1 - outside[y1 * sw + x0]) * (1 - tx) * ty +
        (1 - outside[y1 * sw + x1]) * tx * ty;
      const body = smoothstep(0.35, 0.65, inside) * 255;
      // Thin strands outside the body: keep what the model found, stretched
      // so that anything it was half-sure about survives the GIF cut-off.
      const a = alpha[y * w + x];
      const strand = a < OUTLINE_ALPHA ? 0 : Math.min(255, ((a - OUTLINE_ALPHA) / (128 - OUTLINE_ALPHA)) * 255);
      out[y * w + x] = Math.max(body, strand);
    }
  }
  const verdict: MaskVerdict = stats.strong / stats.visible < UNRELIABLE_STRONG_SHARE ? "unreliable" : "refined";
  return { alpha: out, verdict, stats };
}
