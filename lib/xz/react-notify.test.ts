import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildReactAssetsMarkdown } from "./react-notify";

beforeEach(() => vi.stubEnv("SESSION_SECRET", "test-secret-for-asset-token"));
afterEach(() => vi.unstubAllEnvs());

describe("buildReactAssetsMarkdown", () => {
  it("含主题/topic、封面直链 xreact-cover，有视频时含 xreact-video 下载行 + ✓", () => {
    const m = buildReactAssetsMarkdown({
      date: "2026-07-14", topic: "加班到晚上十点", degraded: false,
      video_path: "data/videos/2026-07-14-xzreact.mp4",
    });
    expect(m.title).toContain("反应梗");
    expect(m.text).toContain("加班到晚上十点");
    expect(m.text).toContain("v=xreact-cover");
    expect(m.text).toContain("v=xreact-video");
    expect(m.text).toContain("✓");
  });
  it("无视频 → 不含下载行、标 ✗", () => {
    const m = buildReactAssetsMarkdown({ date: "2026-07-14", topic: "x", degraded: false, video_path: "" });
    expect(m.text).not.toContain("v=xreact-video");
    expect(m.text).toContain("✗");
  });
  it("degraded → 标降级提示", () => {
    const m = buildReactAssetsMarkdown({ date: "2026-07-14", topic: "x", degraded: true, video_path: "data/videos/a.mp4" });
    expect(m.text).toContain("AI 降级");
  });
});
