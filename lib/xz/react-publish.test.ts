import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { and, eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { mpPublishes, xzReactDaily } from "@/lib/db/schema";
import { sendMarkdown } from "@/lib/notify/dingtalk";
import { publishReactVideo, isReactPublishInFlight, notifyReactPublishResult } from "./react-publish";
import type { SauClient } from "@/lib/publish/sau-client";

// mock 发送端而非 notify 注入点：notifyReactPublishResult 的测试要验证实收 markdown 措辞
vi.mock("@/lib/notify/dingtalk", () => ({
  sendMarkdown: vi.fn().mockResolvedValue(true),
}));

const TEST_DATE = "1999-06-06"; // 历史日期且与其他 publish 测试错开，防并行互踩账本
const db = getDb();

function seedReact(extra: Partial<typeof xzReactDaily.$inferInsert> = {}) {
  db.delete(xzReactDaily).where(eq(xzReactDaily.date, TEST_DATE)).run();
  db.insert(xzReactDaily).values({
    date: TEST_DATE, topic: "加班到晚上十点", script: "反应梗口播稿",
    video_path: `data/videos/${TEST_DATE}-xzreact.mp4`, ...extra,
  }).run();
}

// type 4=快手 1=小红书（SAU 账号表约定）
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
  db.delete(xzReactDaily).where(eq(xzReactDaily.date, TEST_DATE)).run();
});

