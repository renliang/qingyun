import { describe, expect, it, vi, afterEach } from "vitest";
import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { mpArticles } from "@/lib/db/schema";
import { buildDailyAssetsMarkdown, notifyDailyAssets } from "./daily-assets";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const base = {
  date: "2026-07-08", ganzhi: "壬午",
  degraded: false, video_path: "data/videos/2026-07-08.mp4",
  card_image_path: "data/mp/2026-07-08.png", xhs_image_path: "data/mp/2026-07-08-xhs.png",
};

describe("buildDailyAssetsMarkdown", () => {
  it("全量素材：嵌卡片图 + 视频/竖图 token 链接", () => {
    vi.stubEnv("SESSION_SECRET", "s");
    vi.stubEnv("PUBLIC_BASE_URL", "https://demo.aifuturex.com");
    const { title, text } = buildDailyAssetsMarkdown(base);
    expect(title).toContain("2026-07-08");
    expect(text).toContain("壬午日");
    expect(text).toMatch(/!\[.*\]\(https:\/\/demo\.aifuturex\.com\/api\/mp-assets\/2026-07-08\?v=card&token=[0-9a-f]{32}\)/);
    expect(text).toContain("?v=video&token=");
    expect(text).toContain("?v=xhs&token=");
    expect(text).not.toContain("/admin/mp-daily"); // 主应用 admin 页已删（能力迁 admin-app :3200）
  });
  it("视频缺失：无视频行，带未生成提示", () => {
    vi.stubEnv("SESSION_SECRET", "s");
    const { text } = buildDailyAssetsMarkdown({ ...base, video_path: "" });
    expect(text).not.toContain("?v=video");
    expect(text).toContain("未生成");
  });
  it("卡片图缺失：无嵌图行", () => {
    vi.stubEnv("SESSION_SECRET", "s");
    const { text } = buildDailyAssetsMarkdown({ ...base, card_image_path: "" });
    expect(text).not.toContain("![卡片]");
    expect(text).not.toContain("?v=card");
  });
  it("竖图缺失：无小红书下载行", () => {
    vi.stubEnv("SESSION_SECRET", "s");
    const { text } = buildDailyAssetsMarkdown({ ...base, xhs_image_path: "" });
    expect(text).not.toContain("?v=xhs");
    expect(text).not.toContain("小红书");
  });
  it("degraded：带 AI 降级警示", () => {
    vi.stubEnv("SESSION_SECRET", "s");
    const { text } = buildDailyAssetsMarkdown({ ...base, degraded: true });
    expect(text).toContain("降级");
  });
});

describe("notifyDailyAssets", () => {
  const TEST_DATE = "1999-03-03"; // 远期日期，避免与真实跑批数据冲突

  afterEach(() => {
    getDb().delete(mpArticles).where(eq(mpArticles.date, TEST_DATE)).run();
  });

  function insertRow() {
    getDb().insert(mpArticles).values({
      date: TEST_DATE,
      content_html: "<section>x</section>",
      ai_text: "t",
      degraded: false,
      card_image_path: `data/mp/${TEST_DATE}.png`,
      xhs_text: "x",
      xhs_image_path: `data/mp/${TEST_DATE}-xhs.png`,
      video_path: `data/videos/${TEST_DATE}.mp4`,
    }).run();
  }

  /** 钉钉接口 mock：errcode 可控；返回 fetch spy 用于断言消息体 */
  function stubDingtalk(errcode: number) {
    const fetchMock = vi.fn(async () => ({ json: async () => ({ errcode }) }));
    vi.stubEnv("DINGTALK_WEBHOOK", "https://oapi.dingtalk.com/robot/send?access_token=x");
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  }

  function sentBody(fetchMock: ReturnType<typeof vi.fn>): string {
    const init = fetchMock.mock.calls[0]?.[1] as RequestInit | undefined;
    return String(init?.body ?? "");
  }

  it("row 命中：推送成功，消息含 token 链接，不记错误日志", async () => {
    vi.stubEnv("SESSION_SECRET", "s");
    const fetchMock = stubDingtalk(0);
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    insertRow();
    await notifyDailyAssets(TEST_DATE);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const body = sentBody(fetchMock);
    expect(body).toContain(TEST_DATE);
    expect(body).toContain("?v=video&token=");
    expect(errSpy).not.toHaveBeenCalled();
  });

  it("row 缺失：发未生成警示；接口失败时记日志", async () => {
    vi.stubEnv("SESSION_SECRET", "s");
    const fetchMock = stubDingtalk(300001); // 钉钉返回非 0 → sendMarkdown false
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    await notifyDailyAssets(TEST_DATE);
    expect(sentBody(fetchMock)).toContain("未生成");
    expect(errSpy).toHaveBeenCalledWith(expect.stringContaining("推送未成功"));
  });

  it("主路径 sendMarkdown false（webhook 未配）：记日志", async () => {
    vi.stubEnv("SESSION_SECRET", "s");
    vi.stubEnv("DINGTALK_WEBHOOK", "");
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    insertRow();
    await notifyDailyAssets(TEST_DATE);
    expect(errSpy).toHaveBeenCalledWith(expect.stringContaining("推送未成功"));
  });

  it("内部异常（SESSION_SECRET 缺失）：吞掉不外抛，记异常日志", async () => {
    vi.stubEnv("SESSION_SECRET", "");
    vi.stubEnv("DINGTALK_WEBHOOK", "");
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    insertRow();
    await expect(notifyDailyAssets(TEST_DATE)).resolves.toBeUndefined();
    expect(errSpy).toHaveBeenCalledWith(expect.stringContaining("异常"), expect.any(Error));
  });
});
