"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ANIMATION_CATEGORIES, ANIMATION_LIST } from "@/lib/animations/catalog";
import { FRAME_COUNT, SPEED_DELAY, getFrameGenerator } from "@/lib/animations";
import {
  addSetItem, clearItemOverride, composeItemConfig, enabledCount, hasOverride, removeSetItem, setItemEnabled, setItemOverride, updateSetItem,
  SET_MAX_ITEMS, SET_TEXT_MAX, type EmoteSetItem,
} from "@/lib/set/emote-set";
import { renderSetThumb, sourceVersionOf } from "@/lib/set/render";
import type { AnimationSpeed, AnimationType, EmoteConfig, TextPosition } from "@/types/emote";
import { inputCls, secondaryBtn, textBtn } from "@/components/ui/classes";

interface Props {
  base: EmoteConfig;
  items: EmoteSetItem[];
  onItemsChange: (items: EmoteSetItem[]) => void;
  source: HTMLCanvasElement | null;
  sub: HTMLCanvasElement | null;
  watermark: boolean;
  /** 同時に「使う」にできる数（低メモリ端末では 5）。 */
  maxEnabled: number;
  /** 表示中だけ見本を作る（隠れている間は何もしない）。 */
  active: boolean;
  onGoExport: () => void;
}

const THUMB = 112;
const POSITIONS: { value: TextPosition; label: string }[] = [
  { value: "top", label: "上" },
  { value: "center", label: "中央" },
  { value: "bottom", label: "下" },
];
const SPEEDS: { value: AnimationSpeed; label: string }[] = [
  { value: "slow", label: "ゆっくり" },
  { value: "normal", label: "ふつう" },
  { value: "fast", label: "はやい" },
];

/**
 * セットで作る（docs/14 §B-2）。今の画像と飾りを土台に、文字と動きの組み合わせを並べる。
 * 見本は 112px の静止画を全件。動きを再生するのは選択中とホバー／フォーカス中の最大 2 件。
 */
