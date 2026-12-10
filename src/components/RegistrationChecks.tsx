"use client";

import { useEffect, useMemo, useState } from "react";
import { analyzePixels, CHECK_STATE_LABEL, diagnose, FIX_LABEL, fixPatch, type CheckState, type FixId, type PixelFindings } from "@/lib/registration/diagnose";
import type { ExportPlan } from "@/lib/ui/export-plan";
import type { OutputCondition } from "@/lib/ui/save-state";
import { PLATFORM_LABELS } from "@/lib/ui/export-plan";
import type { EmoteConfig, EmoteVariant, PartialEmoteConfig } from "@/types/emote";
import { textBtn } from "@/components/ui/classes";

interface Props {
  plan: ExportPlan;
  condition: OutputCondition;
  variants: EmoteVariant[];
  config: EmoteConfig;
  hasText: boolean;
  /** GIF の実フレーム数（数えていない素材は null）。 */
  frameCount: number | null;
  onConfigChange: (partial: PartialEmoteConfig) => void;
  /** docs/14 §C-3: 容量が上限を超えた GIF を軽くする（無ければボタンを出さない）。 */
  lighten?: { state: LightenUiState; onRun: () => void; onUndo: () => void };
}

export type LightenUiState =
  | { status: "idle" }
  | { status: "working" }
  | { status: "done"; text: string }
  | { status: "failed"; text: string };

const MARK: Record<CheckState, { icon: string; cls: string }> = {
  ok: { icon: "✓", cls: "text-studio-good border-[#2f6b47]" },
  warn: { icon: "!", cls: "text-studio-warn border-[#7a6230]" },
  unknown: { icon: "–", cls: "text-studio-muted border-[#45404f]" },
};

/**
 * 登録前チェック（docs/14 §C-2）。保存は妨げない（表示だけ）。
 * 判定は最小サイズの生成済み出力を読むだけで、新しい出力は作らない。
 */
