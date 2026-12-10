"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import JSZip from "jszip";
import { EXPORT_PROFILES, PLATFORMS, PLATFORM_LIMITS, type DownloadGate, type FileFormat, type Platform } from "@/lib/download/profiles";
import { triggerAnchorDownload } from "@/lib/download/client";
import { formatBytes, PLATFORM_LABELS } from "@/lib/ui/export-plan";
import { composeItemConfig, findOverLimit, itemAliases, itemFormat, planSetFiles, setOutputKey, setZipPath, type EmoteSetItem } from "@/lib/set/emote-set";
import { decodeGifFrames, lightenGif } from "@/lib/gif/lighten";
import { encodeGifFrames } from "@/lib/gif/encode";
import { renderSetItem, sourceVersionOf } from "@/lib/set/render";
import { useIsIOS } from "@/lib/ui/platform";
import { useAccess } from "@/components/providers/AccessProvider";
import type { EmoteConfig, ExportMode } from "@/types/emote";
import { fieldLabel, inputCls, primaryBtn, secondaryBtn, textBtn } from "@/components/ui/classes";
import { TWITCH_CHANNEL } from "./SiteGate";

interface Props {
  base: EmoteConfig;
  items: EmoteSetItem[];
  source: HTMLCanvasElement | null;
  sub: HTMLCanvasElement | null;
  watermark: boolean;
  exportMode: ExportMode;
  onExportModeChange: (mode: ExportMode) => void;
  onBeforeDownload: DownloadGate;
  onBack: () => void;
  locked: boolean;
  onUnlock: () => void;
}

interface PreparedFile {
  itemId: string;
  name: string;
  alias: string;
  size: number;
  format: FileFormat;
  blob: Blob;
}

type Run =
  | { status: "idle" }
  | { status: "checking"; done: number; total: number }
  | { status: "rendering"; done: number; total: number; name: string }
  | { status: "ready"; files: PreparedFile[]; note: { kind: "info" | "warn"; text: string } | null; lightening: boolean; opened: string[] }
  | { status: "zipping"; files: PreparedFile[] }
  | { status: "done"; items: number; files: number; bytes: number; zipName: string }
  | { status: "note"; kind: "info" | "error"; text: string };

/**
 * セットの保存（docs/14 §B-6）。保存先は 1 回に 1 つ。
 *   1. 準備: 項目ごとに 1 回ずつ保存の権限を照会（1 つでも拒否なら作らない）→ 1 項目ずつ順に作る
 *   2. 確認: 上限を確認済みのサービスでは容量を判定し、超えた GIF は「軽くする」で直せる
 *   3. 保存: PC は ZIP 1 つ。iPhone / iPad は ZIP を使わず、1 つずつ開いて長押しで保存する
 * 準備した出力はその設定（setOutputKey）のものとしてだけ扱い、設定が変わったら捨てる。
 */
