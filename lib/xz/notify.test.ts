import { describe, expect, it, vi, afterEach } from "vitest";
import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { xzDaily } from "@/lib/db/schema";
import { buildXzAssetsMarkdown, notifyXzAssets } from "./notify";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const base = {
  date: "2026-07-12",
  top3: JSON.stringify(["狮子座", "白羊座", "双子座"]),
  degraded: false,
  video_path: "data/videos/2026-07-12-xz.mp4",
};

describe("buildXzAssetsMarkdown", () => {
  it("全量素材：嵌封面图 + 视频 token 链接，TOP3 文案，URL 用 PUBLIC_BASE_URL", () => {
    vi.stubEnv("SESSION_SECRET", "s");
    vi.stubEnv("PUBLIC_BASE_URL", "https://demo.aifuturex.com");
    const { title, text } = buildXzAssetsMarkdown(base);
    expect(title).toContain("2026-07-12");
    expect(title).toContain("星座榜");
    expect(text).toContain("狮子座");
    expect(text).toContain("白羊座");
    expect(text).toContain("双子座");
    expect(text).toMatch(/!\[.*\]\(https:\/\/demo\.aifuturex\.com\/api\/mp-assets\/2026-07-12\?v=xz-cover&token=[0-9a-f]{32}\)/);
    expect(text).toContain("?v=xz-video&token=");
  });
  it("视频缺失：无视频行，带未生成提示", () => {
    vi.stubEnv("SESSION_SECRET", "s");
    const { text } = buildXzAssetsMarkdown({ ...base, video_path: "" });
    expect(text).not.toContain("?v=xz-video");
    expect(text).toContain("未生成");
  });
  it("degraded：带 AI 降级警示", () => {
    vi.stubEnv("SESSION_SECRET", "s");
    const { text } = buildXzAssetsMarkdown({ ...base, degraded: true });
    expect(text).toContain("降级");
  });
});

describe("notifyXzAssets", () => {
  const TEST_DATE = "1999-04-04"; // 远期日期，避免与真实跑批数据冲突

  afterEach(() => {
    getDb().delete(xzDaily).where(eq(xzDaily.date, TEST_DATE)).run();
  });

  function insertRow() {
    getDb().insert(xzDaily).values({
      date: TEST_DATE,
      indices_json: "{}",
      top3: JSON.stringify(["狮子座", "白羊座", "双子座"]),
      script: "口播稿",
      degraded: false,
      video_path: `data/videos/${TEST_DATE}-xz.mp4`,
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

  it("row 命中：推送成功，消息含 token 链接与 TOP3，不记错误日志", async () => {
    vi.stubEnv("SESSION_SECRET", "s");
    const fetchMock = stubDingtalk(0);
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    insertRow();
    await notifyXzAssets(TEST_DATE);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const body = sentBody(fetchMock);
    expect(body).toContain(TEST_DATE);
    expect(body).toContain("?v=xz-video&token=");
    expect(body).toContain("狮子座");
    expect(errSpy).not.toHaveBeenCalled();
  });

  it("row 缺失：发未生成警示；接口失败时记日志，不外抛", async () => {
    vi.stubEnv("SESSION_SECRET", "s");
    const fetchMock = stubDingtalk(300001); // 钉钉返回非 0 → sendMarkdown false
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(notifyXzAssets(TEST_DATE)).resolves.toBeUndefined();
    expect(sentBody(fetchMock)).toContain("未生成");
    expect(errSpy).toHaveBeenCalledWith(expect.stringContaining("推送未成功"));
  });

  it("主路径 sendMarkdown false（webhook 未配）：记日志", async () => {
    vi.stubEnv("SESSION_SECRET", "s");
    vi.stubEnv("DINGTALK_WEBHOOK", "");
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    insertRow();
    await notifyXzAssets(TEST_DATE);
    expect(errSpy).toHaveBeenCalledWith(expect.stringContaining("推送未成功"));
  });

  it("内部异常（SESSION_SECRET 缺失）：吞掉不外抛，记异常日志", async () => {
    vi.stubEnv("SESSION_SECRET", "");
    vi.stubEnv("DINGTALK_WEBHOOK", "");
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    insertRow();
    await expect(notifyXzAssets(TEST_DATE)).resolves.toBeUndefined();
    expect(errSpy).toHaveBeenCalledWith(expect.stringContaining("异常"), expect.any(Error));
  });
});
