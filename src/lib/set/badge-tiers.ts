/**
 * バッジの段階セット（docs/14 §B-7）。同じ画像から、継続月数ごとのバッジをまとめて作る。
 * 段階ごとに変わるのは背景色と縁の色だけ（18px で判別できない装飾や数字は入れない）。
 *
 * Twitch 公式（Subscriber Badge Guide、2026-12-10 確認）:
 *   https://help.twitch.tv/s/article/subscriber-badge-guide
 *   - 18 / 36 / 72px の PNG、透過背景、1 ファイル 25KB 以内
 *   - 収益化済みの配信者は 1 年までの枠から始まり、在籍に応じて増える
 *   どの月数の枠があるかは同ページに一覧が無いため、初期値は仕様書の 6 段階（〜1 年）にとどめ、
 *   実際の枠はダッシュボードの一覧に合わせて編集してもらう。
 */
import type { BadgeSettings } from "@/types/emote";

export const BADGE_TIER_MAX = 12;
export const BADGE_MAX_BYTES = 25 * 1024;

export interface BadgeTier {
  /** ファイル名に使う（英数字）。 */
  id: string;
  label: string;
  bgColor: string;
  outlineColor: string;
}

/** 段階が進むほど目立つ並び（グレー → 緑 → 青 → 紫 → 金 → 赤）。 */
export const INITIAL_BADGE_TIERS: readonly BadgeTier[] = [
  { id: "1m", label: "1か月", bgColor: "#7C828D", outlineColor: "#FFFFFF" },
  { id: "2m", label: "2か月", bgColor: "#2FBF71", outlineColor: "#FFFFFF" },
  { id: "3m", label: "3か月", bgColor: "#3B82F6", outlineColor: "#FFFFFF" },
  { id: "6m", label: "6か月", bgColor: "#9147FF", outlineColor: "#FFFFFF" },
  { id: "9m", label: "9か月", bgColor: "#F5B301", outlineColor: "#FFF3C4" },
  { id: "12m", label: "1年", bgColor: "#FF4D6D", outlineColor: "#FFE08A" },
];

export const initialBadgeTiers = (): BadgeTier[] => INITIAL_BADGE_TIERS.map((t) => ({ ...t }));

/** その段階のバッジ設定。形・余白・縁の太さは共通設定のまま、色だけ変える。 */
export function tierBadgeSettings(base: BadgeSettings, tier: BadgeTier): BadgeSettings {
  return { ...base, enabled: true, bgTransparent: false, bgColor: tier.bgColor, outlineColor: tier.outlineColor };
}

export const badgeZipPath = (id: string, size: number): string => `badge_${id}/badge_${id}_${size}.png`;

/** ZIP の構成（段階 × 72 / 36 / 18）。 */
export function planBadgeFiles(tiers: readonly BadgeTier[], sizes: readonly number[]): { tierId: string; size: number; path: string }[] {
  return tiers.flatMap((t) => sizes.map((size) => ({ tierId: t.id, size, path: badgeZipPath(t.id, size) })));
}

export function addBadgeTier(tiers: readonly BadgeTier[]): BadgeTier[] {
  if (tiers.length >= BADGE_TIER_MAX) return tiers as BadgeTier[];
  let n = tiers.length + 1;
  while (tiers.some((t) => t.id === `t${n}`)) n++;
  return [...tiers, { id: `t${n}`, label: `段階${tiers.length + 1}`, bgColor: "#9147FF", outlineColor: "#FFFFFF" }];
}

export function removeBadgeTier(tiers: readonly BadgeTier[], id: string): BadgeTier[] {
  return tiers.length <= 1 ? (tiers as BadgeTier[]) : tiers.filter((t) => t.id !== id);
}

export function updateBadgeTier(tiers: readonly BadgeTier[], id: string, patch: Partial<Omit<BadgeTier, "id">>): BadgeTier[] {
  return tiers.map((t) => (t.id === id ? { ...t, ...patch, label: (patch.label ?? t.label).slice(0, 12) } : t));
}
