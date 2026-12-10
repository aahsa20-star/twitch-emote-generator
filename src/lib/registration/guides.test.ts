import { describe, expect, it } from "vitest";
import { PLATFORMS } from "@/lib/download/profiles";
import { registrationGuide } from "./guides";

describe("registrationGuide (C07)", () => {
  it("すべての保存先に、3〜5 手順と https の入口がある", () => {
    for (const platform of PLATFORMS) for (const format of ["png", "gif"] as const) {
      const g = registrationGuide(platform, format);
      expect(g.platform).toBe(platform);
      expect(g.steps.length).toBeGreaterThanOrEqual(3);
      expect(g.steps.length).toBeLessThanOrEqual(5);
      expect(g.url.startsWith("https://")).toBe(true);
      expect(g.source.startsWith("https://")).toBe(true);
      expect(g.naming.length).toBeGreaterThan(0);
      expect(g.review.length).toBeGreaterThan(0);
    }
  });

  it("リンクは一般の入口で、利用者の ID・クエリ・断片を含まない", () => {
    for (const platform of PLATFORMS) {
      const u = new URL(registrationGuide(platform, "png").url);
      expect(u.search).toBe("");
      expect(u.hash).toBe("");
      expect(u.username + u.password).toBe("");
      expect(u.pathname).not.toMatch(/\/u\/|\/users?\/|\d{5,}/);
    }
  });

  it("保存先ごとに行き先が違い、Twitch は使える条件と代わりの選択肢に触れる", () => {
    const hosts = PLATFORMS.map((p) => new URL(registrationGuide(p, "png").url).host);
    expect(new Set(hosts).size).toBe(PLATFORMS.length);
    expect(registrationGuide("twitch", "png").note).toMatch(/アフィリエイト.*7TV \/ BTTV \/ FFZ/);
    expect(registrationGuide("twitch", "gif").steps.join("")).toContain("GIF");
    expect(registrationGuide("twitch", "png").steps.join("")).toContain("PNG");
  });
});
