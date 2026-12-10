/**
 * 登録前チェック（docs/14 §C-2）。保存先サービスへ登録する前に、容量・寸法・
 * 見え方を項目ごとに判定する。純関数のみ（Canvas に触らない）。
 *
 * - 各項目は「問題なし / 注意 / 未確認」。出力が無い・更新中は未確認にし、推測値を出さない
 * - 上限値は `download/profiles.ts` の PLATFORM_LIMITS だけを見る。未確認のサービスでは項目を出さない
 * - 既存の `checkVisibility`（最初の 1 件だけ返す）はそのまま残す
 */
import type { EmoteConfig, PartialEmoteConfig, TextPosition } from "@/types/emote";
import { EXPORT_PROFILES, PLATFORM_LIMITS, type FileFormat, type Platform } from "@/lib/download/profiles";

export type CheckState = "ok" | "warn" | "unknown";
export type CheckId = "bytes" | "dimensions" | "frames" | "margin" | "outline-dark" | "outline-light" | "text";
export type FixId = "tighten-margin" | "white-outline" | "black-outline" | "bigger-text" | "thicker-text-stroke";

export interface CheckItem {
  id: CheckId;
  label: string;
  state: CheckState;
  detail: string;
  fixes: FixId[];
}

export const CHECK_STATE_LABEL: Record<CheckState, string> = { ok: "問題なし", warn: "注意", unknown: "未確認" };
export const FIX_LABEL: Record<FixId, string> = {
  "tighten-margin": "余白を詰める",
  "white-outline": "白フチを付ける",
  "black-outline": "黒フチを付ける",
  "bigger-text": "文字を大きく",
  "thicker-text-stroke": "文字フチを太く",
};

/** RGBA pixels of a square image (the smallest output). */
export interface PixelImage {
  data: ArrayLike<number>;
  size: number;
}

/** チャット欄の背景に近い明るさ（0–255）。暗い背景・明るい背景の両方で輪郭を見る。 */
export const CHAT_BG_LUMA = { dark: 24, light: 247 } as const;
const MARGIN_RATIO = 0.82; // 既存 checkVisibility と同じ
const OUTLINE_MIN_CONTRAST = 45;
const TEXT_MIN_VARIANCE = 100; // 既存 checkVisibility と同じ

export interface PixelFindings {
  /** 透明な画素の割合（0–1）。 */
  transparentRatio: number;
  /** 輪郭（透明と接する不透明画素）と背景との平均輝度差。輪郭が無ければ null。 */
  outlineContrast: { dark: number; light: number } | null;
  /** 文字領域の輝度分散。文字が無い・領域が空なら null。 */
  textVariance: number | null;
}

function textBand(size: number, pos: TextPosition): [number, number] {
  if (pos === "top") return [0, Math.floor(size * 0.35)];
  if (pos === "center") return [Math.floor(size * 0.33), Math.floor(size * 0.67)];
  return [Math.floor(size * 0.65), size];
}

export function analyzePixels(img: PixelImage, hasText: boolean, textPosition: TextPosition = "bottom"): PixelFindings {
  const { data, size } = img;
  const total = size * size;
  const alpha = (i: number) => data[i * 4 + 3];
  const luma = (i: number) => 0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2];

  let transparent = 0;
  for (let i = 0; i < total; i++) if (alpha(i) < 10) transparent++;

  // Outline: opaque pixels that touch a transparent pixel (or the image edge).
  let n = 0;
  let dark = 0;
  let light = 0;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      if (alpha(i) < 128) continue;
      const open =
        x === 0 || y === 0 || x === size - 1 || y === size - 1 ||
        alpha(i - 1) < 128 || alpha(i + 1) < 128 || alpha(i - size) < 128 || alpha(i + size) < 128;
      if (!open) continue;
      const a = alpha(i) / 255;
      const l = luma(i);
      dark += Math.abs(l * a + CHAT_BG_LUMA.dark * (1 - a) - CHAT_BG_LUMA.dark);
      light += Math.abs(l * a + CHAT_BG_LUMA.light * (1 - a) - CHAT_BG_LUMA.light);
      n++;
    }
  }

  let textVariance: number | null = null;
  if (hasText) {
    const [y0, y1] = textBand(size, textPosition);
    let sum = 0;
    let count = 0;
    for (let y = y0; y < y1; y++) for (let x = 0; x < size; x++) {
      const i = y * size + x;
      if (alpha(i) > 10) {
        sum += luma(i) * (alpha(i) / 255);
        count++;
      }
    }
    if (count > 0) {
      const mean = sum / count;
      let v = 0;
      for (let y = y0; y < y1; y++) for (let x = 0; x < size; x++) {
        const i = y * size + x;
        if (alpha(i) > 10) {
          const d = luma(i) * (alpha(i) / 255) - mean;
          v += d * d;
        }
      }
      textVariance = v / count;
    }
  }

  return {
    transparentRatio: total > 0 ? transparent / total : 1,
    outlineContrast: n > 0 ? { dark: dark / n, light: light / n } : null,
    textVariance,
  };
}

