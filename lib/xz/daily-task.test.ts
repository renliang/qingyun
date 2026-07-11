import { afterEach, describe, expect, it, vi } from "vitest";
import { runXzGen, runXzPublish, xzEnabled, XZ_PUBLISH_JITTER_MAX_MS } from "./daily-task";

afterEach(() => vi.unstubAllEnvs());

function deps() {
  const calls: string[] = [];
  return {
    calls,
    gen: vi.fn(async () => { calls.push("gen"); }),
    publish: vi.fn(async () => { calls.push("publish"); }),
    sleep: vi.fn(async () => { calls.push("sleep"); }),
  };
}

describe("xzEnabled", () => {
  it("默认（未配置）→ false；XZ_ENABLED=1 → true", () => {
    expect(xzEnabled()).toBe(false);
    vi.stubEnv("XZ_ENABLED", "1");
    expect(xzEnabled()).toBe(true);
  });
});

describe("runXzGen", () => {
  it("XZ_ENABLED 未开启（默认）→ 不执行生成", async () => {
    const d = deps();
    await runXzGen("2026-07-13", d);
    expect(d.gen).not.toHaveBeenCalled();
  });

  it("XZ_ENABLED=1 → 执行生成", async () => {
    vi.stubEnv("XZ_ENABLED", "1");
    const d = deps();
    await runXzGen("2026-07-13", d);
    expect(d.gen).toHaveBeenCalledWith("2026-07-13");
  });
});

describe("runXzPublish", () => {
  it("XZ_ENABLED 未开启（默认）→ 不抖动不发布", async () => {
    const d = deps();
    await runXzPublish("2026-07-13", d);
    expect(d.sleep).not.toHaveBeenCalled();
    expect(d.publish).not.toHaveBeenCalled();
  });

  it("XZ_ENABLED=1 → 抖动→发布，顺序正确", async () => {
    vi.stubEnv("XZ_ENABLED", "1");
    const d = deps();
    await runXzPublish("2026-07-13", d);
    expect(d.calls).toEqual(["sleep", "publish"]);
    expect(d.publish).toHaveBeenCalledWith("2026-07-13");
  });

  it("抖动 = random * 上限（0-30 分钟）", async () => {
    vi.stubEnv("XZ_ENABLED", "1");
    const d = deps();
    await runXzPublish("2026-07-13", { ...d, random: () => 0.5 });
    expect(d.sleep).toHaveBeenCalledWith(Math.floor(0.5 * XZ_PUBLISH_JITTER_MAX_MS));
  });
});
