"use client";

/**
 * チャットでの見え方（docs/14 §C-4）。暗い背景と明るい背景を同時に並べ、
 * 文中に 1 個・連打・ほかのエモートと並んだ状態を見せる。
 *
 * - 表示するのは生成済みの最小サイズの出力（`src`）だけ。新しい画像・GIF は作らない
 * - 再生 / 一時停止は呼び出し側が `src` を切り替える（できあがりの ❚❚ に連動）
 * - 名前・発言は固定のダミー。実在の配信者名や各サービスのロゴ・画面素材は使わない
 */
interface ChatPreviewProps {
  src: string;
  size: number;
  label: string;
}

const THEMES = [
  { id: "dark", name: "暗い背景", bg: "#18181b", text: "#efeff1", sub: "#adadb8", border: "#2f2f35" },
  { id: "light", name: "明るい背景", bg: "#ffffff", text: "#0e0e10", sub: "#53535f", border: "#dedee3" },
] as const;

/** 同梱のダミーエモート（このツール用に描いた単純な図形）。 */
function Dummy({ kind, size }: { kind: "smile" | "heart"; size: number }) {
  return (
    <svg viewBox="0 0 28 28" width={size} height={size} aria-hidden className="shrink-0">
      {kind === "smile" ? (
        <>
          <circle cx="14" cy="14" r="12" fill="#ffd166" stroke="#b7791f" strokeWidth="1.5" />
          <circle cx="10" cy="11.5" r="1.7" fill="#3b2f14" />
          <circle cx="18" cy="11.5" r="1.7" fill="#3b2f14" />
          <path d="M8.5 16.5c1.6 3 9.4 3 11 0" fill="none" stroke="#3b2f14" strokeWidth="1.8" strokeLinecap="round" />
        </>
      ) : (
        <path d="M14 24.5 4.2 14.6a6 6 0 0 1 8.5-8.5L14 7.4l1.3-1.3a6 6 0 0 1 8.5 8.5z" fill="#ef476f" stroke="#9d1f3f" strokeWidth="1.5" strokeLinejoin="round" />
      )}
    </svg>
  );
}

export default function ChatPreview({ src, size, label }: ChatPreviewProps) {
  const emote = (key: string) => (
    // eslint-disable-next-line @next/next/no-img-element -- 生成済みの data / blob URL をそのまま実寸で出す
    <img key={key} src={src} alt="" width={size} height={size} draggable={false} className="shrink-0" style={{ width: size, height: size }} />
  );
  return (
    <div className="mt-3" role="group" aria-label={`${label} のチャットでの見え方（${size}px、暗い背景と明るい背景）`}>
      <p className="text-[10px] text-studio-muted mb-1.5">チャットでの見え方（{size}px）</p>
      <div className="grid grid-cols-1 gap-2">
        {THEMES.map((t) => (
          <div key={t.id} className="rounded-[8px] px-2 py-1.5 min-w-0 overflow-hidden" style={{ background: t.bg, color: t.text, border: `1px solid ${t.border}` }}>
            <p className="text-[9px] mb-1" style={{ color: t.sub }}>{t.name}</p>
            <div className="space-y-1 text-[12px] leading-none">
              <p className="flex items-center gap-1 whitespace-nowrap" style={{ minHeight: size }}>
                <b style={{ color: t.id === "dark" ? "#c4a4ee" : "#6441a5" }}>viewer_01</b>
                <span>ないす</span>
                {emote("e1")}
                <span>それな</span>
              </p>
              <p className="flex items-center gap-1 whitespace-nowrap" style={{ minHeight: size }}>
                <b style={{ color: t.id === "dark" ? "#7fd4a6" : "#1f7a4d" }}>viewer_02</b>
                {emote("e2")}
                {emote("e3")}
                {emote("e4")}
              </p>
              <p className="flex items-center gap-1 whitespace-nowrap" style={{ minHeight: size }}>
                <b style={{ color: t.id === "dark" ? "#f0b27a" : "#a8581a" }}>viewer_03</b>
                <Dummy kind="smile" size={size} />
                {emote("e5")}
                <Dummy kind="heart" size={size} />
              </p>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
