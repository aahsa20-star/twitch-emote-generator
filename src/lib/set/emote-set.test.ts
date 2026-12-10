import { describe, expect, it } from "vitest";
import { ANIMATION_LIST } from "@/lib/animations/catalog";
import { EXPORT_PROFILES, PLATFORMS } from "@/lib/download/profiles";
import { DEFAULT_BADGE_SETTINGS, type EmoteConfig } from "@/types/emote";
import {
  addSetItem, clearItemOverride, composeItemConfig, enabledCount, hasOverride, initialSetItems, itemAliases, normalizeAlias, planSetFiles,
  removeSetItem, findOverLimit, reviveSetItems, setItemEnabled, setItemOverride, setOutputKey, updateSetItem, SET_MAX_ENABLED, SET_MAX_ITEMS,
} from "./emote-set";

const base: EmoteConfig = {
  outline: { style: "white", width: 6, color: "#FFFFFF" },
  frame: { type: "none" },
  subImage: { mode: "none", scale: 0.4, offsetX: 0, offsetY: 0 },
  text: { preset: "gg", customText: "元の文字", font: "Dela Gothic One", fillColor: "#ff0000", strokeColor: "#000000", position: "bottom", fontSize: 32, offsetX: 0, offsetY: 0, outlineWidth: 4 },
  animation: { type: "none", speed: "normal" },
  badge: DEFAULT_BADGE_SETTINGS,
  padding: 0.02,
  contentOffsetX: 0,
  contentOffsetY: 0,
  contentScale: 1,
  animatedSpeed: 1,
  animatedLoopCount: 0,
};

describe("初期セット (B02)", () => {
  it("10 項目で、上から 5 つが使う。動きの ID は catalog に実在する", () => {
    const items = initialSetItems();
    expect(items).toHaveLength(10);
    expect(items.map((i) => i.enabled)).toEqual([true, true, true, true, true, false, false, false, false, false]);
    expect(items.slice(0, 5).map((i) => [i.text, i.animation])).toEqual([["草", "laugh-burst"], ["GG", "applause"], ["ないす", "bounce"], ["おつ", "bow"], ["なんで", "question"]]);
    const ids = new Set<string>(ANIMATION_LIST.map((a) => a.id));
    for (const i of items) expect(i.animation === "none" || ids.has(i.animation)).toBe(true);
    expect(new Set(items.map((i) => i.id)).size).toBe(10);
  });
});

describe("composeItemConfig (B03, B10)", () => {
  const [kusa] = initialSetItems();
  it("飾りは土台から、文字と動きは項目から来る", () => {
    const c = composeItemConfig(base, kusa);
    expect(c.outline).toEqual(base.outline);
    expect(c.text.font).toBe("Dela Gothic One");
    expect(c.text.fillColor).toBe("#ff0000");
    expect([c.text.preset, c.text.customText]).toEqual([null, "草"]);
    expect(c.animation.type).toBe("laugh-burst");
    expect(c.animation.speed).toBe(base.animation.speed);
    expect(c.badge.enabled).toBe(false);
  });
  it("土台を変えると全項目に反映されるが、個別設定は上書きされない", () => {
    let items = setItemOverride(initialSetItems(), "gg", { text: { fillColor: "#00ff00" } });
    items = setItemOverride(items, "gg", { animation: { speed: "fast" } });
    const changed = { ...base, text: { ...base.text, fillColor: "#0000ff", font: "Reggae One" }, outline: { ...base.outline, style: "black" as const } };
    const gg = composeItemConfig(changed, items.find((i) => i.id === "gg")!);
    const nice = composeItemConfig(changed, items.find((i) => i.id === "nice")!);
    expect(nice.text.fillColor).toBe("#0000ff");
    expect(gg.text.fillColor).toBe("#00ff00"); // 個別設定あり
    expect(gg.text.font).toBe("Reggae One"); // 個別に変えていない項目は土台に従う
    expect(gg.outline.style).toBe("black");
    expect(gg.animation).toEqual({ type: "applause", speed: "fast" });
    expect(hasOverride(items.find((i) => i.id === "gg")!)).toBe(true);
    expect(hasOverride(clearItemOverride(items, "gg").find((i) => i.id === "gg")!)).toBe(false);
  });
  it("土台も項目も書き換えない", () => {
    const snapshot = JSON.stringify(base);
    composeItemConfig(base, kusa);
    expect(JSON.stringify(base)).toBe(snapshot);
  });
});