export default function SetExportPanel(p: Props) {
  const isIOS = useIsIOS();
  const { access } = useAccess();
  const [run, setRun] = useState<Run>({ status: "idle" });
  const [runKey, setRunKey] = useState<string | null>(null);
  const cancelRef = useRef<{ cancelled: boolean } | null>(null);

  const sizes = EXPORT_PROFILES[p.exportMode].sizes;
  const enabled = useMemo(() => p.items.filter((i) => i.enabled), [p.items]);
  const files = useMemo(() => planSetFiles(p.items, sizes), [p.items, sizes]);
  const aliases = useMemo(() => itemAliases(p.items), [p.items]);
  const key = setOutputKey(p.base, p.items, p.exportMode, sourceVersionOf(p.source) * 1000 + sourceVersionOf(p.sub), p.watermark);
  const keyRef = useRef(key);
  useEffect(() => {
    keyRef.current = key;
  }, [key]);

  // 設定が変わったら、進行中の準備を止める。結果の表示はその設定のものだけ出す。
  useEffect(() => {
    return () => {
      if (cancelRef.current) cancelRef.current.cancelled = true;
    };
  }, [key]);
  const shown: Run = runKey === key ? run : { status: "idle" };
  const busy = shown.status === "checking" || shown.status === "rendering" || shown.status === "zipping" || (shown.status === "ready" && shown.lightening);

  /** この設定のための書き込み口。設定が変わっていたら何も書かない。 */
  const session = () => {
    const myKey = key;
    const token = { cancelled: false };
    cancelRef.current = token;
    const stale = () => token.cancelled || keyRef.current !== myKey;
    const set = (r: Run) => {
      if (keyRef.current === myKey) {
        setRunKey(myKey);
        setRun(r);
      }
    };
    const aborted = () => set({ status: "note", kind: "info", text: token.cancelled ? "準備を中止しました。" : "設定が変わったため、準備を中止しました。もう一度準備してください。" });
    return { stale, set, aborted };
  };

  const prepare = async () => {
    if (!p.source || enabled.length === 0 || busy) return;
    const { stale, set, aborted } = session();
    try {
      // 1) 項目ごとに保存の権限を照会（1 つでも拒否されたら作らない）
      for (let i = 0; i < enabled.length; i++) {
        set({ status: "checking", done: i, total: enabled.length });
        const format = itemFormat(enabled[i]);
        const ok = await p.onBeforeDownload(sizes.map((size) => ({ size, format })), "emote", p.exportMode);
        if (stale()) return aborted();
        if (!ok) return set({ status: "note", kind: "info", text: "保存の確認が通らなかったため、セットは作っていません。" });
      }
      // 2) 1 項目ずつ順に作る
      const prepared: PreparedFile[] = [];
      for (let i = 0; i < enabled.length; i++) {
        const item = enabled[i];
        set({ status: "rendering", done: i, total: enabled.length, name: item.name });
        const rendered = await renderSetItem(p.source, composeItemConfig(p.base, item), sizes, p.sub, p.watermark, stale);
        if (!rendered || stale()) return aborted();
        const alias = aliases.get(item.id) as string;
        for (const f of rendered) prepared.push({ itemId: item.id, name: item.name, alias, size: f.size, format: f.format, blob: f.blob });
      }
      set({ status: "ready", files: prepared, note: null, lightening: false, opened: [] });
    } catch {
      if (!stale()) set({ status: "note", kind: "error", text: "セットの準備に失敗しました。項目を減らすか、もう一度試してください。" });
    }
  };

  const limits = PLATFORM_LIMITS[p.exportMode];
  const ready = shown.status === "ready" ? shown : null;
  const over = ready ? findOverLimit(ready.files.map((f) => ({ itemId: f.itemId, size: f.size, format: f.format, bytes: f.blob.size })), limits) : null;
  const overGif = over?.filter((f) => f.format === "gif") ?? [];

  /** 上限を超えた GIF を 1 つずつ軽くする。1 つでも収まらなければ、収まった分だけ差し替えて残りを知らせる。 */
  const lighten = async () => {
    if (!ready || overGif.length === 0 || busy || limits?.gifMaxBytes === undefined) return;
    const max = limits.gifMaxBytes;
    const { stale, set } = session();
    const files = ready.files.slice();
    set({ ...ready, files, lightening: true, note: null });
    const fixed: string[] = [];
    const failed: string[] = [];
    try {
      for (let i = 0; i < files.length; i++) {
        const f = files[i];
        if (f.format !== "gif" || f.blob.size <= max) continue;
        const r = await lightenGif(decodeGifFrames(await f.blob.arrayBuffer()), max, async (fr, o) => (await encodeGifFrames(fr, o)).bytes, { isCancelled: stale });
        if (stale()) return;
        if (r.ok) {
          fixed.push(`${f.name} ${f.size}px: ${formatBytes(f.blob.size)} → ${formatBytes(r.bytes.byteLength)}`);
          files[i] = { ...f, blob: new Blob([r.bytes as BlobPart], { type: "image/gif" }) };
        } else {
          failed.push(`${f.name} ${f.size}px（${formatBytes(r.smallest)} まで）`);
        }
      }
      const text = [fixed.length ? `軽くしました。${fixed.join("、")}。` : "", failed.length ? `上限に収まらなかったもの: ${failed.join("、")}。元のままにしています。動きを単純なものに変えると軽くなります。` : ""].filter(Boolean).join(" ");
      set({ status: "ready", files, lightening: false, note: { kind: failed.length ? "warn" : "info", text }, opened: ready.opened });
    } catch {
      if (!stale()) set({ ...ready, lightening: false, note: { kind: "warn", text: "軽くする処理に失敗しました。元のままにしています。" } });
    }
  };

  const saveZip = async () => {
    if (!ready || busy) return;
    const { stale, set, aborted } = session();
    const files = ready.files;
    try {
      set({ status: "zipping", files });
      const zip = new JSZip();
      for (const f of files) zip.file(setZipPath(f.alias, f.size, f.format), await f.blob.arrayBuffer());
      const blob = await zip.generateAsync({ type: "blob", compression: "DEFLATE", compressionOptions: { level: 6 } });
      if (stale()) return aborted();
      const zipName = `emote_set_${p.exportMode}.zip`;
      triggerAnchorDownload(URL.createObjectURL(blob), zipName, true);
      set({ status: "done", items: new Set(files.map((f) => f.itemId)).size, files: files.length, bytes: blob.size, zipName });
    } catch {
      if (!stale()) set({ status: "note", kind: "error", text: "ZIP を作れませんでした。もう一度試してください。" });
    }
  };

  /** iPhone / iPad: 準備済みの 1 枚を新しいタブで開く（タップの中で同期的に開く）。 */
  const openOne = (f: PreparedFile) => {
    if (!ready || keyRef.current !== key) return;
    const url = URL.createObjectURL(f.blob);
    const w = window.open(url, "_blank");
    const id = `${f.itemId}:${f.size}`;
    if (!w) {
      URL.revokeObjectURL(url);
      setRun({ ...ready, note: { kind: "warn", text: "新しいタブを開けませんでした。Safari のポップアップ設定を確認してください。" } });
      return;
    }
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    setRun({ ...ready, note: null, opened: ready.opened.includes(id) ? ready.opened : [...ready.opened, id] });
  };

  const cancel = () => {
    if (cancelRef.current) cancelRef.current.cancelled = true;
  };

  const gifCount = enabled.filter((i) => itemFormat(i) === "gif").length;

  return (
    <section aria-labelledby="set-export-title">
      <div className="mb-4">
        <p className="text-[10px] tracking-[.15em] font-semibold text-studio-accent mb-1">04 / SAVE THE SET</p>
        <h1 id="set-export-title" className="text-[23px] md:text-[27px] font-bold leading-tight">セットをまとめて保存。</h1>
      </div>
      <div className="grid grid-cols-1 md:grid-cols-[minmax(260px,.9fr)_minmax(0,1.1fr)] gap-4 lg:gap-6 items-start">
        <div className="bg-studio-surface border border-studio-stroke rounded-studio p-4 md:p-5">
          <h2 className="text-[13px] font-bold">保存される中身</h2>
          {enabled.length === 0 ? (
            <p className="text-[12px] text-studio-warn mt-2">使う項目がありません。「編集する」で 1 つ以上選んでください。</p>
          ) : (
            <ul className="mt-2.5 space-y-1.5 text-[12px]">
              {enabled.map((item) => {
                const alias = aliases.get(item.id) as string;
                const format = itemFormat(item);
                return (
                  <li key={item.id} className="flex items-baseline gap-2">
                    <span className="font-semibold truncate max-w-[40%]">{item.name}</span>
                    <code className="text-[11px] text-studio-muted truncate">{alias}/ … {sizes.map((s) => `${s}px`).join("・")} {format.toUpperCase()}</code>
                  </li>
                );
              })}
            </ul>
          )}
          <p className="text-[11px] text-studio-muted mt-3">
            {enabled.length} 個・{files.length} ファイル（GIF {gifCount} 個 / PNG {enabled.length - gifCount} 個）を 1 つの ZIP にまとめます。
          </p>
          <button type="button" onClick={p.onBack} className={`${textBtn} mt-2`}>← 編集に戻る</button>
        </div>

        <div className="bg-studio-surface border border-studio-stroke rounded-studio p-4 md:p-5">
          <label className={fieldLabel} htmlFor="set-platform">どこで使いますか？</label>
          <select id="set-platform" value={p.exportMode} disabled={busy} onChange={(e) => p.onExportModeChange(e.target.value as Platform)} className={inputCls}>
            {PLATFORMS.map((pl) => (
              <option key={pl} value={pl}>{PLATFORM_LABELS[pl]}</option>
            ))}
          </select>
          <p className="text-[11px] text-studio-muted mt-1.5">保存先は 1 回に 1 つです。別のサービス用は、切り替えてもう一度保存してください。</p>

          {p.locked ? (
            <div className="mt-5 rounded-[14px] border border-[#5b4580] bg-[#2a2140] p-4 md:p-5" role="region" aria-labelledby="unlock-set-title">
              <h2 id="unlock-set-title" className="text-[15px] font-bold">このセットを保存するには</h2>
              <p className="text-[12px] text-studio-muted leading-[1.9] mt-1.5">
                {access.followEnabled ? (
                  <>Twitch で <span className="text-studio-accent font-semibold">@{TWITCH_CHANNEL}</span> をフォロー、または合言葉を入力すると保存できます。</>
                ) : (
                  <>合言葉を入力すると保存できます。</>
                )}
                画像・飾り・セットの内容はこのまま残ります。
              </p>
              <button type="button" onClick={p.onUnlock} className={`${primaryBtn} w-full mt-3.5`}>
                {access.followEnabled ? "フォローまたは合言葉で保存する" : "合言葉で保存する"}
                <span className="ml-auto" aria-hidden>→</span>
              </button>
            </div>
          ) : (
            <div className="mt-5">
              {busy && shown.status !== "zipping" ? (
                <button type="button" onClick={cancel} className={`${secondaryBtn} w-full`}>中止する</button>
              ) : ready ? (
                isIOS ? (
                  <p className="text-[12px] text-studio-text leading-relaxed">
                    準備できました。下の一覧から 1 つずつ開き、画像を長押し →「写真に追加」で保存してください。
                  </p>
                ) : (
                  <button type="button" onClick={saveZip} className={`${primaryBtn} w-full`}>
                    {new Set(ready.files.map((f) => f.itemId)).size} 個を ZIP で保存する
                    <span className="ml-auto" aria-hidden>↓</span>
                  </button>
                )
              ) : (
                <button type="button" onClick={prepare} disabled={!p.source || enabled.length === 0 || busy} className={`${primaryBtn} w-full`}>
                  {enabled.length} 個を準備する
                  <span className="ml-auto" aria-hidden>→</span>
                </button>
              )}
              {!ready && !busy && (
                <p className="text-[10px] text-studio-muted mt-2">
                  {isIOS ? "準備のあと、1 つずつ開いて保存します（iPhone / iPad は ZIP を使いません）。" : "準備のあと、容量を確認してから ZIP で保存します。"}
                </p>
              )}
            </div>
          )}

          <div role="status" aria-live="polite">
            {shown.status === "checking" && <Progress text={`保存の確認中（${shown.done + 1} / ${shown.total}）`} ratio={shown.done / shown.total} />}
            {shown.status === "rendering" && <Progress text={`${shown.done + 1} / ${shown.total} 個目を準備中（${shown.name}）`} ratio={shown.done / shown.total} />}
            {shown.status === "zipping" && <Progress text="ZIP にまとめています" ratio={1} />}
            {ready && (
              <div className="mt-4 rounded-[12px] border border-[#3b3543] bg-[#1b1a21] p-3.5">
                <div className="flex items-baseline justify-between gap-2">
                  <h2 className="text-[13px] font-bold">登録前チェック</h2>
                  <span className="text-[11px] text-studio-muted">{over === null ? "容量の上限は未確認" : over.length ? `注意 ${over.length} 件` : "容量は問題なし"}</span>
                </div>
                <p className="text-[11px] text-studio-muted mt-1 leading-relaxed">
                  {over === null
                    ? `${PLATFORM_LABELS[p.exportMode]} の容量の上限は公式の記載を確認できていないため、判定していません。`
                    : over.length === 0
                      ? `${ready.files.length} ファイルすべて、${PLATFORM_LABELS[p.exportMode]} の上限以内です。`
                      : `上限を超えています: ${over.map((f) => `${ready.files.find((x) => x.itemId === f.itemId)?.name} ${f.size}px（${formatBytes(f.bytes)} / 上限 ${formatBytes(f.maxBytes)}）`).join("、")}。注意があっても保存できます。`}
                </p>
                {overGif.length > 0 && (
                  <button type="button" onClick={lighten} disabled={ready.lightening} className="mt-2 min-h-[32px] px-3 rounded-[8px] border border-[#5b4580] bg-[#2a2140] text-[11px] text-studio-text disabled:opacity-45">
                    {ready.lightening ? "軽くしています…" : `超えた GIF ${overGif.length} 件を軽くする`}
                  </button>
                )}
                {ready.note && <p className={`mt-2 text-[11px] leading-relaxed ${ready.note.kind === "warn" ? "text-studio-warn" : "text-studio-text"}`}>{ready.note.text}</p>}
                {isIOS && (
                  <ul className="mt-3 space-y-2">
                    {ready.files.map((f) => {
                      const id = `${f.itemId}:${f.size}`;
                      return (
                        <li key={id} className="flex items-center gap-2 text-[12px]">
                          <span className="flex-1 min-w-0 truncate">{f.name} {f.size}px <span className="text-studio-muted">{f.format.toUpperCase()}・{formatBytes(f.blob.size)}</span></span>
                          {ready.opened.includes(id) && <span className="text-[10px] text-studio-good">開きました</span>}
                          <button type="button" onClick={() => openOne(f)} className={`${secondaryBtn} min-h-[38px] px-3 py-1.5 text-[12px]`}>開く</button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            )}
            {shown.status === "note" && (
              <p className={`mt-3 text-[12px] leading-relaxed rounded-[10px] px-3 py-2.5 border ${shown.kind === "error" ? "text-studio-danger bg-[#3a2326] border-[#6b3a3f]" : "text-studio-text bg-[#2a2833] border-[#45404f]"}`}>{shown.text}</p>
            )}
            {shown.status === "done" && (
              <div className="mt-3 rounded-[10px] border border-[#2f6b47] bg-[#1f3328] px-3.5 py-3">
                <p className="text-[12px] text-studio-good leading-relaxed">
                  {shown.zipName} のダウンロードを開始しました（{shown.items} 個・{shown.files} ファイル・{formatBytes(shown.bytes)}）。
                </p>
                <p className="text-[10px] text-studio-muted mt-1">ブラウザのダウンロード欄で保存先を確認できます。登録の手順は「1つ作る」の保存画面にあるガイドと同じです。</p>
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}

function Progress({ text, ratio }: { text: string; ratio: number }) {
  return (
    <div className="mt-3">
      <p className="text-[12px] text-studio-text">{text}</p>
      <div className="w-full bg-studio-raised rounded-full h-2 mt-1.5" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(ratio * 100)}>
        <div className="bg-studio-accent h-2 rounded-full transition-all duration-300" style={{ width: `${Math.round(ratio * 100)}%` }} />
      </div>
    </div>
  );
}
