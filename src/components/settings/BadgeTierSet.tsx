"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import JSZip from "jszip";
import { BADGE_PROFILE, type DownloadGate } from "@/lib/download/profiles";
import { triggerAnchorDownload } from "@/lib/download/client";
import { renderBadge } from "@/lib/canvasPipeline";
import { applyPreviewWatermark, isPreviewLocked } from "@/lib/canvas/watermark";
import { addBadgeTier, badgeZipPath, removeBadgeTier, tierBadgeSettings, updateBadgeTier, BADGE_MAX_BYTES, BADGE_TIER_MAX, type BadgeTier } from "@/lib/set/badge-tiers";
import { formatBytes } from "@/lib/ui/export-plan";
import { useIsIOS } from "@/lib/ui/platform";
import { useAccess } from "@/components/providers/AccessProvider";
import type { BadgeSettings, BadgeSize } from "@/types/emote";
import { inputCls, primaryBtn, secondaryBtn, textBtn } from "@/components/ui/classes";

interface Props {
  badge: BadgeSettings;
  tiers: BadgeTier[];
  onTiersChange: (tiers: BadgeTier[]) => void;
  source: HTMLCanvasElement | null;
  onBeforeDownload?: DownloadGate;
}

const toPng = (c: HTMLCanvasElement): Promise<Blob> =>
  new Promise((resolve, reject) => c.toBlob((b) => (b ? resolve(b) : reject(new Error("png-failed"))), "image/png"));

/**
 * バッジの段階セット（docs/14 §B-7）。形・余白・縁の太さは上の共通設定、段階ごとに変わるのは
 * 背景色と縁の色だけ。保存は段階ごとに保存の権限を照会してから、1 つの ZIP にまとめる。
 */
