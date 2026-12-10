/**
 * Work stash for the Twitch login round trip (docs/14 §A-4).
 *
 * Signing in with Twitch navigates the whole page away. In the preview tier
 * the visitor has already built an emote by then, so right before leaving we
 * park the source, the prepared base image and the settings in IndexedDB on
 * this device, and pick them up once after coming back.
 *
 * - one record only, overwritten each time
 * - valid for one hour; expired / malformed records are deleted, never used
 * - read once: the record is deleted as soon as it is taken
 * - never sent anywhere, never used for authentication
 */
import type { BgRemovalQuality, EmoteConfig, ExportMode } from "@/types/emote";
import type { AdjustLike } from "./source-state";
import type { SourceKind, StudioStep } from "./steps";

export const STASH_TTL_MS = 60 * 60 * 1000;
export const STASH_VERSION = 1;

const DB_NAME = "emote-work-stash";
const STORE = "stash";
const KEY = "current";

export interface StashedFile {
  blob: Blob;
  name: string;
  type: string;
}

export interface WorkStash {
  v: typeof STASH_VERSION;
  savedAt: number;
  kind: SourceKind;
  name: string;
  /** What the processing hook was working on (cropped image / GIF / video). */
  file: StashedFile;
  /** Raw upload when it differs from `file` (re-adjust needs it). */
  original: StashedFile | null;
  adjust: AdjustLike | null;
  /** Prepared base image (background removed + brush edits), PNG. Images only. */
  base: Blob | null;
  skipBgRemoval: boolean;
  quality: BgRemovalQuality;
  config: EmoteConfig;
  exportMode: ExportMode;
  step: StudioStep;
  tool: string;
  sub: StashedFile | null;
  /**
   * docs/14 §B: セット作成の状態（任意。無い記録は「1つ作る」として復元する）。
   * 中身は読み戻すときに `reviveSetItems` で検査する。ここでは形だけ見る。
   */
  set?: { mode: "single" | "set"; items: unknown[] };
}

export type StashLookup = { status: "none" } | { status: "expired" } | { status: "ok"; stash: WorkStash };

const KINDS: readonly SourceKind[] = ["image", "gif", "video"];
const MODES: readonly ExportMode[] = ["twitch", "discord", "7tv", "bttv", "ffz"];

function isStashedFile(v: unknown): v is StashedFile {
  if (!v || typeof v !== "object") return false;
  const f = v as Record<string, unknown>;
  return typeof Blob !== "undefined" && f.blob instanceof Blob && typeof f.name === "string" && typeof f.type === "string";
}

function isStashedSet(v: unknown): boolean {
  if (!v || typeof v !== "object") return false;
  const r = v as Record<string, unknown>;
  return (r.mode === "single" || r.mode === "set") && Array.isArray(r.items);
}

/** Structural check of a record read back from storage (pure). */
export function isWorkStash(v: unknown): v is WorkStash {
  if (!v || typeof v !== "object") return false;
  const s = v as Record<string, unknown>;
  return (
    s.v === STASH_VERSION &&
    typeof s.savedAt === "number" &&
    Number.isFinite(s.savedAt) &&
    KINDS.includes(s.kind as SourceKind) &&
    typeof s.name === "string" &&
    isStashedFile(s.file) &&
    (s.original === null || isStashedFile(s.original)) &&
    (s.base === null || (typeof Blob !== "undefined" && s.base instanceof Blob)) &&
    typeof s.skipBgRemoval === "boolean" &&
    (s.quality === "speed" || s.quality === "quality") &&
    !!s.config &&
    typeof s.config === "object" &&
    MODES.includes(s.exportMode as ExportMode) &&
    [1, 2, 3, 4].includes(s.step as number) &&
    typeof s.tool === "string" &&
    (s.sub === null || isStashedFile(s.sub)) &&
    (s.set === undefined || isStashedSet(s.set))
  );
}

/** Fresh = saved within the last hour and not in the future (pure). */
export function isStashFresh(savedAt: number, now: number): boolean {
  return savedAt <= now + 60_000 && now - savedAt < STASH_TTL_MS;
}

/** Classify a raw record (pure; the storage wrapper deletes non-"ok" ones). */
export function classifyStash(raw: unknown, now: number): StashLookup {
  if (raw === undefined || raw === null) return { status: "none" };
  if (!isWorkStash(raw)) return { status: "none" };
  if (!isStashFresh(raw.savedAt, now)) return { status: "expired" };
  return { status: "ok", stash: raw };
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("indexedDB unavailable"));
      return;
    }
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("indexedDB open failed"));
    req.onblocked = () => reject(new Error("indexedDB blocked"));
  });
}

function run<T>(mode: IDBTransactionMode, fn: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        let result: T;
        const tx = db.transaction(STORE, mode);
        const req = fn(tx.objectStore(STORE));
        req.onsuccess = () => {
          result = req.result;
        };
        tx.oncomplete = () => {
          db.close();
          resolve(result);
        };
        tx.onabort = tx.onerror = () => {
          db.close();
          reject(tx.error ?? req.error ?? new Error("indexedDB transaction failed"));
        };
      }),
  );
}

/** Store the record. Resolves false when the browser refuses (quota, private mode…). */
export async function saveWorkStash(stash: WorkStash): Promise<boolean> {
  try {
    await run("readwrite", (s) => s.put(stash, KEY));
    return true;
  } catch (e) {
    console.warn("[work-stash] save failed:", e instanceof Error ? e.message : e);
    return false;
  }
}

export async function clearWorkStash(): Promise<void> {
  try {
    await run("readwrite", (s) => s.delete(KEY));
  } catch {
    /* nothing stored or storage unavailable */
  }
}

/** Read the record once: whatever is found is deleted before this resolves. */
export async function takeWorkStash(now: number = Date.now()): Promise<StashLookup> {
  let raw: unknown;
  try {
    raw = await run<unknown>("readonly", (s) => s.get(KEY));
  } catch {
    return { status: "none" };
  }
  if (raw === undefined) return { status: "none" };
  await clearWorkStash();
  return classifyStash(raw, now);
}

// ---- provider registry -------------------------------------------------
// The studio registers how to collect its current work; every place that
// starts a Twitch sign-in (FollowGateModal, ReauthBanner) asks through here.

export type StashOutcome = "saved" | "nothing" | "failed";
type Collector = () => Promise<WorkStash | null>;
let collector: Collector | null = null;

export function setStashCollector(fn: Collector | null): void {
  collector = fn;
}

/**
 * Park the current work before a full-page sign-in.
 * - "saved":   the work will be restored after returning
 * - "nothing": there is no work to keep (safe to leave)
 * - "failed":  there is work but it could not be stored — warn before leaving
 */
export async function stashBeforeSignin(): Promise<StashOutcome> {
  if (!collector) return "nothing";
  let stash: WorkStash | null;
  try {
    stash = await collector();
  } catch (e) {
    console.warn("[work-stash] collect failed:", e instanceof Error ? e.message : e);
    return "failed";
  }
  if (!stash) return "nothing";
  return (await saveWorkStash(stash)) ? "saved" : "failed";
}
