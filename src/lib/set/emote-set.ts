/**
 * セット作成（docs/14 §B）の純粋なロジック。DOM に触らない。
 *
 * - 土台（base）は「1つ作る」と共有する EmoteConfig。飾り（フチ・フォント・色・余白）は
 *   ここから全項目に反映される
 * - 各項目の最終設定は base → 項目の文字・動き → override の順に合成する（composeItemConfig）
 * - ZIP の中身は `{別名}/{別名}_{サイズ}.{形式}`。動きなしの項目は PNG
 */
import type { FileFormat } from "@/lib/download/profiles";
import type { AnimationType, EmoteConfig, PartialEmoteConfig } from "@/types/emote";

/** 同時に「使う」にできる数の上限。 */
export const SET_MAX_ENABLED = 10;
/** 低メモリ端末での上限（B-5）。 */
export const SET_MAX_ENABLED_LOW_MEMORY = 5;
/** 一覧に置ける項目の総数（使わない候補を含む）。 */
export const SET_MAX_ITEMS = 16;
export const SET_TEXT_MAX = 8;

export interface EmoteSetItem {
  /** セット内で一意。 */
  id: string;
  /** 表示名。ファイル名はここから作る別名（itemAliases）を使う。 */
  name: string;
  enabled: boolean;
  /** 空 = 文字なし。 */
  text: string;
  animation: AnimationType;
  /** 「個別に編集」で変えた分だけ。 */
  override?: PartialEmoteConfig;
}

/** B-3 の初期セット（編集上の選定）。上から 5 つが初期状態で「使う」。 */
export const INITIAL_SET_ITEMS: readonly EmoteSetItem[] = [
  { id: "kusa", name: "草", enabled: true, text: "草", animation: "laugh-burst" },
  { id: "gg", name: "GG", enabled: true, text: "GG", animation: "applause" },
  { id: "nice", name: "ないす", enabled: true, text: "ないす", animation: "bounce" },
  { id: "otsu", name: "おつ", enabled: true, text: "おつ", animation: "bow" },
  { id: "nande", name: "なんで", enabled: true, text: "なんで", animation: "question" },
  { id: "toutoi", name: "尊い", enabled: false, text: "尊い", animation: "hearts" },
  { id: "naki", name: "泣", enabled: false, text: "", animation: "cry" },
  { id: "ikari", name: "怒", enabled: false, text: "", animation: "angry" },
  { id: "bikkuri", name: "びっくり", enabled: false, text: "", animation: "surprise" },
  { id: "still", name: "動きなし", enabled: false, text: "", animation: "none" },
];

export const initialSetItems = (): EmoteSetItem[] => INITIAL_SET_ITEMS.map((i) => ({ ...i }));

/** 一段だけ深いマージ（updateConfig と同じ規則）。 */
function mergeConfig(base: EmoteConfig, partial: PartialEmoteConfig | undefined): EmoteConfig {
  if (!partial) return base;
  const next = { ...base } as Record<string, unknown>;
  for (const key of Object.keys(partial) as (keyof EmoteConfig)[]) {
    const val = partial[key];
    if (val === undefined) continue;
    const prev = base[key];
    next[key] = val && typeof val === "object" && prev && typeof prev === "object" ? { ...(prev as object), ...(val as object) } : val;
  }
  return next as unknown as EmoteConfig;
}

/** 項目の最終設定。base → 文字・動き → override の順。バッジはセットでは作らない。 */
export function composeItemConfig(base: EmoteConfig, item: EmoteSetItem): EmoteConfig {
  const withItem = mergeConfig(base, {
    text: { preset: null, customText: item.text },
    animation: { type: item.animation },
    badge: { enabled: false },
  });
  return mergeConfig(withItem, item.override);
}

export const hasOverride = (item: EmoteSetItem): boolean =>
  !!item.override && Object.values(item.override).some((v) => v !== undefined && (typeof v !== "object" || v === null || Object.keys(v).length > 0));

export const itemFormat = (item: EmoteSetItem): FileFormat => (item.animation === "none" ? "png" : "gif");

const KNOWN_ALIAS: Record<string, string> = {
  草: "kusa", ないす: "nice", おつ: "otsu", なんで: "nande", 尊い: "toutoi", 泣: "naki", 怒: "ikari", びっくり: "bikkuri", 動きなし: "still",
  えぐい: "egui", 草生える: "kusahaeru", おは: "oha", ありがとう: "arigatou", すき: "suki", 好き: "suki", わら: "wara", 笑: "wara",
};

