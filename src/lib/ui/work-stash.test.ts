import { afterEach, describe, expect, it } from "vitest";
import { STASH_TTL_MS, classifyStash, isStashFresh, isWorkStash, setStashCollector, stashBeforeSignin, type WorkStash } from "./work-stash";

const NOW = Date.UTC(2026, 11, 10, 12, 0, 0);
const png = () => new Blob([new Uint8Array([1, 2, 3])], { type: "image/png" });

const stash = (o: Partial<WorkStash> = {}): WorkStash => ({
  v: 1,
  savedAt: NOW - 60_000,
  kind: "image",
  name: "face.png",
  file: { blob: png(), name: "face.png", type: "image/png" },
  original: null,
  adjust: null,
  base: png(),
  skipBgRemoval: false,
  quality: "speed",
  config: { animation: { type: "bounce", speed: "normal" } } as WorkStash["config"],
  exportMode: "twitch",
  step: 4,
  tool: "animation",
  sub: null,
  ...o,
});

describe("work stash (docs/14 §A-4)", () => {
  afterEach(() => setStashCollector(null));

  it("is fresh for one hour and never when dated in the future", () => {
    expect(isStashFresh(NOW - 1, NOW)).toBe(true);
    expect(isStashFresh(NOW - STASH_TTL_MS + 1, NOW)).toBe(true);
    expect(isStashFresh(NOW - STASH_TTL_MS, NOW)).toBe(false);
    expect(isStashFresh(NOW + 10 * 60_000, NOW)).toBe(false);
  });

  it("accepts a well-formed record", () => {
    expect(isWorkStash(stash())).toBe(true);
    expect(classifyStash(stash(), NOW)).toMatchObject({ status: "ok" });
  });

  it("accepts records with or without the set state, and rejects a malformed one (docs/14 §B)", () => {
    expect(isWorkStash(stash({ set: { mode: "set", items: [{ id: "kusa" }] } }))).toBe(true);
    expect(isWorkStash(stash({ set: { mode: "single", items: [] } }))).toBe(true);
    expect(isWorkStash({ ...stash(), set: { mode: "other", items: [] } })).toBe(false);
    expect(isWorkStash({ ...stash(), set: { mode: "set", items: "x" } })).toBe(false);
  });

  it("reports an expired record as expired (A06)", () => {
    expect(classifyStash(stash({ savedAt: NOW - STASH_TTL_MS - 1 }), NOW)).toEqual({ status: "expired" });
  });

  it("ignores missing or malformed records", () => {
    expect(classifyStash(undefined, NOW)).toEqual({ status: "none" });
    expect(classifyStash({}, NOW)).toEqual({ status: "none" });
    expect(classifyStash({ ...stash(), v: 2 }, NOW)).toEqual({ status: "none" });
    expect(classifyStash({ ...stash(), kind: "audio" }, NOW)).toEqual({ status: "none" });
    expect(classifyStash({ ...stash(), exportMode: "kick" }, NOW)).toEqual({ status: "none" });
    expect(classifyStash({ ...stash(), step: 9 }, NOW)).toEqual({ status: "none" });
    expect(classifyStash({ ...stash(), file: { blob: "x", name: "a", type: "b" } }, NOW)).toEqual({ status: "none" });
    expect(classifyStash({ ...stash(), config: null }, NOW)).toEqual({ status: "none" });
  });

  it("stashBeforeSignin: nothing to keep when no studio is mounted or it has no work", async () => {
    expect(await stashBeforeSignin()).toBe("nothing");
    setStashCollector(async () => null);
    expect(await stashBeforeSignin()).toBe("nothing");
  });

  it("stashBeforeSignin: reports failure when the work cannot be stored", async () => {
    // No IndexedDB in the test environment → the save is refused.
    setStashCollector(async () => stash());
    expect(await stashBeforeSignin()).toBe("failed");
    setStashCollector(async () => {
      throw new Error("canvas export failed");
    });
    expect(await stashBeforeSignin()).toBe("failed");
  });
});