export default function BadgeTierSet({ badge, tiers, onTiersChange, source, onBeforeDownload }: Props) {
  const isIOS = useIsIOS();
  const { access } = useAccess();
  const watermark = isPreviewLocked(access);
  const [status, setStatus] = useState<{ key: string; kind: "info" | "good" | "warn"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  // 設定が変わったら、前の結果表示は出さない
  const key = JSON.stringify([badge, tiers, watermark]);
  const keyRef = useRef(key);
  useEffect(() => {
    keyRef.current = key;
  }, [key]);
  const shown = status && status.key === key ? status : null;

  const previews = useMemo(() => {
    if (!source) return {} as Record<string, string>;
    const out: Record<string, string> = {};
    for (const t of tiers) {
      const c = renderBadge(source, tierBadgeSettings(badge, t), 72);
      if (watermark) applyPreviewWatermark(c);
      out[t.id] = c.toDataURL("image/png");
      c.width = 0;
      c.height = 0;
    }
    return out;
  }, [source, badge, tiers, watermark]);

  const save = async () => {
    if (!source || busy) return;
    const myKey = key;
    const stale = () => keyRef.current !== myKey;
    const say = (kind: "info" | "good" | "warn", text: string) => {
      if (!stale()) setStatus({ key: myKey, kind, text });
    };
    setBusy(true);
    try {
      const sizes = BADGE_PROFILE.sizes;
      for (let i = 0; i < tiers.length; i++) {
        say("info", `保存の確認中（${i + 1} / ${tiers.length}）`);
        const ok = onBeforeDownload ? await onBeforeDownload(sizes.map((size) => ({ size, format: "png" as const })), "badge", "twitch") : true;
        if (stale()) return;
        if (!ok) return say("info", "保存の確認が通らなかったため、ZIP は作っていません。");
      }
      const zip = new JSZip();
      const heavy: string[] = [];
      let count = 0;
      for (const t of tiers) {
        for (const size of sizes) {
          const c = renderBadge(source, tierBadgeSettings(badge, t), size as BadgeSize);
          if (watermark) applyPreviewWatermark(c);
          const blob = await toPng(c);
          c.width = 0;
          c.height = 0;
          if (stale()) return;
          if (blob.size > BADGE_MAX_BYTES) heavy.push(`${t.label} ${size}px（${formatBytes(blob.size)}）`);
          zip.file(badgeZipPath(t.id, size), await blob.arrayBuffer());
          count++;
        }
      }
      const blob = await zip.generateAsync({ type: "blob", compression: "DEFLATE", compressionOptions: { level: 6 } });
      if (stale()) return;
      triggerAnchorDownload(URL.createObjectURL(blob), "badge_set.zip", true);
      say(
        heavy.length ? "warn" : "good",
        `badge_set.zip のダウンロードを開始しました（${tiers.length} 段階・${count} ファイル・${formatBytes(blob.size)}）。` +
          (heavy.length ? ` Twitch の上限 25KB を超えています: ${heavy.join("、")}。` : " すべて Twitch の上限 25KB 以内です。"),
      );
    } catch {
      say("warn", "段階セットを作れませんでした。もう一度試してください。");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mt-3">
      <p className="text-[11px] text-studio-muted leading-relaxed">
        同じ画像から、継続月数ごとのバッジをまとめて作ります。段階で変わるのは背景色と縁の色だけです（縁の色は、上の「輪郭線」が 1px 以上のときに出ます）。
      </p>
      <ul className="mt-3 space-y-2">
        {tiers.map((t) => (
          <li key={t.id} className="flex items-center gap-2">
            <span className="shrink-0 w-[40px] h-[40px] grid place-items-center rounded-[8px] bg-[repeating-conic-gradient(#2a2830_0%_25%,#211f27_0%_50%)] bg-[length:10px_10px]">
              {previews[t.id] ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={previews[t.id]} alt="" className="w-9 h-9" />
              ) : null}
            </span>
            <input type="text" value={t.label} maxLength={12} aria-label="段階の名前" onChange={(e) => onTiersChange(updateBadgeTier(tiers, t.id, { label: e.target.value }))} className={`${inputCls} min-h-[38px] py-1.5 text-[12px] flex-1 min-w-0`} />
            <input type="color" value={t.bgColor} aria-label={`${t.label} の背景色`} onChange={(e) => onTiersChange(updateBadgeTier(tiers, t.id, { bgColor: e.target.value }))} className="shrink-0 w-[38px] h-[38px] rounded-[8px] bg-studio-bg border border-studio-stroke" />
            <input type="color" value={t.outlineColor} aria-label={`${t.label} の縁の色`} onChange={(e) => onTiersChange(updateBadgeTier(tiers, t.id, { outlineColor: e.target.value }))} className="shrink-0 w-[38px] h-[38px] rounded-[8px] bg-studio-bg border border-studio-stroke" />
            <button type="button" className={`${textBtn} text-studio-muted`} disabled={tiers.length <= 1} onClick={() => onTiersChange(removeBadgeTier(tiers, t.id))} aria-label={`${t.label} を削除`}>
              削除
            </button>
          </li>
        ))}
      </ul>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button type="button" className={`${secondaryBtn} min-h-[38px] text-[12px]`} disabled={tiers.length >= BADGE_TIER_MAX} onClick={() => onTiersChange(addBadgeTier(tiers))}>
          ＋ 段階を追加
        </button>
        <span className="text-[10px] text-studio-muted">{tiers.length} 段階（最大 {BADGE_TIER_MAX}）</span>
      </div>
      {isIOS ? (
        <p className="mt-3 text-[11px] text-studio-warn leading-relaxed">
          iPhone / iPad では段階セットの ZIP 保存を確認できていません。保存画面の「バッジ」で 1 段階ずつ保存するか、PC でお試しください。
        </p>
      ) : (
        <button type="button" onClick={save} disabled={!source || busy} className={`${primaryBtn} w-full mt-3`}>
          {busy ? "準備しています…" : `${tiers.length} 段階を ZIP で保存する`}
          <span className="ml-auto" aria-hidden>↓</span>
        </button>
      )}
      {shown && (
        <p className={`mt-2 text-[11px] leading-relaxed ${shown.kind === "good" ? "text-studio-good" : shown.kind === "warn" ? "text-studio-warn" : "text-studio-text"}`} role="status" aria-live="polite">
          {shown.text}
        </p>
      )}
      <p className="mt-2 text-[10px] text-studio-muted leading-relaxed">
        実際にどの月数の枠があるかは、Twitch のダッシュボード（収益化 → サブスクリプション → サブスクバッジ）の一覧に合わせて、名前と数を調整してください。
      </p>
    </div>
  );
}