/** 名前を英数字の別名にする。英数字にできない名前は空文字（呼び出し側が番号を付ける）。 */
export function normalizeAlias(name: string): string {
  const trimmed = name.trim();
  const known = KNOWN_ALIAS[trimmed];
  if (known) return known;
  return trimmed
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 24);
}

/** 各項目の別名（一意）。英数字にできない名前は `emote1` のように位置で付ける。 */
export function itemAliases(items: readonly EmoteSetItem[]): Map<string, string> {
  const used = new Set<string>();
  const out = new Map<string, string>();
  items.forEach((item, index) => {
    const base = normalizeAlias(item.name) || `emote${index + 1}`;
    let alias = base;
    for (let n = 2; used.has(alias); n++) alias = `${base}_${n}`;
    used.add(alias);
    out.set(item.id, alias);
  });
  return out;
}

export const setZipPath = (alias: string, size: number, format: FileFormat): string => `${alias}/${alias}_${size}.${format}`;

export interface SetFilePlan {
  itemId: string;
  alias: string;
  size: number;
  format: FileFormat;
  path: string;
}

/** 保存される ZIP の構成（使う項目 × 保存先のサイズ）。 */
export function planSetFiles(items: readonly EmoteSetItem[], sizes: readonly number[]): SetFilePlan[] {
  const aliases = itemAliases(items);
  return items
    .filter((i) => i.enabled)
    .flatMap((i) => {
      const alias = aliases.get(i.id) as string;
      const format = itemFormat(i);
      return sizes.map((size) => ({ itemId: i.id, alias, size, format, path: setZipPath(alias, size, format) }));
    });
}

export const enabledCount = (items: readonly EmoteSetItem[]): number => items.filter((i) => i.enabled).length;

// ---- 操作（すべて新しい配列を返す。上限を超える操作は元の配列をそのまま返す） ----

export function setItemEnabled(items: readonly EmoteSetItem[], id: string, enabled: boolean, max = SET_MAX_ENABLED): EmoteSetItem[] {
  const target = items.find((i) => i.id === id);
  if (!target || target.enabled === enabled) return items as EmoteSetItem[];
  if (enabled && enabledCount(items) >= max) return items as EmoteSetItem[];
  return items.map((i) => (i.id === id ? { ...i, enabled } : i));
}

export function updateSetItem(items: readonly EmoteSetItem[], id: string, patch: Partial<Pick<EmoteSetItem, "name" | "text" | "animation">>): EmoteSetItem[] {
  return items.map((i) => {
    if (i.id !== id) return i;
    const next = { ...i, ...patch };
    if (patch.text !== undefined) next.text = Array.from(patch.text).slice(0, SET_TEXT_MAX).join("");
    if (patch.name !== undefined) next.name = patch.name.slice(0, 16);
    return next;
  });
}

/** 個別設定を 1 か所足す（一段だけ深いマージ）。 */
export function setItemOverride(items: readonly EmoteSetItem[], id: string, partial: PartialEmoteConfig): EmoteSetItem[] {
  return items.map((i) => {
    if (i.id !== id) return i;
    const override: Record<string, unknown> = { ...(i.override ?? {}) };
    for (const key of Object.keys(partial) as (keyof EmoteConfig)[]) {
      const val = partial[key];
      const prev = override[key];
      override[key] = val && typeof val === "object" ? { ...((prev as object) ?? {}), ...(val as object) } : val;
    }
    return { ...i, override: override as PartialEmoteConfig };
  });
}

export function clearItemOverride(items: readonly EmoteSetItem[], id: string): EmoteSetItem[] {
  return items.map((i) => {
    if (i.id !== id || !i.override) return i;
    const { override: _removed, ...rest } = i;
    void _removed;
    return rest;
  });
}

/** 「自分で追加」。使う数が上限のときは「使わない」状態で足し、総数が上限なら足さない。 */
export function addSetItem(items: readonly EmoteSetItem[], max = SET_MAX_ENABLED): EmoteSetItem[] {
  if (items.length >= SET_MAX_ITEMS) return items as EmoteSetItem[];
  let n = 1;
  while (items.some((i) => i.id === `custom${n}`)) n++;
  return [...items, { id: `custom${n}`, name: `じぶん${n}`, enabled: enabledCount(items) < max, text: "", animation: "none" }];
}

