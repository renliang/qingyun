import { afterEach, describe, expect, it, vi } from "vitest";
import { assetToken } from "./asset-token";

afterEach(() => vi.unstubAllEnvs());

describe("assetToken", () => {
  it("同 date 同 SECRET → 稳定输出，hex 32 位", () => {
    vi.stubEnv("SESSION_SECRET", "test-secret");
    const t = assetToken("2026-07-08");
    expect(t).toMatch(/^[0-9a-f]{32}$/);
    expect(assetToken("2026-07-08")).toBe(t);
  });

  it("不同 date → 不同 token", () => {
    vi.stubEnv("SESSION_SECRET", "test-secret");
    expect(assetToken("2026-07-08")).not.toBe(assetToken("2026-07-07"));
  });

  it("SESSION_SECRET 缺失 → throw", () => {
    vi.stubEnv("SESSION_SECRET", "");
    expect(() => assetToken("2026-07-08")).toThrow();
  });
});
