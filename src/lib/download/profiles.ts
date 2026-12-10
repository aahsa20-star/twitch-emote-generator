/**
 * Output profiles shared by UI, the download-check API and ZIP export
 * (仕様書 §9, 実装設計 §8). Pure data + validation; safe on client and server.
 *
 * Sizes are the CURRENT outputs of the pipeline — this file does not change
 * what is generated, it makes every save path and the API agree on it.
 */

import type { ExportMode } from "@/types/emote";

export type Platform = ExportMode; // "twitch" | "discord" | "7tv" | "bttv" | "ffz"
export type AssetType = "emote" | "badge";
export type FileFormat = "png" | "gif";

export const PLATFORMS: readonly Platform[] = ["twitch", "discord", "7tv", "bttv", "ffz"];

export const EXPORT_PROFILES: Record<Platform, { sizes: readonly number[]; formats: readonly FileFormat[] }> = {
  twitch: { sizes: [28, 56, 112], formats: ["png", "gif"] },
  discord: { sizes: [32, 64, 128], formats: ["png", "gif"] },
  "7tv": { sizes: [32, 64, 96, 128], formats: ["png", "gif"] },
  bttv: { sizes: [28, 56, 112], formats: ["png", "gif"] },
  ffz: { sizes: [32, 64, 128], formats: ["png", "gif"] },
};

/**
 * 登録時の上限（docs/14 §C-2 / C04）。公式ドキュメントで確認できた値だけを置く。
 * ここに無いサービス・項目は、登録前チェックに出さない（推測で警告しない）。
 * 確認日はすべて 2026-12-10。
 *
 * Twitch
 *   https://help.twitch.tv/s/article/emote-guidelines （Emote Formatting & Instant Emote Upload Requirements）
 *   https://help.twitch.tv/s/article/animated-emotes
 *   https://help.twitch.tv/s/article/subscriber-emote-guide
 *   このツールは 28 / 56 / 112px を個別に出力する（= manual mode）。
 *   アニメ GIF: manual mode は各ファイル 512KB 以内（1MB は auto-resize の 1 枚アップロード時）、60 フレーム以内。
 *   静止画 PNG: Emote Guidelines は「1MB 以内」、Subscriber Emote Guide は manual mode の 3 枚を「各 100KB 未満」と書いており
 *   食い違う。厳しいほうの 100KB を採る（112px の PNG が 100KB を超えることは通常ない）。
 * Discord
 *   https://support.discord.com/hc/en-us/articles/360036479811-How-to-Add-Custom-Emojis-on-Discord
 *   「Emojis must be under 256KB」。アニメも同じ。フレーム数の上限は記載なし（置かない）。
 * 7TV
 *   https://help.7tv.app/en/articles/11069712-how-to-upload-an-emote-to-7tv
 *   Max Size 7MB、アニメは 1000 フレームまで。
 * FFZ
 *   https://www.frankerfacez.com/emoticons/submit … 形式と寸法のみ記載。容量・フレーム数の記載なし（置かない）。
 * BTTV
 *   アップロード画面はログインが必要で、公開の公式記載を確認できなかった（置かない）。
 */
export interface PlatformLimits {
  pngMaxBytes?: number;
  gifMaxBytes?: number;
  gifMaxFrames?: number;
}
export const PLATFORM_LIMITS: Partial<Record<Platform, PlatformLimits>> = {
  twitch: { pngMaxBytes: 100 * 1024, gifMaxBytes: 512 * 1024, gifMaxFrames: 60 },
  discord: { pngMaxBytes: 256 * 1024, gifMaxBytes: 256 * 1024 },
  "7tv": { pngMaxBytes: 7 * 1024 * 1024, gifMaxBytes: 7 * 1024 * 1024, gifMaxFrames: 1000 },
};

/** Twitch subscriber badge: PNG only. */
export const BADGE_PROFILE = { platform: "twitch" as Platform, sizes: [18, 36, 72] as readonly number[], formats: ["png"] as readonly FileFormat[] };

export const MAX_FILES_PER_REQUEST = 16;

export interface DownloadFile {
  size: number;
  format: FileFormat;
}

export interface DownloadRequest {
  platform: Platform;
  assetType: AssetType;
  files: DownloadFile[];
}

export type DownloadValidation =
  | { ok: true; request: DownloadRequest; legacy: boolean }
  | { ok: false; reason: "invalid-body" | "invalid-output"; detail: string };

