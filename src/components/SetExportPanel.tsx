"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import JSZip from "jszip";
import { EXPORT_PROFILES, PLATFORMS, type DownloadGate, type Platform } from "@/lib/download/profiles";
import { triggerAnchorDownload } from "@/lib/download/client";
import { formatBytes, PLATFORM_LABELS } from "@/lib/ui/export-plan";
import { composeItemConfig, itemAliases, itemFormat, planSetFiles, setOutputKey, setZipPath, type EmoteSetItem } from "@/lib/set/emote-set";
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

type Run =
  | { status: "idle" }
  | { status: "checking"; done: number; total: number }
  | { status: "rendering"; done: number; total: number; name: string }
  | { status: "zipping" }
  | { status: "done"; items: number; files: number; bytes: number; zipName: string }
  | { status: "note"; kind: "info" | "error"; text: string };

/**
 * セットの保存（docs/14 §B-6）。保存先は 1 回に 1 つ。項目ごとに 1 回ずつ保存の権限を照会し、
 * 1 つでも拒否されたら ZIP を作らない。出力は保存を押してから 1 項目ずつ順に作り、
 * 途中で設定が変わったら捨てる（古い設定の出力を保存しない）。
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
  const busy = shown.status === "checking" || shown.status === "rendering" || shown.status === "zipping";

  const start = async () => {
    if (!p.source || enabled.length === 0 || busy) return;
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
    const aborted = () => set({ status: "note", kind: "info", text: token.cancelled ? "準備を中止しました。" : "設定が変わったため、準備を中止しました。もう一度保存してください。" });

    try {
      // 1) 項目ごとに保存の権限を照会（1 つでも拒否されたら作らない）
      for (let i = 0; i < enabled.length; i++) {
        set({ status: "checking", done: i, total: enabled.length });
        const format = itemFormat(enabled[i]);
        const ok = await p.onBeforeDownload(sizes.map((size) => ({ size, format })), "emote", p.exportMode);
        if (stale()) return aborted();
        if (!ok) return set({ status: "note", kind: "info", text: "保存の確認が通らなかったため、ZIP は作っていません。" });
      }
      // 2) 1 項目ずつ順に作る
      const zip = new JSZip();
      let fileCount = 0;
      for (let i = 0; i < enabled.length; i++) {
        const item = enabled[i];
        set({ status: "rendering", done: i, total: enabled.length, name: item.name });
        const rendered = await renderSetItem(p.source, composeItemConfig(p.base, item), sizes, p.sub, p.watermark, stale);
        if (!rendered || stale()) return aborted();
        const alias = aliases.get(item.id) as string;
        for (const f of rendered) {
          zip.file(setZipPath(alias, f.size, f.format), await f.blob.arrayBuffer());
          fileCount++;
        }
      }
      // 3) ZIP にまとめる
      set({ status: "zipping" });
      const blob = await zip.generateAsync({ type: "blob", compression: "DEFLATE", compressionOptions: { level: 6 } });
      if (stale()) return aborted();
      const zipName = `emote_set_${p.exportMode}.zip`;
      triggerAnchorDownload(URL.createObjectURL(blob), zipName, true);
      set({ status: "done", items: enabled.length, files: fileCount, bytes: blob.size, zipName });
    } catch {
      if (!stale()) set({ status: "note", kind: "error", text: "セットの準備に失敗しました。項目を減らすか、もう一度試してください。" });
    }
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
                合言葉ならセットの内容はこのまま残ります。Twitch ログインでは画像と飾りは残りますが、セットの内容は初期状態に戻ります。
              </p>
              <button type="button" onClick={p.onUnlock} className={`${primaryBtn} w-full mt-3.5`}>
                {access.followEnabled ? "フォローまたは合言葉で保存する" : "合言葉で保存する"}
                <span className="ml-auto" aria-hidden>→</span>
              </button>
            </div>
          ) : isIOS ? (
            <p className="mt-5 text-[12px] leading-relaxed text-studio-warn bg-[#2f2a1c] border border-[#7a6230] rounded-[10px] px-3 py-2.5" role="status">
              iPhone / iPad でのセットの ZIP 保存は、まだ動作を確認できていません。「1つ作る」に切り替えると、1 つずつ保存できます。PC ではセットをまとめて保存できます。
            </p>
          ) : (
            <div className="mt-5">
              {busy ? (
                <button type="button" onClick={cancel} className={`${secondaryBtn} w-full`}>準備を中止する</button>
              ) : (
                <button type="button" onClick={start} disabled={!p.source || enabled.length === 0} className={`${primaryBtn} w-full`}>
                  {enabled.length} 個を ZIP で保存する
                  <span className="ml-auto" aria-hidden>↓</span>
                </button>
              )}
            </div>
          )}

          <div role="status" aria-live="polite">
            {shown.status === "checking" && <Progress text={`保存の確認中（${shown.done + 1} / ${shown.total}）`} ratio={shown.done / shown.total} />}
            {shown.status === "rendering" && <Progress text={`${shown.done + 1} / ${shown.total} 個目を準備中（${shown.name}）`} ratio={shown.done / shown.total} />}
            {shown.status === "zipping" && <Progress text="ZIP にまとめています" ratio={1} />}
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