export default function SetBuilder({ base, items, onItemsChange, source, sub, watermark, maxEnabled, active, onGoExport }: Props) {
  const [thumbs, setThumbs] = useState<Record<string, { key: string; url: string }>>({});
  const [selected, setSelected] = useState<string | null>(null);
  const [hovered, setHovered] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const configs = useMemo(() => items.map((item) => ({ item, config: composeItemConfig(base, item) })), [base, items]);
  const thumbsRef = useRef(thumbs);
  useEffect(() => {
    thumbsRef.current = thumbs;
  }, [thumbs]);

  // 静止画の見本を 1 件ずつ作る（1 件ごとに画面へ処理を返す）。設定が同じものは作り直さない。
  useEffect(() => {
    if (!active || !source) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      for (const { item, config } of configs) {
        if (cancelled) return;
        const key = JSON.stringify([config, watermark, sourceVersionOf(source), sourceVersionOf(sub)]); // 素材が変われば作り直す
        if (thumbsRef.current[item.id]?.key === key) continue;
        try {
          const c = renderSetThumb(source, config, THUMB, sub, watermark);
          const url = c.toDataURL("image/png");
          c.width = 0;
          c.height = 0;
          if (cancelled) return;
          setThumbs((prev) => ({ ...prev, [item.id]: { key, url } }));
        } catch {
          /* 作れなかった項目は見本なしのまま */
        }
        await new Promise((r) => setTimeout(r, 0));
      }
    }, 120);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [active, source, sub, watermark, configs]);

  const used = enabledCount(items);
  const playing = new Set([selected, hovered].filter((v): v is string => !!v));

  const toggle = (item: EmoteSetItem) => {
    const next = setItemEnabled(items, item.id, !item.enabled, maxEnabled);
    if (next === items && !item.enabled) {
      setNote(`同時に使えるのは ${maxEnabled} 個までです。ほかの項目を外すと追加できます。`);
      return;
    }
    setNote(null);
    onItemsChange(next);
  };

  return (
    <section className="bg-studio-surface border border-studio-stroke rounded-studio p-4 md:p-5" aria-labelledby="set-title">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="set-title" className="text-[15px] font-bold">セットの中身</h2>
        <p className="text-[12px] text-studio-muted" role="status" aria-live="polite">
          {used} 個を使う（最大 {maxEnabled} 個）
        </p>
      </div>
      <p className="text-[11px] text-studio-muted mt-1 leading-relaxed">
        文字と動きは項目ごとに決めます。フチ・フォント・色は下の設定を変えると、全部の項目に反映されます。
      </p>
      {note && <p className="mt-2 text-[11px] text-studio-warn" role="status">{note}</p>}

      <ul className="mt-3 grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">
        {configs.map(({ item, config }) => {
          const overridden = hasOverride(item);
          const isEditing = editing === item.id;
          return (
            <li
              key={item.id}
              className={`rounded-[12px] border p-3 ${item.enabled ? "border-[#5b4580] bg-[#221d2c]" : "border-[#3b3543] bg-[#1b1a21] opacity-70 focus-within:opacity-100 hover:opacity-100"} ${selected === item.id ? "outline outline-1 outline-studio-accent" : ""}`}
              onMouseEnter={() => setHovered(item.id)}
              onMouseLeave={() => setHovered((h) => (h === item.id ? null : h))}
              onFocus={() => setHovered(item.id)}
              onBlur={() => setHovered((h) => (h === item.id ? null : h))}
            >
              <div className="flex gap-3">
                <button
                  type="button"
                  onClick={() => setSelected((s) => (s === item.id ? null : item.id))}
                  aria-pressed={selected === item.id}
                  aria-label={`${item.name} の動きを${selected === item.id ? "止める" : "再生する"}`}
                  className="shrink-0 w-[84px] h-[84px] rounded-[10px] grid place-items-center bg-[repeating-conic-gradient(#2a2830_0%_25%,#211f27_0%_50%)] bg-[length:14px_14px] overflow-hidden"
                >
                  <SetThumb url={thumbs[item.id]?.url ?? null} config={config} source={source} sub={sub} watermark={watermark} play={active && playing.has(item.id)} />
                </button>
                <div className="min-w-0 flex-1">
                  <label className="flex items-center gap-2 min-h-[30px] text-[13px] font-bold cursor-pointer">
                    <input type="checkbox" checked={item.enabled} onChange={() => toggle(item)} className="w-4 h-4 accent-[#c9b3ff]" />
                    <span className="truncate">{item.name}</span>
                    <span className="ml-auto text-[10px] font-normal text-studio-muted">{item.enabled ? "使う" : "使わない"}</span>
                  </label>
                  <input
                    type="text"
                    value={item.text}
                    maxLength={SET_TEXT_MAX}
                    placeholder="文字なし"
                    aria-label={`${item.name} の文字`}
                    onChange={(e) => onItemsChange(updateSetItem(items, item.id, { text: e.target.value }))}
                    className={`${inputCls} min-h-[36px] py-1.5 text-[12px] mt-1`}
                  />
                  <select
                    value={item.animation}
                    aria-label={`${item.name} の動き`}
                    onChange={(e) => onItemsChange(updateSetItem(items, item.id, { animation: e.target.value as AnimationType }))}
                    className={`${inputCls} min-h-[36px] py-1.5 text-[12px] mt-1.5`}
                  >
                    <option value="none">動きなし（PNG）</option>
                    {ANIMATION_CATEGORIES.map((cat) => (
                      <optgroup key={cat.id} label={cat.label}>
                        {ANIMATION_LIST.filter((a) => a.category === cat.id).map((a) => (
                          <option key={a.id} value={a.id}>{a.label}</option>
                        ))}
                      </optgroup>
                    ))}
                  </select>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-x-2 mt-1.5">
                <button type="button" className={textBtn} aria-expanded={isEditing} onClick={() => setEditing(isEditing ? null : item.id)}>
                  {isEditing ? "個別の編集を閉じる" : "個別に編集"}
                </button>
                {overridden && <span className="text-[10px] px-2 py-0.5 rounded-full border border-[#7a6230] text-studio-warn">個別設定あり</span>}
                <button type="button" className={`${textBtn} ml-auto text-studio-muted`} onClick={() => onItemsChange(removeSetItem(items, item.id))} aria-label={`${item.name} を一覧から削除`}>
                  削除
                </button>
              </div>
              {isEditing && (
                <div className="mt-2 pt-3 border-t border-[#3b3543] grid grid-cols-2 gap-x-3 gap-y-2.5 text-[11px]">
                  <label className="col-span-2">
                    <span className="block text-studio-muted mb-1">名前（ファイル名に使います）</span>
                    <input type="text" value={item.name} maxLength={16} onChange={(e) => onItemsChange(updateSetItem(items, item.id, { name: e.target.value }))} className={`${inputCls} min-h-[36px] py-1.5 text-[12px]`} />
                  </label>
                  <label>
                    <span className="block text-studio-muted mb-1">文字の位置</span>
                    <select value={config.text.position} onChange={(e) => onItemsChange(setItemOverride(items, item.id, { text: { position: e.target.value as TextPosition } }))} className={`${inputCls} min-h-[36px] py-1.5 text-[12px]`}>
                      {POSITIONS.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
                    </select>
                  </label>
                  <label>
                    <span className="block text-studio-muted mb-1">動きの速さ</span>
                    <select value={config.animation.speed} onChange={(e) => onItemsChange(setItemOverride(items, item.id, { animation: { speed: e.target.value as AnimationSpeed } }))} className={`${inputCls} min-h-[36px] py-1.5 text-[12px]`}>
                      {SPEEDS.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
                    </select>
                  </label>
                  <label>
                    <span className="block text-studio-muted mb-1">文字の大きさ（{config.text.fontSize}）</span>
                    <input type="range" min={12} max={72} step={2} value={config.text.fontSize} onChange={(e) => onItemsChange(setItemOverride(items, item.id, { text: { fontSize: Number(e.target.value) } }))} className="w-full accent-[#c9b3ff]" />
                  </label>
                  <label>
                    <span className="block text-studio-muted mb-1">文字の色</span>
                    <input type="color" value={config.text.fillColor} onChange={(e) => onItemsChange(setItemOverride(items, item.id, { text: { fillColor: e.target.value } }))} className="w-full h-[36px] rounded-[8px] bg-studio-bg border border-studio-stroke" />
                  </label>
                  <p className="col-span-2 text-[10px] text-studio-muted leading-relaxed">
                    ここで変えた項目は、全体の設定を変えても上書きされません。
                    {overridden && (
                      <button type="button" className={`${textBtn} ml-1`} onClick={() => onItemsChange(clearItemOverride(items, item.id))}>
                        全体の設定に合わせる
                      </button>
                    )}
                  </p>
                </div>
              )}
            </li>
          );
        })}
      </ul>

      <div className="mt-4 flex flex-wrap items-center gap-3">
        <button
          type="button"
          className={`${secondaryBtn} min-h-[40px] text-[12px]`}
          disabled={items.length >= SET_MAX_ITEMS}
          onClick={() => {
            const next = addSetItem(items, maxEnabled);
            onItemsChange(next);
            setEditing(next[next.length - 1]?.id ?? null);
          }}
        >
          ＋ 自分で追加
        </button>
        <button type="button" className={`${textBtn} ml-auto`} disabled={used === 0} onClick={onGoExport}>
          {used} 個をまとめて保存へ →
        </button>
      </div>
    </section>
  );
}

/** 見本 1 件。play のときだけ 112px のコマを作って再生し、止めたら捨てる。 */
function SetThumb({ url, config, source, sub, watermark, play }: { url: string | null; config: EmoteConfig; source: HTMLCanvasElement | null; sub: HTMLCanvasElement | null; watermark: boolean; play: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const animated = config.animation.type !== "none";
  const running = play && animated && !!source;

  useEffect(() => {
    if (!running || !source) return;
    const generator = getFrameGenerator(config.animation.type);
    const el = canvasRef.current;
    if (!generator || !el) return;
    let frames: HTMLCanvasElement[] = [];
    let baseCanvas: HTMLCanvasElement | null = null;
    let timer: ReturnType<typeof setInterval> | null = null;
    try {
      baseCanvas = renderSetThumb(source, config, THUMB, sub, watermark);
      for (let i = 0; i < FRAME_COUNT; i++) frames.push(generator(baseCanvas, i, FRAME_COUNT));
      const ctx = el.getContext("2d");
      let i = 0;
      const draw = () => {
        if (!ctx) return;
        ctx.clearRect(0, 0, THUMB, THUMB);
        ctx.drawImage(frames[i % frames.length], 0, 0, THUMB, THUMB);
        i++;
      };
      draw();
      timer = setInterval(draw, SPEED_DELAY[config.animation.speed]);
    } catch {
      /* 再生できないときは静止画のまま */
    }
    return () => {
      if (timer) clearInterval(timer);
      for (const f of frames) {
        if (f !== baseCanvas) {
          f.width = 0;
          f.height = 0;
        }
      }
      frames = [];
      if (baseCanvas) {
        baseCanvas.width = 0;
        baseCanvas.height = 0;
      }
    };
  }, [running, source, sub, watermark, config]);

  return (
    <>
      <canvas ref={canvasRef} width={THUMB} height={THUMB} className="w-[76px] h-[76px]" hidden={!running} aria-hidden />
      {!running &&
        (url ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={url} alt="" className="w-[76px] h-[76px]" />
        ) : (
          <span className="text-[10px] text-studio-muted">準備中</span>
        ))}
    </>
  );
}