describe("publishReactVideo", () => {
  it("成功发布 kuaishou+xiaohongshu，账本行 content='xzreact'，文件名 {date}-xzreact.mp4", async () => {
    seedReact();
    const client = fakeClient();
    const notify = vi.fn().mockResolvedValue(undefined);
    const r = await publishReactVideo(TEST_DATE, { client, notify });

    expect(r.results.map((x) => `${x.platform}:${x.status}`)).toEqual(["kuaishou:ok", "xiaohongshu:ok"]);
    expect(vi.mocked(client.postVideo).mock.calls[0][0]).toMatchObject({
      platform: "kuaishou",
      fileName: `occult/${TEST_DATE}-xzreact.mp4`,
      accountFile: "ks_uid.json",
      title: "十二星座遇到这些事的反应｜6月6日",
      tags: ["星座", "搞笑", "十二星座"],
    });
    const rows = db.select().from(mpPublishes).where(eq(mpPublishes.date, TEST_DATE)).all();
    expect(rows).toHaveLength(2);
    expect(rows.every((x) => x.content === "xzreact" && x.status === "ok")).toBe(true);
    expect(notify).toHaveBeenCalledOnce();
  });

  it("三线幂等隔离：daily/xz 同日同平台 ok 行不影响 xzreact 发布", async () => {
    seedReact();
    // 另两线同日同平台的 ok 行——xzreact 幂等查询若漏 content 过滤会被误短路
    db.insert(mpPublishes).values({ date: TEST_DATE, platform: "kuaishou", status: "ok", detail: "", published_at: 1, content: "daily" }).run();
    db.insert(mpPublishes).values({ date: TEST_DATE, platform: "kuaishou", status: "ok", detail: "", published_at: 1, content: "xz" }).run();
    // xzreact 自己的 ok 行只压 xiaohongshu
    db.insert(mpPublishes).values({ date: TEST_DATE, platform: "xiaohongshu", status: "ok", detail: "", published_at: 1, content: "xzreact" }).run();
    const client = fakeClient();
    const r = await publishReactVideo(TEST_DATE, { client, notify: vi.fn() });

    // kuaishou 照发（daily/xz 行不算数），xiaohongshu 被 xzreact 自己的 ok 行短路
    expect(client.postVideo).toHaveBeenCalledTimes(1);
    expect(vi.mocked(client.postVideo).mock.calls[0][0].platform).toBe("kuaishou");
    expect(r.results).toEqual([{ platform: "kuaishou", status: "ok", detail: "" }]);
    // daily/xz 行原样保留，未被 xzreact 落库覆盖
    const others = db.select().from(mpPublishes)
      .where(and(eq(mpPublishes.date, TEST_DATE), eq(mpPublishes.platform, "kuaishou"))).all();
    expect(others.filter((x) => x.content === "daily")).toHaveLength(1);
    expect(others.filter((x) => x.content === "xz")).toHaveLength(1);
    expect(others.filter((x) => x.content === "xzreact")).toHaveLength(1);
  });

  it("无视频（video_path 空）静默跳过不进账本", async () => {
    seedReact({ video_path: "" });
    const client = fakeClient();
    const notify = vi.fn();
    const r = await publishReactVideo(TEST_DATE, { client, notify });
    expect(r.results).toEqual([]);
    expect(client.postVideo).not.toHaveBeenCalled();
    expect(db.select().from(mpPublishes).where(eq(mpPublishes.date, TEST_DATE)).all()).toHaveLength(0);
    expect(notify).not.toHaveBeenCalled();
  });

  it("xz_react_daily 行整体缺失 → 静默跳过", async () => {
    db.delete(xzReactDaily).where(eq(xzReactDaily.date, TEST_DATE)).run();
    const notify = vi.fn();
    const r = await publishReactVideo(TEST_DATE, { client: fakeClient(), notify });
    expect(r.results).toEqual([]);
    expect(notify).not.toHaveBeenCalled();
  });

  it("force:true 无视 ok 重发", async () => {
    seedReact();
    for (const platform of ["kuaishou", "xiaohongshu"] as const) {
      db.insert(mpPublishes).values({ date: TEST_DATE, platform, status: "ok", detail: "", published_at: 1, content: "xzreact" }).run();
    }
    const client = fakeClient();
    const r1 = await publishReactVideo(TEST_DATE, { client, notify: vi.fn() });
    expect(r1.results).toEqual([]);
    expect(client.postVideo).not.toHaveBeenCalled();

    const r2 = await publishReactVideo(TEST_DATE, { client, notify: vi.fn(), force: true });
    expect(client.postVideo).toHaveBeenCalledTimes(2);
    expect(r2.results.map((x) => x.status)).toEqual(["ok", "ok"]);
  });

  it("单平台失败不传染 + 永不外抛", async () => {
    seedReact();
    const client = fakeClient({
      postVideo: vi.fn()
        .mockRejectedValueOnce(new Error("SAU /postVideo 失败 http=500"))
        .mockResolvedValueOnce(undefined),
    });
    const r = await publishReactVideo(TEST_DATE, { client, notify: vi.fn() });
    expect(r.results).toEqual([
      expect.objectContaining({ platform: "kuaishou", status: "failed" }),
      expect.objectContaining({ platform: "xiaohongshu", status: "ok" }),
    ]);
  });

  it("SAU_API_BASE_URL 未配置 → 整体关闭", async () => {
    vi.stubEnv("SAU_API_BASE_URL", "");
    seedReact();
    const notify = vi.fn();
    const r = await publishReactVideo(TEST_DATE, { notify });
    expect(r.results).toEqual([]);
    expect(notify).not.toHaveBeenCalled();
  });

  it("in-flight：并发第二次直接空结果（守卫独立）", async () => {
    seedReact();
    let release!: () => void;
    const gate = new Promise<void>((res) => { release = res; });
    const client = fakeClient({ postVideo: vi.fn().mockImplementation(() => gate) });
    const p1 = publishReactVideo(TEST_DATE, { client, notify: vi.fn() });
    await vi.waitFor(() => expect(isReactPublishInFlight()).toBe(true));
    const r2 = await publishReactVideo(TEST_DATE, { client, notify: vi.fn() });
    expect(r2.results).toEqual([]);
    release();
    await p1;
    expect(isReactPublishInFlight()).toBe(false);
  });
});

describe("notifyReactPublishResult", () => {
  it("实收 markdown 带「问山反应梗分发结果」前缀（上游改措辞时先红）", async () => {
    vi.mocked(sendMarkdown).mockClear().mockResolvedValue(true);
    await notifyReactPublishResult(TEST_DATE, [
      { platform: "kuaishou", status: "ok", detail: "" },
      { platform: "xiaohongshu", status: "failed", detail: "元素找不到" },
    ]);
    expect(sendMarkdown).toHaveBeenCalledOnce();
    const [title, text] = vi.mocked(sendMarkdown).mock.calls[0];
    expect(title).toBe(`问山反应梗分发结果 ${TEST_DATE}`);
    expect(text).toContain(`### 问山反应梗分发结果 ${TEST_DATE}`);
    expect(text).not.toContain("### 问山分发结果");
  });

  it("sendMarkdown 抛错不外抛", async () => {
    vi.mocked(sendMarkdown).mockClear().mockRejectedValue(new Error("钉钉挂了"));
    await expect(
      notifyReactPublishResult(TEST_DATE, [{ platform: "kuaishou", status: "ok", detail: "" }]),
    ).resolves.toBeUndefined();
  });
});
