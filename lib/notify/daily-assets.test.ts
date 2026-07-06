import { describe, expect, it, vi, afterEach } from "vitest";
import { buildDailyAssetsMarkdown } from "./daily-assets";

afterEach(() => vi.unstubAllEnvs());

const base = {
  date: "2026-07-08", ganzhi: "壬午",
  degraded: false, video_path: "data/videos/2026-07-08.mp4",
  card_image_path: "data/mp/2026-07-08.png", xhs_image_path: "data/mp/2026-07-08-xhs.png",
};

describe("buildDailyAssetsMarkdown", () => {
  it("全量素材：嵌卡片图 + 视频/竖图 token 链接 + 后台链接", () => {
    vi.stubEnv("SESSION_SECRET", "s");
    vi.stubEnv("PUBLIC_BASE_URL", "https://demo.aifuturex.com");
    const { title, text } = buildDailyAssetsMarkdown(base);
    expect(title).toContain("2026-07-08");
    expect(text).toContain("壬午日");
    expect(text).toMatch(/!\[.*\]\(https:\/\/demo\.aifuturex\.com\/api\/mp-assets\/2026-07-08\?v=card&token=[0-9a-f]{32}\)/);
    expect(text).toContain("?v=video&token=");
    expect(text).toContain("?v=xhs&token=");
    expect(text).toContain("/admin/mp-daily");
  });
  it("视频缺失：无视频行，带未生成提示", () => {
    vi.stubEnv("SESSION_SECRET", "s");
    const { text } = buildDailyAssetsMarkdown({ ...base, video_path: "" });
    expect(text).not.toContain("?v=video");
    expect(text).toContain("未生成");
  });
  it("degraded：带 AI 降级警示", () => {
    vi.stubEnv("SESSION_SECRET", "s");
    const { text } = buildDailyAssetsMarkdown({ ...base, degraded: true });
    expect(text).toContain("降级");
  });
});
