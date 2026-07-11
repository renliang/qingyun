import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { and, eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { mpPublishes, xzDaily } from "@/lib/db/schema";
import { sendMarkdown } from "@/lib/notify/dingtalk";
import { publishXzVideo, isXzPublishInFlight, notifyXzPublishResult } from "./publish";
import type { SauClient } from "@/lib/publish/sau-client";

// mock 发送端而非 notify 注入点：notifyXzPublishResult 的测试要验证实收 markdown 措辞
vi.mock("@/lib/notify/dingtalk", () => ({
  sendMarkdown: vi.fn().mockResolvedValue(true),
}));

const TEST_DATE = "1999-05-05"; // 历史日期且与 publish-daily.test.ts（1999-04-04）错开，防并行跑测互踩账本
const db = getDb();

function seedXz(extra: Partial<typeof xzDaily.$inferInsert> = {}) {
  db.delete(xzDaily).where(eq(xzDaily.date, TEST_DATE)).run();
  db.insert(xzDaily).values({
    date: TEST_DATE, indices_json: "{}", top3: '["白羊座","金牛座","双子座"]',
    script: "明日星座运势榜口播稿", video_path: `data/videos/${TEST_DATE}-xz.mp4`,
    ...extra,
  }).run();
}

// type 4=快手 1=小红书（SAU 账号表约定，见 sau-client PLATFORM_TYPE）
function fakeClient(overrides: Partial<SauClient> = {}): SauClient {
  return {
    getValidAccounts: vi.fn().mockResolvedValue([
      { id: 1, type: 4, filePath: "ks_uid.json", userName: "问山", status: 1 },
      { id: 2, type: 1, filePath: "xhs_uid.json", userName: "问山", status: 1 },
    ]),
    postVideo: vi.fn().mockResolvedValue(undefined),
    postXhsNote: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
}

beforeEach(() => {
  vi.stubEnv("SAU_API_BASE_URL", "http://sau:5409");
});
afterEach(() => {
  vi.unstubAllEnvs();
  db.delete(mpPublishes).where(eq(mpPublishes.date, TEST_DATE)).run();
  db.delete(xzDaily).where(eq(xzDaily.date, TEST_DATE)).run();
});

describe("publishXzVideo", () => {
  it("成功发布 kuaishou+xiaohongshu，账本行 content='xz'，视频文件名 {date}-xz.mp4", async () => {
    seedXz();
    const client = fakeClient();
    const notify = vi.fn().mockResolvedValue(undefined);
    const r = await publishXzVideo(TEST_DATE, { client, notify });

    expect(r.results.map((x) => `${x.platform}:${x.status}`)).toEqual([
      "kuaishou:ok", "xiaohongshu:ok",
    ]);
    expect(vi.mocked(client.postVideo).mock.calls[0][0]).toMatchObject({
      platform: "kuaishou",
      fileName: `occult/${TEST_DATE}-xz.mp4`,
      accountFile: "ks_uid.json",
      title: "明日星座运势榜｜5月5日",
      tags: ["星座运势", "明日运势", "十二星座"],
    });
    expect(vi.mocked(client.postVideo).mock.calls[1][0]).toMatchObject({
      platform: "xiaohongshu",
      fileName: `occult/${TEST_DATE}-xz.mp4`,
    });
    const rows = db.select().from(mpPublishes).where(eq(mpPublishes.date, TEST_DATE)).all();
    expect(rows).toHaveLength(2);
    expect(rows.every((x) => x.content === "xz" && x.status === "ok")).toBe(true);
    expect(notify).toHaveBeenCalledOnce();
  });

  it("幂等：content='xz' 已 ok 跳过；日运线同日同平台 ok 行不影响 xz 发布", async () => {
    seedXz();
    // 日运线同日同平台的 ok 行（content='daily'）——xz 幂等查询若漏 content 过滤会被它误短路
    db.insert(mpPublishes).values({
      date: TEST_DATE, platform: "kuaishou", status: "ok", detail: "", published_at: 1,
      content: "daily",
    }).run();
    // xz 自己的 ok 行只压 xiaohongshu
    db.insert(mpPublishes).values({
      date: TEST_DATE, platform: "xiaohongshu", status: "ok", detail: "", published_at: 1,
      content: "xz",
    }).run();
    const client = fakeClient();
    const r = await publishXzVideo(TEST_DATE, { client, notify: vi.fn() });

    // kuaishou 照发（daily 行不算数），xiaohongshu 被 xz 自己的 ok 行短路
    expect(client.postVideo).toHaveBeenCalledTimes(1);
    expect(vi.mocked(client.postVideo).mock.calls[0][0].platform).toBe("kuaishou");
    expect(r.results).toEqual([{ platform: "kuaishou", status: "ok", detail: "" }]);
    // daily 行原样保留，未被 xz 落库覆盖
    const dailyRows = db.select().from(mpPublishes)
      .where(and(eq(mpPublishes.date, TEST_DATE), eq(mpPublishes.content, "daily"))).all();
    expect(dailyRows).toEqual([expect.objectContaining({ platform: "kuaishou", published_at: 1 })]);
  });

  it("无视频（video_path 空）静默跳过不进账本", async () => {
    seedXz({ video_path: "" });
    const client = fakeClient();
    const notify = vi.fn();
    const r = await publishXzVideo(TEST_DATE, { client, notify });
    expect(r.results).toEqual([]);
    expect(client.postVideo).not.toHaveBeenCalled();
    expect(db.select().from(mpPublishes).where(eq(mpPublishes.date, TEST_DATE)).all()).toHaveLength(0);
    expect(notify).not.toHaveBeenCalled();
  });

  it("xz_daily 行整体缺失 → 同样静默跳过", async () => {
    db.delete(xzDaily).where(eq(xzDaily.date, TEST_DATE)).run();
    const notify = vi.fn();
    const r = await publishXzVideo(TEST_DATE, { client: fakeClient(), notify });
    expect(r.results).toEqual([]);
    expect(notify).not.toHaveBeenCalled();
  });

  it("force:true 无视 ok 重发", async () => {
    seedXz();
    for (const platform of ["kuaishou", "xiaohongshu"] as const) {
      db.insert(mpPublishes).values({
        date: TEST_DATE, platform, status: "ok", detail: "", published_at: 1, content: "xz",
      }).run();
    }
    const client = fakeClient();

    // 非 force：全 ok → 全跳过不推送
    const notify1 = vi.fn();
    const r1 = await publishXzVideo(TEST_DATE, { client, notify: notify1 });
    expect(r1.results).toEqual([]);
    expect(client.postVideo).not.toHaveBeenCalled();
    expect(notify1).not.toHaveBeenCalled();

    // force：两平台都重发，published_at 刷新
    const r2 = await publishXzVideo(TEST_DATE, { client, notify: vi.fn(), force: true });
    expect(client.postVideo).toHaveBeenCalledTimes(2);
    expect(r2.results.map((x) => x.status)).toEqual(["ok", "ok"]);
    const rows = db.select().from(mpPublishes).where(eq(mpPublishes.date, TEST_DATE)).all();
    expect(rows).toHaveLength(2);
    expect(rows.every((x) => x.published_at > 1)).toBe(true);
  });

  it("单平台失败不传染 + 永不外抛：kuaishou 抛错 → failed 落库，xiaohongshu 照发", async () => {
    seedXz();
    const client = fakeClient({
      postVideo: vi.fn()
        .mockRejectedValueOnce(new Error("SAU /postVideo 失败 http=500 msg=元素找不到"))
        .mockResolvedValueOnce(undefined),
    });
    const r = await publishXzVideo(TEST_DATE, { client, notify: vi.fn() });
    expect(r.results).toEqual([
      expect.objectContaining({ platform: "kuaishou", status: "failed" }),
      expect.objectContaining({ platform: "xiaohongshu", status: "ok" }),
    ]);
    const rows = db.select().from(mpPublishes).where(eq(mpPublishes.date, TEST_DATE)).all();
    expect(rows.every((x) => x.content === "xz")).toBe(true);
  });

  it("SAU_API_BASE_URL 未配置 → 整体关闭", async () => {
    vi.stubEnv("SAU_API_BASE_URL", "");
    seedXz();
    const notify = vi.fn();
    const r = await publishXzVideo(TEST_DATE, { notify });
    expect(r.results).toEqual([]);
    expect(notify).not.toHaveBeenCalled();
  });

  it("getValidAccounts 整体失败 → 双平台 failed，不外抛", async () => {
    seedXz();
    const client = fakeClient({
      getValidAccounts: vi.fn().mockRejectedValue(new Error("SAU 挂了")),
    });
    const r = await publishXzVideo(TEST_DATE, { client, notify: vi.fn() });
    expect(r.results.map((x) => `${x.platform}:${x.status}`)).toEqual([
      "kuaishou:failed", "xiaohongshu:failed",
    ]);
    expect(r.results.every((x) => x.detail.includes("SAU 不可用"))).toBe(true);
    expect(client.postVideo).not.toHaveBeenCalled();
  });

  it("SAU 无账号 → 双平台 skipped 未登录，不调 postVideo", async () => {
    seedXz();
    const client = fakeClient({ getValidAccounts: vi.fn().mockResolvedValue([]) });
    const r = await publishXzVideo(TEST_DATE, { client, notify: vi.fn() });
    expect(r.results.map((x) => `${x.platform}:${x.status}`)).toEqual([
      "kuaishou:skipped", "xiaohongshu:skipped",
    ]);
    expect(r.results.every((x) => x.detail.includes("未登录"))).toBe(true);
    expect(client.postVideo).not.toHaveBeenCalled();
  });

  it("cookie 失效（status=0）→ skipped detail 含 cookie 过期，另一平台照发", async () => {
    seedXz();
    const client = fakeClient({
      getValidAccounts: vi.fn().mockResolvedValue([
        { id: 1, type: 4, filePath: "ks_uid.json", userName: "问山", status: 0 },
        { id: 2, type: 1, filePath: "xhs_uid.json", userName: "问山", status: 1 },
      ]),
    });
    const r = await publishXzVideo(TEST_DATE, { client, notify: vi.fn() });
    expect(r.results[0]).toMatchObject({ platform: "kuaishou", status: "skipped" });
    expect(r.results[0].detail).toContain("cookie 过期");
    expect(r.results[1]).toMatchObject({ platform: "xiaohongshu", status: "ok" });
    expect(client.postVideo).toHaveBeenCalledTimes(1);
  });

  it("in-flight：并发第二次直接空结果（守卫独立不与其他线共享）", async () => {
    seedXz();
    let release!: () => void;
    const gate = new Promise<void>((res) => { release = res; });
    const client = fakeClient({ postVideo: vi.fn().mockImplementation(() => gate) });
    const p1 = publishXzVideo(TEST_DATE, { client, notify: vi.fn() });
    await vi.waitFor(() => expect(isXzPublishInFlight()).toBe(true));
    const r2 = await publishXzVideo(TEST_DATE, { client, notify: vi.fn() });
    expect(r2.results).toEqual([]);
    release();
    await p1;
    expect(isXzPublishInFlight()).toBe(false);
  });
});

describe("notifyXzPublishResult", () => {
  it("实收 markdown 标题/正文带「问山星座榜分发结果」前缀（上游 buildPublishResultMarkdown 改措辞时此测试先红）", async () => {
    vi.mocked(sendMarkdown).mockClear().mockResolvedValue(true);
    await notifyXzPublishResult(TEST_DATE, [
      { platform: "kuaishou", status: "ok", detail: "" },
      { platform: "xiaohongshu", status: "failed", detail: "元素找不到" },
    ]);
    expect(sendMarkdown).toHaveBeenCalledOnce();
    const [title, text] = vi.mocked(sendMarkdown).mock.calls[0];
    expect(title).toBe(`问山星座榜分发结果 ${TEST_DATE}`);
    expect(text).toContain(`### 问山星座榜分发结果 ${TEST_DATE}`);
    // 替换必须真的发生：残留原标题 = 上游措辞已漂移、前缀替换静默失效
    expect(text).not.toContain("### 问山分发结果");
    expect(text).toContain("✗ 小红书：元素找不到");
  });

  it("sendMarkdown 抛错不外抛（吞一切错，口径同日运线 notifyPublishResult）", async () => {
    vi.mocked(sendMarkdown).mockClear().mockRejectedValue(new Error("钉钉挂了"));
    await expect(
      notifyXzPublishResult(TEST_DATE, [{ platform: "kuaishou", status: "ok", detail: "" }]),
    ).resolves.toBeUndefined();
  });
});
