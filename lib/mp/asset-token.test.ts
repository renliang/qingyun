import { afterEach, describe, expect, it, vi } from "vitest";
import { assetToken, verifyAssetToken } from "./asset-token";

describe("asset-token", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("同 date 稳定、异 date 不同、长度 32 hex", () => {
    vi.stubEnv("SESSION_SECRET", "test-secret");
    const t1 = assetToken("2026-07-08");
    expect(t1).toBe(assetToken("2026-07-08"));
    expect(t1).toMatch(/^[0-9a-f]{32}$/);
    expect(t1).not.toBe(assetToken("2026-07-09"));
  });

  it("verify：正确 token 过、篡改/长度不符不过", () => {
    vi.stubEnv("SESSION_SECRET", "test-secret");
    const t = assetToken("2026-07-08");
    expect(verifyAssetToken("2026-07-08", t)).toBe(true);
    expect(verifyAssetToken("2026-07-09", t)).toBe(false);
    expect(verifyAssetToken("2026-07-08", t.slice(0, 31) + "0")).toBe(false);
    expect(verifyAssetToken("2026-07-08", "short")).toBe(false);
  });

  it("SESSION_SECRET 缺失 → assetToken throw、verify 返回 false", () => {
    vi.stubEnv("SESSION_SECRET", "");
    expect(() => assetToken("2026-07-08")).toThrow();
    expect(verifyAssetToken("2026-07-08", "0".repeat(32))).toBe(false);
  });
});
