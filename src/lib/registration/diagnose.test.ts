import { describe, expect, it } from "vitest";
import { analyzePixels, diagnose, fixPatch, type CheckItem, type PixelImage } from "./diagnose";
import { PLATFORM_LIMITS } from "@/lib/download/profiles";
import type { EmoteConfig } from "@/types/emote";

/** size×size の画像。中央に side×side の塗り（rgb）を置き、任意で 1px の縁色を付ける。 */
function square(size: number, side: number, rgb: [number, number, number], edge?: [number, number, number]): PixelImage {
  const data = new Uint8ClampedArray(size * size * 4);
  const o = Math.floor((size - side) / 2);
  for (let y = o; y < o + side; y++) for (let x = o; x < o + side; x++) {
    const onEdge = x === o || y === o || x === o + side - 1 || y === o + side - 1;
    const c = edge && onEdge ? edge : rgb;
    const i = (y * size + x) * 4;
    data[i] = c[0]; data[i + 1] = c[1]; data[i + 2] = c[2]; data[i + 3] = 255;
  }
  return { data, size };
}
const byId = (items: CheckItem[], id: string) => items.find((i) => i.id === id);
const base = { platform: "twitch" as const, format: "png" as const, current: true, frameCount: null, hasText: false };
const files = (bytes: number | null) => [28, 56, 112].map((size) => ({ size, bytes }));

describe("analyzePixels / diagnose — 見え方 (C01, C02)", () => {
  it("余白が多すぎる素材を検出し、十分な大きさなら問題なし", () => {
    const small = diagnose({ ...base, files: files(1000), findings: analyzePixels(square(28, 8, [200, 60, 60]), false) });
    expect(byId(small, "margin")?.state).toBe("warn");
    expect(byId(small, "margin")?.fixes).toEqual(["tighten-margin"]);
    const big = diagnose({ ...base, files: files(1000), findings: analyzePixels(square(28, 24, [200, 60, 60]), false) });
    expect(byId(big, "margin")?.state).toBe("ok");
  });

  it("暗い背景でだけ見えにくい素材（暗い縁）", () => {
    const items = diagnose({ ...base, files: files(1000), findings: analyzePixels(square(28, 22, [20, 20, 24]), false) });
    expect(byId(items, "outline-dark")?.state).toBe("warn");
    expect(byId(items, "outline-dark")?.fixes).toEqual(["white-outline"]);
    expect(byId(items, "outline-light")?.state).toBe("ok");
  });

  it("明るい背景でだけ見えにくい素材（明るい縁）", () => {
    const items = diagnose({ ...base, files: files(1000), findings: analyzePixels(square(28, 22, [250, 250, 250]), false) });
    expect(byId(items, "outline-light")?.state).toBe("warn");
    expect(byId(items, "outline-light")?.fixes).toEqual(["black-outline"]);
    expect(byId(items, "outline-dark")?.state).toBe("ok");
  });

  it("中間色の縁はどちらの背景でも問題なし。白フチを付けた暗い絵は暗い背景で問題なし", () => {
    const mid = diagnose({ ...base, files: files(1000), findings: analyzePixels(square(28, 22, [145, 70, 255]), false) });
    expect(byId(mid, "outline-dark")?.state).toBe("ok");
    expect(byId(mid, "outline-light")?.state).toBe("ok");
    const outlined = diagnose({ ...base, files: files(1000), findings: analyzePixels(square(28, 22, [20, 20, 24], [255, 255, 255]), false) });
    expect(byId(outlined, "outline-dark")?.state).toBe("ok");
  });

  it("潰れた文字（文字領域が単色）を検出し、文字なしなら項目を出さない", () => {
    const flat = diagnose({ ...base, hasText: true, files: files(1000), findings: analyzePixels(square(28, 24, [120, 120, 120]), true, "bottom") });
    expect(byId(flat, "text")?.state).toBe("warn");
    expect(byId(flat, "text")?.fixes).toEqual(["bigger-text", "thicker-text-stroke"]);
    // 文字領域に白黒の縞 → 分散が大きい
    const img = square(28, 24, [120, 120, 120]);
    const d = img.data as Uint8ClampedArray;
    for (let y = 19; y < 26; y++) for (let x = 2; x < 26; x++) {
      const v = x % 2 ? 255 : 0;
      const i = (y * 28 + x) * 4;
      d[i] = v; d[i + 1] = v; d[i + 2] = v;
    }
    const sharp = diagnose({ ...base, hasText: true, files: files(1000), findings: analyzePixels(img, true, "bottom") });
    expect(byId(sharp, "text")?.state).toBe("ok");
    expect(byId(diagnose({ ...base, files: files(1000), findings: analyzePixels(img, false) }), "text")).toBeUndefined();
  });
});

