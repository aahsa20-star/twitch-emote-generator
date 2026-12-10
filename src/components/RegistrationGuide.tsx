"use client";

import { GUIDE_CHECKED_AT, registrationGuide } from "@/lib/registration/guides";
import type { FileFormat, Platform } from "@/lib/download/profiles";
import { PLATFORM_LABELS } from "@/lib/ui/export-plan";

/**
 * 登録ガイド（docs/14 §C-5）。保存後は開いた状態で、保存前は折りたたんで出す。
 * 外部リンクは一般の入口だけ（利用者の情報を URL に入れない）。
 */
export default function RegistrationGuide({ platform, format, saved }: { platform: Platform; format: FileFormat; saved: boolean }) {
  const g = registrationGuide(platform, format);
  return (
    // key: 保存直後に開いた状態へ切り替える（details は開閉を自分で持つため作り直す）
    <details key={`${platform}:${saved}`} open={saved} className="mt-4 rounded-[12px] border border-[#3b3543] bg-[#1b1a21] px-3.5 py-3 text-[12px]">
      <summary className="cursor-pointer min-h-[30px] font-bold text-[13px]">
        {saved ? "次は" : ""}{PLATFORM_LABELS[platform]} に登録する
      </summary>
      <ol className="list-decimal pl-5 mt-2 space-y-1.5 text-studio-text leading-relaxed">
        {g.steps.map((s) => (
          <li key={s}>{s}</li>
        ))}
      </ol>
      <dl className="mt-3 space-y-1.5 text-[11px] text-studio-muted leading-relaxed">
        <div>
          <dt className="inline font-semibold text-studio-text">名前: </dt>
          <dd className="inline">{g.naming}</dd>
        </div>
        <div>
          <dt className="inline font-semibold text-studio-text">反映: </dt>
          <dd className="inline">{g.review}</dd>
        </div>
      </dl>
      {g.note && <p className="mt-2 text-[11px] text-studio-muted leading-relaxed">{g.note}</p>}
      <a
        href={g.url}
        target="_blank"
        rel="noopener noreferrer"
        className="mt-3 inline-flex items-center min-h-[38px] px-3.5 rounded-[10px] border border-[#5b4580] bg-[#2a2140] text-[12px] text-studio-text hover:underline"
      >
        {g.linkLabel}
        <span className="ml-1.5" aria-hidden>↗</span>
      </a>
      <p className="mt-2 text-[10px] text-studio-muted">
        {GUIDE_CHECKED_AT} 時点の
        <a href={g.source} target="_blank" rel="noopener noreferrer" className="underline mx-0.5">公式の案内</a>
        をもとにしています。画面の表記は変わることがあります。
      </p>
    </details>
  );
}