export function removeSetItem(items: readonly EmoteSetItem[], id: string): EmoteSetItem[] {
  return items.filter((i) => i.id !== id);
}

/**
 * 準備済みの出力がどの設定のものかを表す鍵（B06）。土台・項目・保存先・素材の版が
 * 1 つでも変われば別の鍵になり、古い出力は保存に使えない。
 */
export function setOutputKey(base: EmoteConfig, items: readonly EmoteSetItem[], platform: string, sourceVersion: number, watermark: boolean): string {
  return JSON.stringify([platform, sourceVersion, watermark, base, items.filter((i) => i.enabled)]);
}

// ---- 登録前チェック（セット用、docs/14 §C-2 の容量・フレーム数だけ） ----

export interface SetFileSize {
  itemId: string;
  size: number;
  format: FileFormat;
  bytes: number;
}
export interface SetOverLimit extends SetFileSize {
  maxBytes: number;
}

/** 上限を確認済みのサービスだけ判定する。limits が無ければ null（= 表示しない）。 */
export function findOverLimit(files: readonly SetFileSize[], limits: { pngMaxBytes?: number; gifMaxBytes?: number } | undefined): SetOverLimit[] | null {
  if (!limits || (limits.pngMaxBytes === undefined && limits.gifMaxBytes === undefined)) return null;
  const out: SetOverLimit[] = [];
  for (const f of files) {
    const maxBytes = f.format === "gif" ? limits.gifMaxBytes : limits.pngMaxBytes;
    if (maxBytes !== undefined && f.bytes > maxBytes) out.push({ ...f, maxBytes });
  }
  return out;
}

// ---- ログイン往復の引き継ぎ（docs/14 §A-4）: 保存した内容を読み戻すときの検査 ----

const OVERRIDE_KEYS = ["text", "animation"] as const;

/**
 * 端末に退避したセットの中身を検査して作り直す。形が合わない項目・知らない動きは捨て、
 * 個別設定は text / animation の値だけ残す。1 件も残らなければ null。
 */
export function reviveSetItems(raw: unknown, knownAnimations: ReadonlySet<string>): EmoteSetItem[] | null {
  if (!Array.isArray(raw)) return null;
  const out: EmoteSetItem[] = [];
  const seen = new Set<string>();
  for (const v of raw.slice(0, SET_MAX_ITEMS)) {
    if (!v || typeof v !== "object") continue;
    const r = v as Record<string, unknown>;
    if (typeof r.id !== "string" || !/^[a-z0-9]{1,24}$/.test(r.id) || seen.has(r.id)) continue;
    if (typeof r.name !== "string" || typeof r.text !== "string" || typeof r.enabled !== "boolean" || typeof r.animation !== "string") continue;
    const animation = (r.animation === "none" || knownAnimations.has(r.animation) ? r.animation : "none") as AnimationType;
    const item: EmoteSetItem = { id: r.id, name: r.name.slice(0, 16), enabled: r.enabled, text: Array.from(r.text).slice(0, SET_TEXT_MAX).join(""), animation };
    if (r.override && typeof r.override === "object") {
      const override: Record<string, Record<string, string | number>> = {};
      for (const key of OVERRIDE_KEYS) {
        const group = (r.override as Record<string, unknown>)[key];
        if (!group || typeof group !== "object") continue;
        const clean: Record<string, string | number> = {};
        for (const [k, val] of Object.entries(group as Record<string, unknown>)) {
          if (k === "type" || k === "customText" || k === "preset") continue; // 文字と動きは項目側が持つ
          if (typeof val === "string" || (typeof val === "number" && Number.isFinite(val))) clean[k] = val;
        }
        if (Object.keys(clean).length) override[key] = clean;
      }
      if (Object.keys(override).length) item.override = override as PartialEmoteConfig;
    }
    seen.add(item.id);
    out.push(item);
  }
  if (out.length === 0) return null;
  // 使う数が上限を超えていたら、超えた分は「使わない」に戻す
  let used = 0;
  return out.map((i) => (i.enabled && ++used > SET_MAX_ENABLED ? { ...i, enabled: false } : i));
}