describe("操作 (B04)", () => {
  it("使う / 使わない、文字・動きの変更、追加、削除ができ、上限で止まる", () => {
    let items = initialSetItems();
    items = setItemEnabled(items, "kusa", false);
    expect(enabledCount(items)).toBe(4);
    items = updateSetItem(items, "gg", { text: "ぐっじょぶですよ！！！", animation: "shake" });
    expect(items.find((i) => i.id === "gg")).toMatchObject({ text: "ぐっじょぶですよ", animation: "shake" }); // 8 文字まで
    for (const i of initialSetItems()) items = setItemEnabled(items, i.id, true);
    expect(enabledCount(items)).toBe(SET_MAX_ENABLED);
    const added = addSetItem(items);
    expect(added).toHaveLength(11);
    expect(added[10]).toMatchObject({ enabled: false, text: "", animation: "none" }); // 上限なので「使わない」で足す
    expect(setItemEnabled(added, added[10].id, true)).toBe(added); // 11 個目は使うにできない
    expect(removeSetItem(added, "kusa")).toHaveLength(10);
    let many = added;
    for (let k = 0; k < 20; k++) many = addSetItem(many);
    expect(many).toHaveLength(SET_MAX_ITEMS);
    expect(new Set(many.map((i) => i.id)).size).toBe(SET_MAX_ITEMS);
  });
  it("低メモリの上限 5 を渡すと 6 個目は使うにできない", () => {
    const items = initialSetItems();
    expect(setItemEnabled(items, "toutoi", true, 5)).toBe(items);
    expect(addSetItem(items, 5).at(-1)?.enabled).toBe(false);
  });
});

describe("別名と ZIP の構成 (B05, B10)", () => {
  it("別名は英数字で一意。英数字にできない名前は番号になる", () => {
    expect(normalizeAlias("草")).toBe("kusa");
    expect(normalizeAlias("  My Emote!! ")).toBe("my_emote");
    expect(normalizeAlias("ＧＧ")).toBe("gg");
    expect(normalizeAlias("絵文字")).toBe("");
    let items = initialSetItems();
    items = updateSetItem(items, "nice", { name: "GG" });
    items = updateSetItem(items, "otsu", { name: "やったー" });
    const a = itemAliases(items);
    expect([a.get("gg"), a.get("nice"), a.get("otsu")]).toEqual(["gg", "gg_2", "emote4"]);
    for (const v of a.values()) expect(v).toMatch(/^[a-z0-9_]+$/);
    expect(new Set(a.values()).size).toBe(items.length);
  });
  it("使う項目 × 保存先のサイズ。動きなしは PNG、それ以外は GIF", () => {
    let items = setItemEnabled(initialSetItems(), "still", true);
    items = setItemEnabled(items, "nande", false);
    for (const platform of PLATFORMS) {
      const sizes = EXPORT_PROFILES[platform].sizes;
      const files = planSetFiles(items, sizes);
      expect(files).toHaveLength(5 * sizes.length);
      expect(new Set(files.map((f) => f.path)).size).toBe(files.length);
      expect(files.some((f) => f.itemId === "nande")).toBe(false);
      expect(files.filter((f) => f.itemId === "still").every((f) => f.format === "png")).toBe(true);
    }
    const twitch = planSetFiles(items, EXPORT_PROFILES.twitch.sizes);
    expect(twitch.filter((f) => f.itemId === "kusa").map((f) => f.path)).toEqual(["kusa/kusa_28.gif", "kusa/kusa_56.gif", "kusa/kusa_112.gif"]);
    expect(twitch.find((f) => f.itemId === "still")?.path).toBe("still/still_28.png");
  });
});

