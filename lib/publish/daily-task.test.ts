import { afterEach, describe, expect, it, vi } from "vitest";
import { runDailyVideoAndPublish, PUBLISH_JITTER_MAX_MS } from "./daily-task";

afterEach(() => vi.unstubAllEnvs());

function deps() {
  const calls: string[] = [];
  return {
    calls,
    video: vi.fn(async () => { calls.push("video"); }),
    publish: vi.fn(async () => { calls.push("publish"); }),
    sleep: vi.fn(async () => { calls.push("sleep"); }),
  };
}

describe("runDailyVideoAndPublish", () => {
  it("DAILY_VIDEO_CRON 未开启（默认）→ 跳过视频，只发布", async () => {
    const d = deps();
    await runDailyVideoAndPublish("2026-07-09", d);
    expect(d.video).not.toHaveBeenCalled();
    expect(d.publish).toHaveBeenCalledWith("2026-07-09");
  });

  it("DAILY_VIDEO_CRON=1 → 视频→抖动→发布，顺序正确", async () => {
    vi.stubEnv("DAILY_VIDEO_CRON", "1");
    const d = deps();
    await runDailyVideoAndPublish("2026-07-09", d);
    expect(d.calls).toEqual(["video", "sleep", "publish"]);
  });

  it("抖动 = random * 上限（0-30 分钟）", async () => {
    const d = deps();
    await runDailyVideoAndPublish("2026-07-09", { ...d, random: () => 0.5 });
    expect(d.sleep).toHaveBeenCalledWith(Math.floor(0.5 * PUBLISH_JITTER_MAX_MS));
  });
});