export interface DiagnoseInput {
  platform: Platform;
  format: FileFormat;
  /** 出力が現在の設定のものか。false なら全項目を未確認にする。 */
  current: boolean;
  /** 保存する各ファイルの実バイト数（未生成は null）。 */
  files: readonly { size: number; bytes: number | null }[];
  /** GIF の実フレーム数。分からなければ null。 */
  frameCount: number | null;
  /** 最小サイズの出力の解析結果。読めなければ null。 */
  findings: PixelFindings | null;
  hasText: boolean;
}

const kb = (n: number) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(2)}MB` : `${Math.max(1, Math.round(n / 1024))}KB`);

export function diagnose(input: DiagnoseInput): CheckItem[] {
  const items: CheckItem[] = [];
  const limits = PLATFORM_LIMITS[input.platform];
  const unknown = (id: CheckId, label: string): CheckItem => ({ id, label, state: "unknown", detail: "出力の準備ができると確認できます。", fixes: [] });
  const ready = input.current && input.files.length > 0;

  // 容量（上限を確認済みのサービスだけ）
  const maxBytes = input.format === "gif" ? limits?.gifMaxBytes : limits?.pngMaxBytes;
  if (maxBytes !== undefined) {
    const label = "容量";
    if (!ready || input.files.some((f) => f.bytes === null)) items.push(unknown("bytes", label));
    else {
      const over = input.files.filter((f) => (f.bytes as number) > maxBytes);
      items.push(
        over.length
          ? {
              id: "bytes",
              label,
              state: "warn",
              detail: `${over.map((f) => `${f.size}px（${kb(f.bytes as number)}）`).join("・")} が上限 ${kb(maxBytes)} を超えています。フチを細くする・動きを変える・文字を短くすると軽くなります。`,
              fixes: [],
            }
          : { id: "bytes", label, state: "ok", detail: `すべて上限 ${kb(maxBytes)} 以内です。`, fixes: [] },
      );
    }
  }

  // 寸法（プロファイルと一致しているはず。不一致は不具合）
  {
    const label = "寸法";
    if (!ready) items.push(unknown("dimensions", label));
    else {
      const expected = EXPORT_PROFILES[input.platform].sizes;
      const got = input.files.map((f) => f.size);
      const same = expected.length === got.length && expected.every((s) => got.includes(s));
      items.push(
        same
          ? { id: "dimensions", label, state: "ok", detail: `${[...expected].sort((a, b) => a - b).map((s) => `${s}px`).join(" / ")} がそろっています。`, fixes: [] }
          : { id: "dimensions", label, state: "warn", detail: "保存先のサイズと出力が一致していません（不具合の可能性があります。保存先を選び直してください）。", fixes: [] },
      );
    }
  }

  // フレーム数（GIF で、上限を確認済みのサービスだけ）
  if (input.format === "gif" && limits?.gifMaxFrames !== undefined) {
    const label = "フレーム数";
    if (!ready || input.frameCount === null) items.push({ ...unknown("frames", label), detail: ready ? `この素材のフレーム数は数えていません（上限は ${limits.gifMaxFrames} フレーム）。` : "出力の準備ができると確認できます。" });
    else
      items.push(
        input.frameCount > limits.gifMaxFrames
          ? { id: "frames", label, state: "warn", detail: `${input.frameCount} フレームあり、上限 ${limits.gifMaxFrames} を超えています。`, fixes: [] }
          : { id: "frames", label, state: "ok", detail: `${input.frameCount} フレーム（上限 ${limits.gifMaxFrames}）。`, fixes: [] },
      );
  }

  // 見え方（最小サイズの出力で判定）
  const f = ready ? input.findings : null;
  if (!f) {
    items.push(unknown("margin", "余白"), unknown("outline-dark", "暗い背景での輪郭"), unknown("outline-light", "明るい背景での輪郭"));
    if (input.hasText) items.push(unknown("text", "文字"));
    return items;
  }
  items.push(
    f.transparentRatio >= MARGIN_RATIO
      ? { id: "margin", label: "余白", state: "warn", detail: "余白が多く、チャットでは小さく見えます。", fixes: ["tighten-margin"] }
      : { id: "margin", label: "余白", state: "ok", detail: "ちょうどよい大きさです。", fixes: [] },
  );
  if (!f.outlineContrast) {
    items.push({ ...unknown("outline-dark", "暗い背景での輪郭"), detail: "絵が見つかりませんでした。" }, { ...unknown("outline-light", "明るい背景での輪郭"), detail: "絵が見つかりませんでした。" });
  } else {
    items.push(
      f.outlineContrast.dark < OUTLINE_MIN_CONTRAST
        ? { id: "outline-dark", label: "暗い背景での輪郭", state: "warn", detail: "ふちが暗く、暗い背景（ダークモード）に溶け込みます。", fixes: ["white-outline"] }
        : { id: "outline-dark", label: "暗い背景での輪郭", state: "ok", detail: "暗い背景でも輪郭が見えます。", fixes: [] },
      f.outlineContrast.light < OUTLINE_MIN_CONTRAST
        ? { id: "outline-light", label: "明るい背景での輪郭", state: "warn", detail: "ふちが明るく、明るい背景（ライトモード）に溶け込みます。", fixes: ["black-outline"] }
        : { id: "outline-light", label: "明るい背景での輪郭", state: "ok", detail: "明るい背景でも輪郭が見えます。", fixes: [] },
    );
  }
  if (input.hasText) {
    items.push(
      f.textVariance === null
        ? { ...unknown("text", "文字"), detail: "文字の位置に絵が見つかりませんでした。" }
        : f.textVariance < TEXT_MIN_VARIANCE
          ? { id: "text", label: "文字", state: "warn", detail: "いちばん小さいサイズで文字が潰れて読みにくくなっています。", fixes: ["bigger-text", "thicker-text-stroke"] }
          : { id: "text", label: "文字", state: "ok", detail: "いちばん小さいサイズでも読めます。", fixes: [] },
    );
  }
  return items;
}

/**
 * 直す操作 = 設定を 1 か所だけ変える。`patch` を適用し、`undo` を適用すると元に戻る。
 * これ以上変えられないときは null。
 */
export function fixPatch(config: EmoteConfig, fix: FixId): { patch: PartialEmoteConfig; undo: PartialEmoteConfig } | null {
  switch (fix) {
    case "tighten-margin": {
      if (config.padding > 0) return { patch: { padding: 0 } as PartialEmoteConfig, undo: { padding: config.padding } as PartialEmoteConfig };
      const next = Math.min(2, Math.round((config.contentScale + 0.2) * 100) / 100);
      if (next <= config.contentScale) return null;
      return { patch: { contentScale: next } as PartialEmoteConfig, undo: { contentScale: config.contentScale } as PartialEmoteConfig };
    }
    case "white-outline":
    case "black-outline": {
      const style = fix === "white-outline" ? "white" : "black";
      if (config.outline.style === style) return null;
      return { patch: { outline: { style } }, undo: { outline: { style: config.outline.style } } };
    }
    case "bigger-text": {
      const next = Math.min(72, config.text.fontSize + 6);
      if (next <= config.text.fontSize) return null;
      return { patch: { text: { fontSize: next } }, undo: { text: { fontSize: config.text.fontSize } } };
    }
    case "thicker-text-stroke": {
      const next = Math.min(10, config.text.outlineWidth + 2);
      if (next <= config.text.outlineWidth) return null;
      return { patch: { text: { outlineWidth: next } }, undo: { text: { outlineWidth: config.text.outlineWidth } } };
    }
  }
}