export default function RegistrationChecks({ plan, condition, variants, config, hasText, frameCount, onConfigChange, lighten }: Props) {
  const smallest = useMemo(() => (variants.length ? variants.reduce((a, b) => (a.size < b.size ? a : b)) : null), [variants]);
  const textPosition = config.text.position;
  const pixelKey = smallest ? `${smallest.size}:${smallest.staticDataUrl.length}:${smallest.staticDataUrl.slice(-48)}:${hasText}:${textPosition}` : null;
  const [found, setFound] = useState<{ key: string; findings: PixelFindings } | null>(null);
  const [undo, setUndo] = useState<{ label: string; patch: PartialEmoteConfig } | null>(null);

  useEffect(() => {
    if (!smallest || !pixelKey) return;
    let cancelled = false;
    const img = new Image();
    img.onload = () => {
      if (cancelled) return;
      try {
        const c = document.createElement("canvas");
        c.width = smallest.size;
        c.height = smallest.size;
        const ctx = c.getContext("2d", { willReadFrequently: true });
        if (!ctx) return;
        ctx.drawImage(img, 0, 0, smallest.size, smallest.size);
        const data = ctx.getImageData(0, 0, smallest.size, smallest.size).data;
        setFound({ key: pixelKey, findings: analyzePixels({ data, size: smallest.size }, hasText, textPosition) });
        c.width = 0;
        c.height = 0;
      } catch {
        /* unreadable: stays 未確認 */
      }
    };
    img.src = smallest.staticDataUrl;
    return () => {
      cancelled = true;
    };
  }, [smallest, pixelKey, hasText, textPosition]);

  const items = useMemo(
    () =>
      diagnose({
        platform: plan.platform,
        format: plan.format,
        current: condition === "current",
        files: plan.files.map((f) => ({ size: f.size, bytes: f.available ? f.bytes : null })),
        frameCount,
        findings: found && found.key === pixelKey ? found.findings : null,
        hasText,
      }),
    [plan, condition, frameCount, found, pixelKey, hasText],
  );

  const warnCount = items.filter((i) => i.state === "warn").length;
  const unknownCount = items.filter((i) => i.state === "unknown").length;
  const summary = warnCount ? `注意 ${warnCount} 件` : unknownCount ? "確認中" : "すべて問題なし";

  const applyFix = (fix: FixId) => {
    const r = fixPatch(config, fix);
    if (!r) return;
    onConfigChange(r.patch);
    setUndo({ label: FIX_LABEL[fix], patch: r.undo });
  };

  return (
    <section className="mt-5 rounded-[12px] border border-[#3b3543] bg-[#1b1a21] p-3.5" aria-labelledby="regcheck-title">
      <div className="flex items-baseline justify-between gap-2">
        <h2 id="regcheck-title" className="text-[13px] font-bold">登録前チェック</h2>
        <span className="text-[11px] text-studio-muted" role="status" aria-live="polite">{summary}</span>
      </div>
      <p className="text-[10px] text-studio-muted mt-1">{PLATFORM_LABELS[plan.platform]} に登録するときの目安です。注意があっても保存できます。</p>
      <ul className="mt-2.5 space-y-2">
        {items.map((item) => {
          const m = MARK[item.state];
          return (
            <li key={item.id} className="flex gap-2.5 text-[12px]">
              <span aria-hidden className={`shrink-0 w-[18px] h-[18px] mt-[1px] grid place-items-center rounded-full border text-[10px] font-bold ${m.cls}`}>{m.icon}</span>
              <div className="min-w-0 flex-1">
                <p>
                  <span className="font-semibold">{item.label}</span>
                  <span className={`ml-2 text-[11px] ${item.state === "warn" ? "text-studio-warn" : item.state === "ok" ? "text-studio-good" : "text-studio-muted"}`}>{CHECK_STATE_LABEL[item.state]}</span>
                </p>
                <p className="text-[11px] text-studio-muted leading-relaxed">{item.detail}</p>
                {item.id === "bytes" && item.state === "warn" && plan.format === "gif" && lighten && (
                  <div className="flex flex-wrap items-center gap-2 mt-1.5">
                    <button
                      type="button"
                      disabled={lighten.state.status === "working"}
                      onClick={lighten.onRun}
                      className="min-h-[32px] px-3 rounded-[8px] border border-[#5b4580] bg-[#2a2140] text-[11px] text-studio-text disabled:opacity-45"
                    >
                      {lighten.state.status === "working" ? "軽くしています…" : "軽くする"}
                    </button>
                    <span className="text-[10px] text-studio-muted">色のにじませ → 色数 → コマ数の順に、収まるところまで減らします。</span>
                  </div>
                )}
                {item.fixes.length > 0 && (
                  <div className="flex flex-wrap gap-2 mt-1.5">
                    {item.fixes.map((fix) => (
                      <button
                        key={fix}
                        type="button"
                        disabled={fixPatch(config, fix) === null}
                        onClick={() => applyFix(fix)}
                        className="min-h-[32px] px-3 rounded-[8px] border border-[#5b4580] bg-[#2a2140] text-[11px] text-studio-text disabled:opacity-45"
                      >
                        {FIX_LABEL[fix]}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      {lighten && (lighten.state.status === "done" || lighten.state.status === "failed") && (
        <p
          className={`mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] rounded-[8px] px-3 py-2 border ${lighten.state.status === "done" ? "text-studio-text bg-[#2a2833] border-[#45404f]" : "text-studio-warn bg-[#2f2a1c] border-[#7a6230]"}`}
          role="status"
          aria-live="polite"
        >
          {lighten.state.text}
          {lighten.state.status === "done" && (
            <button type="button" className={textBtn} onClick={lighten.onUndo}>
              元に戻す
            </button>
          )}
        </p>
      )}
      {undo && (
        <p className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-studio-text bg-[#2a2833] border border-[#45404f] rounded-[8px] px-3 py-2" role="status" aria-live="polite">
          「{undo.label}」を適用しました。出力を作り直しています。
          <button
            type="button"
            className={textBtn}
            onClick={() => {
              onConfigChange(undo.patch);
              setUndo(null);
            }}
          >
            元に戻す
          </button>
        </p>
      )}
    </section>
  );
}