describe("diagnose — 容量・寸法・フレーム・未確認", () => {
  const ok = analyzePixels(square(28, 22, [145, 70, 255]), false);

  it("Twitch の GIF は各ファイル 512KB、PNG は 100KB を上限にする (C04, C05 の前提)", () => {
    expect(PLATFORM_LIMITS.twitch).toEqual({ pngMaxBytes: 100 * 1024, gifMaxBytes: 512 * 1024, gifMaxFrames: 60 });
    const over = diagnose({ ...base, format: "gif", frameCount: 20, findings: ok, files: [{ size: 28, bytes: 30_000 }, { size: 56, bytes: 200_000 }, { size: 112, bytes: 600_000 }] });
    expect(byId(over, "bytes")?.state).toBe("warn");
    expect(byId(over, "bytes")?.detail).toContain("112px");
    expect(byId(over, "bytes")?.detail).not.toContain("56px");
    const within = diagnose({ ...base, format: "gif", frameCount: 20, findings: ok, files: files(500_000) });
    expect(byId(within, "bytes")?.state).toBe("ok");
    // PNG は 100KB
    expect(byId(diagnose({ ...base, findings: ok, files: files(90_000) }), "bytes")?.state).toBe("ok");
    expect(byId(diagnose({ ...base, findings: ok, files: files(120_000) }), "bytes")?.state).toBe("warn");
  });

  it("上限を確認していないサービス・項目は出さない (C04)", () => {
    const run = (platform: "discord" | "7tv" | "bttv" | "ffz", bytes: number) => {
      const sizes = platform === "7tv" ? [32, 64, 96, 128] : platform === "bttv" ? [28, 56, 112] : [32, 64, 128];
      return diagnose({ ...base, platform, format: "gif", frameCount: 20, findings: ok, files: sizes.map((size) => ({ size, bytes })) });
    };
    for (const platform of ["bttv", "ffz"] as const) {
      const items = run(platform, 9_000_000);
      expect(byId(items, "bytes")).toBeUndefined();
      expect(byId(items, "frames")).toBeUndefined();
      expect(byId(items, "dimensions")?.state).toBe("ok");
    }
    // Discord: 256KB。フレーム数の上限は公式に記載がないので出さない
    expect(byId(run("discord", 300_000), "bytes")?.state).toBe("warn");
    expect(byId(run("discord", 200_000), "bytes")?.state).toBe("ok");
    expect(byId(run("discord", 200_000), "frames")).toBeUndefined();
    // 7TV: 7MB・1000 フレーム
    expect(byId(run("7tv", 6_000_000), "bytes")?.state).toBe("ok");
    expect(byId(run("7tv", 8_000_000), "bytes")?.state).toBe("warn");
    expect(byId(run("7tv", 1000), "frames")?.state).toBe("ok");
  });

  it("フレーム数: 上限超過は注意、数えていない素材は未確認、PNG では出さない", () => {
    expect(byId(diagnose({ ...base, format: "gif", frameCount: 20, findings: ok, files: files(1000) }), "frames")?.state).toBe("ok");
    expect(byId(diagnose({ ...base, format: "gif", frameCount: 61, findings: ok, files: files(1000) }), "frames")?.state).toBe("warn");
    expect(byId(diagnose({ ...base, format: "gif", frameCount: null, findings: ok, files: files(1000) }), "frames")?.state).toBe("unknown");
    expect(byId(diagnose({ ...base, findings: ok, files: files(1000) }), "frames")).toBeUndefined();
  });

  it("寸法の不一致は注意", () => {
    const items = diagnose({ ...base, findings: ok, files: [{ size: 32, bytes: 1 }, { size: 64, bytes: 1 }, { size: 128, bytes: 1 }] });
    expect(byId(items, "dimensions")?.state).toBe("warn");
  });

  it("出力が更新中・未生成・解析不能のときは未確認にし、注意も問題なしも出さない", () => {
    for (const input of [
      { ...base, current: false, findings: ok, files: files(9_000_000) },
      { ...base, findings: ok, files: [] },
    ]) {
      const items = diagnose(input);
      expect(items.length).toBeGreaterThan(0);
      expect(items.every((i) => i.state === "unknown" && i.fixes.length === 0)).toBe(true);
    }
    // 出力はあるが画素を読めなかった・バイト数が無い: 寸法だけは分かる。見え方と容量は未確認
    const partial = diagnose({ ...base, hasText: true, findings: null, files: files(null) });
    expect(byId(partial, "dimensions")?.state).toBe("ok");
    expect(partial.filter((i) => i.id !== "dimensions").every((i) => i.state === "unknown")).toBe(true);
    expect(partial.map((i) => i.id)).toEqual(["bytes", "dimensions", "margin", "outline-dark", "outline-light", "text"]);
  });
});

describe("fixPatch — 設定を 1 か所だけ変え、undo で戻る (C03)", () => {
  const config = {
    outline: { style: "none", width: 4, color: "#ffffff" },
    text: { fontSize: 24, outlineWidth: 3 },
    padding: 0.02,
    contentScale: 1,
  } as unknown as EmoteConfig;
  const apply = (c: EmoteConfig, p: object): EmoteConfig => {
    const next = { ...c } as Record<string, unknown>;
    for (const [k, v] of Object.entries(p)) next[k] = v && typeof v === "object" ? { ...(c as unknown as Record<string, object>)[k], ...v } : v;
    return next as unknown as EmoteConfig;
  };

  it.each(["tighten-margin", "white-outline", "black-outline", "bigger-text", "thicker-text-stroke"] as const)("%s", (fix) => {
    const r = fixPatch(config, fix);
    expect(r).not.toBeNull();
    expect(Object.keys(r!.patch)).toHaveLength(1);
    const changed = apply(config, r!.patch);
    expect(changed).not.toEqual(config);
    expect(apply(changed, r!.undo)).toEqual(config);
  });

  it("余白はまず padding を 0 に、すでに 0 なら絵を大きくする。上限では null", () => {
    expect(fixPatch(config, "tighten-margin")!.patch).toEqual({ padding: 0 });
    expect(fixPatch({ ...config, padding: 0 }, "tighten-margin")!.patch).toEqual({ contentScale: 1.2 });
    expect(fixPatch({ ...config, padding: 0, contentScale: 2 }, "tighten-margin")).toBeNull();
  });

  it("すでに同じ設定・上限のときは null", () => {
    expect(fixPatch({ ...config, outline: { ...config.outline, style: "white" } }, "white-outline")).toBeNull();
    expect(fixPatch({ ...config, text: { ...config.text, fontSize: 72 } }, "bigger-text")).toBeNull();
    expect(fixPatch({ ...config, text: { ...config.text, outlineWidth: 10 } }, "thicker-text-stroke")).toBeNull();
  });
});
