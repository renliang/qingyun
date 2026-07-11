import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { mpArticles, mpPublishes } from "@/lib/db/schema";
import { publishDailyVideo, isPublishInFlight } from "./publish-daily";
import type { SauClient } from "./sau-client";

const TEST_DATE = "1999-04-04"; // 历史日期，避免与真实跑批数据冲突
const db = getDb();

const XHS_TEXT = "4.4运势 | 己卯日🔮\n\n今日己卯，宜静养\n\n补气血。\n\n#今日运势 #每日黄历";

function seedVideo(extra: Partial<typeof mpArticles.$inferInsert> = {}) {
  db.delete(mpArticles).where(eq(mpArticles.date, TEST_DATE)).run();
  db.insert(mpArticles).values({
    date: TEST_DATE, content_html: "<p>x</p>", ai_text: "事业稳。",
    card_image_path: "", video_path: `data/videos/${TEST_DATE}.mp4`,
    xhs_text: XHS_TEXT, xhs_image_path: `data/mp/${TEST_DATE}-xhs.png`, xhs_image_count: 3,
    ...extra,
  }).run();
}

function fakeClient(overrides: Partial<SauClient> = {}): SauClient {
  return {
    getValidAccounts: vi.fn().mockResolvedValue([
      { id: 1, type: 2, filePath: "tencent_uid.json", userName: "问山", status: 1 },
      { id: 2, type: 1, filePath: "xhs_uid.json", userName: "问山", status: 1 },
    ]),
    postVideo: vi.fn().mockResolvedValue(undefined),
    postXhsNote: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
}

beforeEach(() => {
  vi.stubEnv("SAU_API_BASE_URL", "http://sau:5409");
  vi.stubEnv("PUBLISH_PLATFORMS", "tencent,xiaohongshu");
});
afterEach(() => {
  vi.unstubAllEnvs();
  db.delete(mpPublishes).where(eq(mpPublishes.date, TEST_DATE)).run();
  db.delete(mpArticles).where(eq(mpArticles.date, TEST_DATE)).run();
});

describe("publishDailyVideo", () => {
  it("SAU_API_BASE_URL 未配置 → 整体关闭，不落库不推送", async () => {
    vi.stubEnv("SAU_API_BASE_URL", "");
    seedVideo();
    const notify = vi.fn();
    const r = await publishDailyVideo(TEST_DATE, { notify });
    expect(r.results).toEqual([]);
    expect(notify).not.toHaveBeenCalled();
  });

  it("video_path 空 → 视频渠道静默跳过（不进 results），图文照发", async () => {
    seedVideo({ video_path: "" });
    vi.stubEnv("PUBLISH_PLATFORMS", "tencent,xiaohongshu,xiaohongshu_note");
    const client = fakeClient();
    const notify = vi.fn();
    const r = await publishDailyVideo(TEST_DATE, { client, notify });
    expect(client.postVideo).not.toHaveBeenCalled();
    expect(r.results).toEqual([{ platform: "xiaohongshu_note", status: "ok", detail: "" }]);
    expect(notify).toHaveBeenCalledOnce();
  });

  it("成功链路：两平台 ok 落库 + postVideo 参数正确 + 推送", async () => {
    seedVideo();
    const client = fakeClient();
    const notify = vi.fn().mockResolvedValue(undefined);
    const r = await publishDailyVideo(TEST_DATE, { client, notify });
    expect(r.results.map((x) => x.status)).toEqual(["ok", "ok"]);
    const rows = db.select().from(mpPublishes).where(eq(mpPublishes.date, TEST_DATE)).all();
    expect(rows).toHaveLength(2);
    expect(vi.mocked(client.postVideo).mock.calls[0][0]).toMatchObject({
      platform: "tencent",
      fileName: `occult/${TEST_DATE}.mp4`,
      accountFile: "tencent_uid.json",
    });
    expect(vi.mocked(client.postVideo).mock.calls[0][0].title).toMatch(/^今日运势｜4月4日 .+日$/);
    expect(notify).toHaveBeenCalledOnce();
  });

  it("幂等：已 ok 平台跳过（不重发），force 重发", async () => {
    seedVideo();
    db.insert(mpPublishes).values({
      date: TEST_DATE, platform: "tencent", status: "ok", detail: "", published_at: 1,
    }).run();
    const client = fakeClient();
    await publishDailyVideo(TEST_DATE, { client, notify: vi.fn() });
    expect(client.postVideo).toHaveBeenCalledTimes(1);
    expect(vi.mocked(client.postVideo).mock.calls[0][0].platform).toBe("xiaohongshu");

    vi.mocked(client.postVideo).mockClear();
    await publishDailyVideo(TEST_DATE, { client, notify: vi.fn(), force: true });
    expect(client.postVideo).toHaveBeenCalledTimes(2);
  });

  it("单平台失败不传染：tencent 抛错 → failed 落库，xiaohongshu 照发", async () => {
    seedVideo();
    const client = fakeClient({
      postVideo: vi.fn()
        .mockRejectedValueOnce(new Error("SAU /postVideo 失败 http=500 msg=发布失败: 元素找不到"))
        .mockResolvedValueOnce(undefined),
    });
    const r = await publishDailyVideo(TEST_DATE, { client, notify: vi.fn() });
    expect(r.results).toEqual([
      expect.objectContaining({ platform: "tencent", status: "failed" }),
      expect.objectContaining({ platform: "xiaohongshu", status: "ok" }),
    ]);
    expect(r.results[0].detail).toContain("元素找不到");
  });

  it("cookie 失效（status=0）→ skipped detail 含 cookie 过期，不调 postVideo", async () => {
    seedVideo();
    const client = fakeClient({
      getValidAccounts: vi.fn().mockResolvedValue([
        { id: 1, type: 2, filePath: "tencent_uid.json", userName: "问山", status: 0 },
        { id: 2, type: 1, filePath: "xhs_uid.json", userName: "问山", status: 1 },
      ]),
    });
    const r = await publishDailyVideo(TEST_DATE, { client, notify: vi.fn() });
    expect(r.results[0]).toMatchObject({ platform: "tencent", status: "skipped" });
    expect(r.results[0].detail).toContain("cookie 过期");
    expect(client.postVideo).toHaveBeenCalledTimes(1);
  });

  it("平台无账号 → skipped 未登录；未知平台名跳过并 warn", async () => {
    seedVideo();
    vi.stubEnv("PUBLISH_PLATFORMS", "tencent,weibo");
    const client = fakeClient({
      getValidAccounts: vi.fn().mockResolvedValue([]),
    });
    const r = await publishDailyVideo(TEST_DATE, { client, notify: vi.fn() });
    expect(r.results).toHaveLength(1);
    expect(r.results[0]).toMatchObject({ platform: "tencent", status: "skipped" });
    expect(r.results[0].detail).toContain("未登录");
  });

  it("getValidAccounts 整体失败 → 全平台 failed，不外抛", async () => {
    seedVideo();
    const client = fakeClient({
      getValidAccounts: vi.fn().mockRejectedValue(new Error("SAU 挂了")),
    });
    const r = await publishDailyVideo(TEST_DATE, { client, notify: vi.fn() });
    expect(r.results.every((x) => x.status === "failed")).toBe(true);
  });

  it("in-flight：并发第二次直接空结果", async () => {
    seedVideo();
    let release!: () => void;
    const gate = new Promise<void>((res) => { release = res; });
    const client = fakeClient({ postVideo: vi.fn().mockImplementation(() => gate) });
    const p1 = publishDailyVideo(TEST_DATE, { client, notify: vi.fn() });
    await vi.waitFor(() => expect(isPublishInFlight()).toBe(true));
    const r2 = await publishDailyVideo(TEST_DATE, { client, notify: vi.fn() });
    expect(r2.results).toEqual([]);
    release();
    await p1;
    expect(isPublishInFlight()).toBe(false);
  });

  it("小红书图文：postXhsNote 参数正确（图路径/标题/正文/tags），复用 xhs 账号", async () => {
    vi.stubEnv("PUBLISH_PLATFORMS", "xiaohongshu_note");
    seedVideo({ xhs_text: XHS_TEXT, xhs_image_path: `data/mp/${TEST_DATE}-xhs.png` });
    const client = fakeClient();
    const r = await publishDailyVideo(TEST_DATE, { client, notify: vi.fn() });
    expect(r.results).toEqual([{ platform: "xiaohongshu_note", status: "ok", detail: "" }]);
    expect(client.postVideo).not.toHaveBeenCalled();
    expect(client.postXhsNote).toHaveBeenCalledWith(expect.objectContaining({
      fileNames: [
        `occult-mp/${TEST_DATE}-xhs.png`,
        `occult-mp/${TEST_DATE}-xhs-2.png`,
        `occult-mp/${TEST_DATE}-xhs-3.png`,
      ],
    }));
  });

  it("旧行 xhs_image_count=1 → 单图 fileNames（存量数据兼容）", async () => {
    seedVideo({ xhs_image_count: 1 });
    vi.stubEnv("PUBLISH_PLATFORMS", "xiaohongshu_note");
    const client = fakeClient();
    await publishDailyVideo(TEST_DATE, { client, notify: vi.fn() });
    expect(client.postXhsNote).toHaveBeenCalledWith(expect.objectContaining({
      fileNames: [`occult-mp/${TEST_DATE}-xhs.png`],
    }));
  });

  it("文章行整体缺失 → 放弃分发", async () => {
    db.delete(mpArticles).where(eq(mpArticles.date, TEST_DATE)).run();
    const notify = vi.fn();
    const r = await publishDailyVideo(TEST_DATE, { client: fakeClient(), notify });
    expect(r.results).toEqual([]);
    expect(notify).not.toHaveBeenCalled();
  });

  it("小红书图文：素材缺失（无图或文案空）→ skipped，不调 SAU", async () => {
    vi.stubEnv("PUBLISH_PLATFORMS", "xiaohongshu_note");
    seedVideo({ xhs_text: XHS_TEXT, xhs_image_path: "" });
    const client = fakeClient();
    const r = await publishDailyVideo(TEST_DATE, { client, notify: vi.fn() });
    expect(r.results[0]).toMatchObject({ platform: "xiaohongshu_note", status: "skipped" });
    expect(client.postXhsNote).not.toHaveBeenCalled();
  });

  it("图文与视频并存：xiaohongshu,xiaohongshu_note 各发各的，独立记账", async () => {
    vi.stubEnv("PUBLISH_PLATFORMS", "xiaohongshu,xiaohongshu_note");
    seedVideo({ xhs_text: XHS_TEXT, xhs_image_path: `data/mp/${TEST_DATE}-xhs.png` });
    const client = fakeClient();
    const r = await publishDailyVideo(TEST_DATE, { client, notify: vi.fn() });
    expect(r.results.map((x) => `${x.platform}:${x.status}`)).toEqual([
      "xiaohongshu:ok", "xiaohongshu_note:ok",
    ]);
    expect(client.postVideo).toHaveBeenCalledTimes(1);
    expect(client.postXhsNote).toHaveBeenCalledTimes(1);
    const rows = db.select().from(mpPublishes).where(eq(mpPublishes.date, TEST_DATE)).all();
    expect(rows.map((x) => x.platform).sort()).toEqual(["xiaohongshu", "xiaohongshu_note"]);
  });

  it("幂等隔离：同日同平台的 xz ok 行（content='xz'）不影响日运线发布", async () => {
    // xz 榜是「明日」内容，D-1 晚发布落 (date=D, kuaishou, ok, content='xz')；
    // 次日日运线 publishDailyVideo(D) 不得被它误短路（existing 查询按 content='daily' 过滤）
    seedVideo();
    vi.stubEnv("PUBLISH_PLATFORMS", "kuaishou");
    db.insert(mpPublishes).values({
      date: TEST_DATE, platform: "kuaishou", status: "ok", detail: "", published_at: 1,
      content: "xz",
    }).run();
    const client = fakeClient({
      getValidAccounts: vi.fn().mockResolvedValue([
        { id: 1, type: 4, filePath: "ks_uid.json", userName: "问山", status: 1 },
      ]),
    });
    const r = await publishDailyVideo(TEST_DATE, { client, notify: vi.fn() });

    expect(client.postVideo).toHaveBeenCalledTimes(1);
    expect(vi.mocked(client.postVideo).mock.calls[0][0].platform).toBe("kuaishou");
    expect(r.results).toEqual([{ platform: "kuaishou", status: "ok", detail: "" }]);
    // xz 行原样保留（未被 daily 落库覆盖），daily 另起一行
    const rows = db.select().from(mpPublishes).where(eq(mpPublishes.date, TEST_DATE)).all();
    expect(rows).toHaveLength(2);
    expect(rows.find((x) => x.content === "xz")).toMatchObject({
      platform: "kuaishou", status: "ok", published_at: 1,
    });
    expect(rows.find((x) => x.content === "daily")).toMatchObject({
      platform: "kuaishou", status: "ok",
    });
  });
});