function isPlatform(v: unknown): v is Platform {
  return typeof v === "string" && (PLATFORMS as readonly string[]).includes(v);
}
function isFormat(v: unknown): v is FileFormat {
  return v === "png" || v === "gif";
}
function isSize(v: unknown): v is number {
  return typeof v === "number" && Number.isSafeInteger(v) && v > 0 && v <= 4096;
}

/** Validate that every file is producible for the platform / asset type. */
export function validateFilesForProfile(req: DownloadRequest): { ok: true } | { ok: false; detail: string } {
  const profile = req.assetType === "badge" ? BADGE_PROFILE : EXPORT_PROFILES[req.platform];
  if (req.assetType === "badge" && req.platform !== "twitch") {
    return { ok: false, detail: "badge is Twitch-only" };
  }
  for (const f of req.files) {
    if (!profile.sizes.includes(f.size)) return { ok: false, detail: `size ${f.size} not in ${req.platform}/${req.assetType}` };
    if (!profile.formats.includes(f.format)) return { ok: false, detail: `format ${f.format} not allowed for ${req.assetType}` };
  }
  return { ok: true };
}

/**
 * Parse + validate the download-check body.
 *
 * New shape: { platform, assetType, files: [{size, format}] }
 * Legacy shape (1 release, 実装設計 §8): { size, format } — 28/56/112 → twitch,
 * 32/64/96/128 → 7tv (superset of discord/ffz). Removal is tracked in REPORT.md.
 */
export function validateDownloadRequest(body: unknown): DownloadValidation {
  if (!body || typeof body !== "object") return { ok: false, reason: "invalid-body", detail: "body must be an object" };
  const b = body as Record<string, unknown>;

  // Legacy compatibility
  if (!("files" in b) && "size" in b) {
    if (!isSize(b.size) || !isFormat(b.format)) return { ok: false, reason: "invalid-body", detail: "legacy size/format invalid" };
    const size = b.size;
    const platform: Platform = [28, 56, 112].includes(size) ? "twitch" : [32, 64, 96, 128].includes(size) ? "7tv" : "twitch";
    const request: DownloadRequest = { platform, assetType: "emote", files: [{ size, format: b.format }] };
    const v = validateFilesForProfile(request);
    if (!v.ok) return { ok: false, reason: "invalid-output", detail: v.detail };
    return { ok: true, request, legacy: true };
  }

  if (!isPlatform(b.platform)) return { ok: false, reason: "invalid-body", detail: "platform invalid" };
  const assetType = b.assetType ?? "emote";
  if (assetType !== "emote" && assetType !== "badge") return { ok: false, reason: "invalid-body", detail: "assetType invalid" };
  if (!Array.isArray(b.files) || b.files.length < 1 || b.files.length > MAX_FILES_PER_REQUEST) {
    return { ok: false, reason: "invalid-body", detail: `files must have 1..${MAX_FILES_PER_REQUEST} entries` };
  }
  const files: DownloadFile[] = [];
  for (const f of b.files) {
    if (!f || typeof f !== "object") return { ok: false, reason: "invalid-body", detail: "file entry invalid" };
    const { size, format } = f as Record<string, unknown>;
    if (!isSize(size) || !isFormat(format)) return { ok: false, reason: "invalid-body", detail: "file size/format invalid" };
    files.push({ size, format });
  }
  const request: DownloadRequest = { platform: b.platform, assetType, files };
  const v = validateFilesForProfile(request);
  if (!v.ok) return { ok: false, reason: "invalid-output", detail: v.detail };
  return { ok: true, request, legacy: false };
}

/** Machine-readable reasons returned by POST /api/download-check. */
export type DownloadDenyReason =
  | "invalid-body"
  | "invalid-output"
  | "access-required"
  | "site-locked"
  | "rate-limited"
  | "temporarily-unavailable"
  | "origin-mismatch";

/**
 * Client-side gate used by every save entry point (PC / mobile main button,
 * per-size preview card, ZIP, badge, recommended patterns). Resolves `true`
 * when the save may proceed. The implementer (EmoteGenerator) fills the
 * platform from the current export mode when omitted.
 */
export type DownloadGate = (files: DownloadFile[], assetType?: AssetType, platform?: Platform) => Promise<boolean>;
