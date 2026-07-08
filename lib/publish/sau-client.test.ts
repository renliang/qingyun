import { afterEach, describe, expect, it, vi } from "vitest";
import { createSauClient, resolveUploadTimeoutMs, PLATFORM_TYPE } from "./sau-client";

const BASE = "http://sau:5409";
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

function jsonResp(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

describe("PLATFORM_TYPE", () => {
  it("映射与 SAU postVideo match/case 对齐", () => {
    expect(PLATFORM_TYPE).toEqual({ xiaohongshu: 1, tencent: 2, douyin: 3, kuaishou: 4 });
  });
});

describe("getValidAccounts", () => {
  it("GET /getValidAccounts，行数组转对象", async () => {
    const fetchFn = vi.fn().mockResolvedValue(jsonResp({
      code: 200, msg: null,
      data: [[1, 2, "tencent_uid.json", "问山", 1], [2, 1, "xhs_uid.json", "问山", 0]],
    }));
    const c = createSauClient(BASE, { fetchFn });
    const accounts = await c.getValidAccounts();
    expect(vi.mocked(fetchFn).mock.calls[0][0]).toBe(`${BASE}/getValidAccounts`);
    expect(accounts).toEqual([
      { id: 1, type: 2, filePath: "tencent_uid.json", userName: "问山", status: 1 },
      { id: 2, type: 1, filePath: "xhs_uid.json", userName: "问山", status: 0 },
    ]);
  });
  it("HTTP 非 200 / code 非 200 → throw", async () => {
    const bad = vi.fn().mockResolvedValue(new Response("boom", { status: 500 }));
    await expect(createSauClient(BASE, { fetchFn: bad }).getValidAccounts()).rejects.toThrow();
    const badCode = vi.fn().mockResolvedValue(jsonResp({ code: 500, msg: "x", data: null }));
    await expect(createSauClient(BASE, { fetchFn: badCode }).getValidAccounts()).rejects.toThrow();
  });
});

describe("postVideo", () => {
  it("payload 固化：fileList 相对路径、type 映射、category 0、enableTimer false", async () => {
    const fetchFn = vi.fn().mockResolvedValue(jsonResp({ code: 200, msg: "发布任务已提交", data: null }));
    const c = createSauClient(BASE, { fetchFn });
    await c.postVideo({
      platform: "tencent", fileName: "occult/2026-07-08.mp4",
      title: "今日运势｜7月8日 壬午日", tags: ["每日运势"], accountFile: "tencent_uid.json",
    });
    const [url, init] = vi.mocked(fetchFn).mock.calls[0];
    expect(url).toBe(`${BASE}/postVideo`);
    expect(JSON.parse(init!.body as string)).toEqual({
      fileList: ["occult/2026-07-08.mp4"],
      accountList: ["tencent_uid.json"],
      type: 2,
      title: "今日运势｜7月8日 壬午日",
      tags: ["每日运势"],
      category: 0,
      enableTimer: false,
    });
  });
  it("code 500（SAU 发布失败）→ throw 且带 msg", async () => {
    const fetchFn = vi.fn().mockResolvedValue(jsonResp({ code: 500, msg: "发布失败: 元素找不到", data: null }, 500));
    await expect(createSauClient(BASE, { fetchFn }).postVideo({
      platform: "xiaohongshu", fileName: "a.mp4", title: "t", tags: [], accountFile: "x.json",
    })).rejects.toThrow(/元素找不到/);
  });
});

describe("resolveUploadTimeoutMs", () => {
  it("垃圾值/空串/负数回落默认 5 分钟，合法值生效", () => {
    vi.stubEnv("SAU_UPLOAD_TIMEOUT_MS", "5m");
    expect(resolveUploadTimeoutMs()).toBe(300_000);
    vi.stubEnv("SAU_UPLOAD_TIMEOUT_MS", "");
    expect(resolveUploadTimeoutMs()).toBe(300_000);
    vi.stubEnv("SAU_UPLOAD_TIMEOUT_MS", "-1");
    expect(resolveUploadTimeoutMs()).toBe(300_000);
    vi.stubEnv("SAU_UPLOAD_TIMEOUT_MS", "600000");
    expect(resolveUploadTimeoutMs()).toBe(600_000);
  });
});
