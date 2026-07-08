import { describe, expect, it, vi } from "vitest";
import { buildPublishResultMarkdown, notifyPublishResult, PLATFORM_LABEL } from "./publish-result";
import * as dingtalk from "./dingtalk";

const results = [
  { platform: "tencent" as const, status: "ok" as const, detail: "" },
  { platform: "xiaohongshu" as const, status: "skipped" as const, detail: "cookie 过期" },
  { platform: "douyin" as const, status: "failed" as const, detail: "发布失败: 元素找不到" },
];

describe("buildPublishResultMarkdown", () => {
  it("逐平台一行 ✓/–/✗ + 失败附 detail + cookie 过期附续期指引", () => {
    const { title, text } = buildPublishResultMarkdown("2026-07-08", results);
    expect(title).toBe("问山分发结果 2026-07-08");
    expect(text).toContain("✓ 视频号");
    expect(text).toContain("– 小红书：cookie 过期");
    expect(text).toContain("ssh -L 5409");
    expect(text).toContain("✗ 抖音：发布失败: 元素找不到");
  });
  it("全 ✓ 无指引", () => {
    const { text } = buildPublishResultMarkdown("2026-07-08", [
      { platform: "tencent", status: "ok", detail: "" },
    ]);
    expect(text).not.toContain("ssh -L");
  });
});

describe("notifyPublishResult", () => {
  it("调 sendMarkdown，任何错误吞掉", async () => {
    const spy = vi.spyOn(dingtalk, "sendMarkdown").mockResolvedValue(true);
    await notifyPublishResult("2026-07-08", results);
    expect(spy).toHaveBeenCalledOnce();
    spy.mockRejectedValue(new Error("net"));
    await expect(notifyPublishResult("2026-07-08", results)).resolves.toBeUndefined();
  });
});
