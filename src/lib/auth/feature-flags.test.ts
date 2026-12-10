import { describe, expect, it } from "vitest";
import { getFeatureFlags } from "./feature-flags";

const env = (o: Record<string, string>) => o as unknown as NodeJS.ProcessEnv;

describe("getFeatureFlags — PREVIEW_FIRST_ENABLED (docs/14 §A)", () => {
  it("is off unless explicitly enabled", () => {
    expect(getFeatureFlags(env({})).PREVIEW_FIRST_ENABLED).toBe(false);
    expect(getFeatureFlags(env({ PREVIEW_FIRST_ENABLED: "" })).PREVIEW_FIRST_ENABLED).toBe(false);
    expect(getFeatureFlags(env({ PREVIEW_FIRST_ENABLED: "maybe" })).PREVIEW_FIRST_ENABLED).toBe(false);
  });

  it("accepts the documented true / false spellings", () => {
    for (const v of ["true", "1", "yes", "on", "TRUE"]) expect(getFeatureFlags(env({ PREVIEW_FIRST_ENABLED: v })).PREVIEW_FIRST_ENABLED).toBe(true);
    for (const v of ["false", "0", "no", "off"]) expect(getFeatureFlags(env({ PREVIEW_FIRST_ENABLED: v })).PREVIEW_FIRST_ENABLED).toBe(false);
  });

  it("does not change the other defaults", () => {
    expect(getFeatureFlags(env({}))).toMatchObject({
      SITE_LOCK_ENABLED: true,
      TRIAL_MODE_ENABLED: true,
      FOLLOW_AUTH_ENABLED: false,
      DOWNLOAD_LOCK_ENABLED: true,
    });
  });
});