describe("setOutputKey (B06)", () => {
  it("土台・使う項目・保存先・素材・透かしのどれが変わっても鍵が変わる。使わない項目の変更では変わらない", () => {
    const items = initialSetItems();
    const k = setOutputKey(base, items, "twitch", 1, false);
    expect(setOutputKey(base, initialSetItems(), "twitch", 1, false)).toBe(k);
    expect(setOutputKey({ ...base, padding: 0.1 }, items, "twitch", 1, false)).not.toBe(k);
    expect(setOutputKey(base, updateSetItem(items, "kusa", { text: "w" }), "twitch", 1, false)).not.toBe(k);
    expect(setOutputKey(base, setItemEnabled(items, "kusa", false), "twitch", 1, false)).not.toBe(k);
    expect(setOutputKey(base, items, "discord", 1, false)).not.toBe(k);
    expect(setOutputKey(base, items, "twitch", 2, false)).not.toBe(k);
    expect(setOutputKey(base, items, "twitch", 1, true)).not.toBe(k);
    expect(setOutputKey(base, updateSetItem(items, "still", { text: "x" }), "twitch", 1, false)).toBe(k);
  });
});

describe("findOverLimit（セットの登録前チェック）", () => {
  const files = [
    { itemId: "kusa", size: 112, format: "gif" as const, bytes: 600_000 },
    { itemId: "kusa", size: 28, format: "gif" as const, bytes: 20_000 },
    { itemId: "still", size: 112, format: "png" as const, bytes: 120_000 },
  ];
  it("上限を超えたファイルだけを返し、上限未確認のサービスでは null", () => {
    const over = findOverLimit(files, { pngMaxBytes: 100 * 1024, gifMaxBytes: 512 * 1024 });
    expect(over?.map((f) => [f.itemId, f.size, f.maxBytes])).toEqual([["kusa", 112, 512 * 1024], ["still", 112, 100 * 1024]]);
    expect(findOverLimit(files, { gifMaxBytes: 7 * 1024 * 1024, pngMaxBytes: 7 * 1024 * 1024 })).toEqual([]);
    expect(findOverLimit(files, undefined)).toBeNull();
    expect(findOverLimit(files, {})).toBeNull();
  });
});

describe("reviveSetItems（ログイン往復の引き継ぎ）", () => {
  const known = new Set<string>(ANIMATION_LIST.map((a) => a.id));
  it("保存した内容がそのまま戻る（個別設定を含む）", () => {
    let items = updateSetItem(initialSetItems(), "gg", { text: "ぐっじょぶ", animation: "shake" });
    items = setItemOverride(items, "gg", { text: { fillColor: "#00ff00", fontSize: 40 } });
    items = addSetItem(items);
    expect(reviveSetItems(JSON.parse(JSON.stringify(items)), known)).toEqual(items);
  });
  it("壊れた項目・知らない動き・余計な値は取り除く", () => {
    const raw = [
      { id: "ok", name: "A", enabled: true, text: "あ", animation: "no-such-animation", override: { text: { fillColor: "#fff", customText: "x", evil: { a: 1 } }, outline: { style: "black" }, animation: { type: "spin", speed: "fast" } } },
      { id: "BAD ID", name: "B", enabled: true, text: "", animation: "none" },
      { id: "ok", name: "dup", enabled: true, text: "", animation: "none" },
      { id: "x2", name: 5, enabled: true, text: "", animation: "none" },
      "string",
      null,
    ];
    expect(reviveSetItems(raw, known)).toEqual([{ id: "ok", name: "A", enabled: true, text: "あ", animation: "none", override: { text: { fillColor: "#fff" }, animation: { speed: "fast" } } }]);
    expect(reviveSetItems("nope", known)).toBeNull();
    expect(reviveSetItems([], known)).toBeNull();
  });
  it("使う数が上限を超えていたら、超えた分は使わないに戻す", () => {
    const raw = Array.from({ length: 14 }, (_, i) => ({ id: `a${i}`, name: `n${i}`, enabled: true, text: "", animation: "none" }));
    const out = reviveSetItems(raw, known)!;
    expect(out).toHaveLength(14);
    expect(enabledCount(out)).toBe(SET_MAX_ENABLED);
  });
});
