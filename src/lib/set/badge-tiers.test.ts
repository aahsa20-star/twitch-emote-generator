import { describe, expect, it } from "vitest";
import { BADGE_PROFILE } from "@/lib/download/profiles";
import { DEFAULT_BADGE_SETTINGS } from "@/types/emote";
import { addBadgeTier, badgeZipPath, initialBadgeTiers, planBadgeFiles, removeBadgeTier, tierBadgeSettings, updateBadgeTier, BADGE_TIER_MAX } from "./badge-tiers";

describe("バッジの段階セット (B-7)", () => {
  it("初期は 6 段階で、ID は英数字・色はすべて違う", () => {
    const tiers = initialBadgeTiers();
    expect(tiers.map((t) => t.label)).toEqual(["1か月", "2か月", "3か月", "6か月", "9か月", "1年"]);
    for (const t of tiers) expect(t.id).toMatch(/^[a-z0-9]+$/);
    expect(new Set(tiers.map((t) => t.bgColor)).size).toBe(6);
  });
  it("段階で変わるのは背景色と縁の色だけ", () => {
    const base = { ...DEFAULT_BADGE_SETTINGS, shape: "rounded" as const, padding: 5, outlineWidth: 4, bgTransparent: true };
    const s = tierBadgeSettings(base, initialBadgeTiers()[4]);
    expect(s).toEqual({ ...base, enabled: true, bgTransparent: false, bgColor: "#F5B301", outlineColor: "#FFF3C4" });
    expect(base.bgTransparent).toBe(true); // 元は変えない
  });
  it("ZIP は badge_{段階}/badge_{段階}_{サイズ}.png で、段階 × 3 サイズ", () => {
    const files = planBadgeFiles(initialBadgeTiers(), BADGE_PROFILE.sizes);
    expect(files).toHaveLength(18);
    expect(new Set(files.map((f) => f.path)).size).toBe(18);
    expect(badgeZipPath("6m", 72)).toBe("badge_6m/badge_6m_72.png");
    expect(files.every((f) => f.path.endsWith(".png"))).toBe(true);
  });
  it("追加・削除・変更ができ、上限と最後の 1 つで止まる", () => {
    let tiers = initialBadgeTiers();
    for (let i = 0; i < 20; i++) tiers = addBadgeTier(tiers);
    expect(tiers).toHaveLength(BADGE_TIER_MAX);
    expect(new Set(tiers.map((t) => t.id)).size).toBe(BADGE_TIER_MAX);
    tiers = updateBadgeTier(tiers, "1m", { label: "はじめてのサブスク記念バッジ", bgColor: "#000000" });
    expect(tiers[0]).toMatchObject({ id: "1m", label: "はじめてのサブスク記念バ", bgColor: "#000000" });
    let one = initialBadgeTiers().slice(0, 1);
    one = removeBadgeTier(one, "1m");
    expect(one).toHaveLength(1);
    expect(removeBadgeTier(initialBadgeTiers(), "2m").map((t) => t.id)).toEqual(["1m", "3m", "6m", "9m", "12m"]);
  });
});
