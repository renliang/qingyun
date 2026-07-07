# 日运视频自动分发（SAU RPA） Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 视频生成成功后自动发布到视频号/小红书（首批灰度，抖音/快手代码就绪等开关），结果落库 + 钉钉分发消息 + admin 重发。

**Architecture:** 新增 `lib/publish/`（sau-client / video-meta / publish-daily）+ `lib/notify/publish-result.ts`。SAU（social-auto-upload）作为同机 Docker 邻居（127.0.0.1:5409），occult 的 `data/videos` 只读挂进它的 `videoFile/occult/`。分发是视频线的下游附属：永不外抛、单平台失败不传染。

**Tech Stack:** Next.js 16 App Router (nodejs runtime) / drizzle + better-sqlite3 / node-cron / vitest / SAU (Python+Flask+Playwright，独立容器)。

**Spec:** `docs/superpowers/specs/2026-07-07-auto-publish-design.md`（动手前先读）

---

**既有代码事实（实施前不用再考古）：**

- 迁移是 drizzle-kit 产物：改 `lib/db/schema.ts` 后跑 `pnpm db:generate` 产出 `db/migrations-sqlite/0006_*.sql`，**不要手写 SQL**。表定义风格照抄 `mpArticles`（lib/db/schema.ts:310）。
- `sendMarkdown(title, text, opts?)`（`@/lib/notify/dingtalk`）：未配 webhook 返回 false、吞一切错。
- `getDayPillar(date?: Date)`（`@/lib/bazi/today`）→ `{ date, gan, zhi }`（UTC+8）。
- admin 鉴权/202 异步模式照抄 `app/api/admin/mp-daily/video/regenerate/route.ts` 及其测试（含日期语义回环校验）。
- in-flight 防并发模式照抄 `lib/video/generate.ts`（模块级布尔 + `isVideoInFlight()`）。
- env 数值垃圾值防御模式照抄 `lib/video/mpt-client.ts` 的 `resolveTimeoutMs()`（NaN/空串/负数回落默认，坑 3f41bb1）。
- 新公开路由要加 middleware `PUBLIC_PREFIXES`（坑 #18）——本计划**没有**新公开路由（admin 路由走鉴权），不要加。
- 服务器长时命令用 `nohup … > /tmp/xx.log &` 脱会话（坑 #19）。
- `PUBLIC_BASE_URL` 现值 `http://140.143.168.131:3100`（域名失效期，坑 #14 相关）。

**SAU API 事实（2026-07-07 从上游 main 源码钉死，`sau_backend.py` + `myUtils/postVideo.py`）：**

- `POST {base}/postVideo`，JSON：`{ fileList: string[], accountList: string[], type: number, title: string, tags: string[], category: 0, enableTimer: false }`。
  - `type`：**1=小红书 2=视频号 3=抖音 4=快手**。
  - `fileList` 条目相对 SAU 的 `BASE_DIR/videoFile/` 解析（可含子路径，如 `occult/2026-07-07.mp4`）；`accountList` 条目相对 `BASE_DIR/cookiesFile/` 解析（值来自账号表的 filePath 列）。
  - **阻塞式**：Playwright 上传在请求 handler 内同步跑完，HTTP 响应即最终结果——`200 {code:200}` = 发布成功；`500 {code:500, msg:"发布失败: …"}` = 失败。单平台上传耗时 1-5 分钟，客户端超时要给足。
- `GET {base}/getValidAccounts`：逐账号起浏览器验 cookie（慢，约每账号 10-30s），返回 `{ code:200, data: rows }`，row 是数组 `[id, type, filePath, userName, status]`，`status` 1=有效 0=失效（同时回写它自己的库）。
- 首次登录：SAU Web UI（同端口 `/`）扫码，cookie 落容器内 `cookiesFile/`，账号入它的 SQLite。

---

### Task 1: mp_publishes 表（schema + 迁移 0006）

**Files:**
- Modify: `lib/db/schema.ts`（mpArticles 表定义之后追加）
- Modify: `lib/db/schema.test.ts`
- Generate: `db/migrations-sqlite/0006_*.sql`（drizzle-kit 产物，勿手写）

- [ ] **Step 1: 写失败测试** — `lib/db/schema.test.ts` 末尾加：

```ts
describe("mp_publishes", () => {
  const TEST_DATE = "1999-03-03";
  afterEach(() => {
    db.delete(mpPublishes).where(eq(mpPublishes.date, TEST_DATE)).run();
  });

  it("插入读回 + (date, platform) 唯一冲突 upsert 覆盖", () => {
    db.insert(mpPublishes).values({
      date: TEST_DATE, platform: "tencent", status: "failed", detail: "boom", published_at: 1,
    }).run();
    db.insert(mpPublishes).values({
      date: TEST_DATE, platform: "tencent", status: "ok", detail: "", published_at: 2,
    }).onConflictDoUpdate({
      target: [mpPublishes.date, mpPublishes.platform],
      set: { status: "ok", detail: "", published_at: 2 },
    }).run();
    const rows = db.select().from(mpPublishes).where(eq(mpPublishes.date, TEST_DATE)).all();
    expect(rows).toHaveLength(1);
    expect(rows[0].status).toBe("ok");
    expect(rows[0].published_at).toBe(2);
  });

  it("同日不同平台可并存", () => {
    db.insert(mpPublishes).values([
      { date: TEST_DATE, platform: "tencent", status: "ok", detail: "", published_at: 1 },
      { date: TEST_DATE, platform: "xiaohongshu", status: "skipped", detail: "cookie 过期", published_at: 1 },
    ]).run();
    expect(db.select().from(mpPublishes).where(eq(mpPublishes.date, TEST_DATE)).all()).toHaveLength(2);
  });
});
```

（import 处补 `mpPublishes`；该文件的 `db`/`eq` 已有。）

- [ ] **Step 2: 跑测试确认失败** — `pnpm vitest run lib/db/schema.test.ts`，期望 FAIL（mpPublishes 不存在）。
- [ ] **Step 3: 改 schema** — `lib/db/schema.ts` mpArticles 之后加：

```ts
/** 日运视频分发结果（spec auto-publish §5）；(date, platform) 唯一，重试 upsert 覆盖 */
export const mpPublishes = sqliteTable(
  "mp_publishes",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    /** yyyy-mm-dd */
    date: text("date").notNull(),
    /** tencent / xiaohongshu / douyin / kuaishou */
    platform: text("platform").notNull(),
    /** ok / failed / skipped；幂等只认 ok */
    status: text("status").notNull(),
    /** 错误摘要 / cookie 过期 / 平台返回 */
    detail: text("detail").notNull().default(""),
    /** 落库时间 epoch ms */
    published_at: integer("published_at").notNull(),
  },
  (t) => [uniqueIndex("idx_mp_publishes_date_platform").on(t.date, t.platform)],
);
```

- [ ] **Step 4: 生成迁移** — `pnpm db:generate`，确认产出 `db/migrations-sqlite/0006_*.sql` 含 `CREATE TABLE mp_publishes` + 唯一索引。
- [ ] **Step 5: 跑测试确认通过** — `pnpm vitest run lib/db/schema.test.ts`，期望 PASS。
- [ ] **Step 6: Commit** — `git add lib/db/schema.ts lib/db/schema.test.ts db/migrations-sqlite/ && git commit -m "feat(publish): mp_publishes 分发结果表（迁移 0006）"`

### Task 2: 标题/话题拼装 `lib/publish/video-meta.ts`

**Files:**
- Create: `lib/publish/video-meta.ts`
- Test: `lib/publish/video-meta.test.ts`

- [ ] **Step 1: 写失败测试**

```ts
import { describe, expect, it } from "vitest";
import { buildVideoMeta } from "./video-meta";

describe("buildVideoMeta", () => {
  it("标题 = 今日运势｜M月D日 干支日；tags 固定 + 关键词", () => {
    const m = buildVideoMeta("2026-07-08", "壬午", "稳");
    expect(m.title).toBe("今日运势｜7月8日 壬午日");
    expect(m.tags).toEqual(["每日运势", "今日运势", "国学智慧", "稳"]);
  });
  it("关键词缺省 → tags 只有固定三项", () => {
    const m = buildVideoMeta("2026-12-31", "甲子");
    expect(m.title).toBe("今日运势｜12月31日 甲子日");
    expect(m.tags).toEqual(["每日运势", "今日运势", "国学智慧"]);
  });
  it("关键词与固定项重复 → 去重", () => {
    expect(buildVideoMeta("2026-07-08", "壬午", "每日运势").tags).toEqual([
      "每日运势", "今日运势", "国学智慧",
    ]);
  });
});
```

- [ ] **Step 2: 跑测试确认失败** — `pnpm vitest run lib/publish/video-meta.test.ts`。
- [ ] **Step 3: 实现**

```ts
import "server-only";

/** 视频标题/话题确定性拼装（spec auto-publish §4.3）——不调 LLM，素材齐备即出 */

export interface VideoMeta {
  title: string;
  tags: string[];
}

const FIXED_TAGS = ["每日运势", "今日运势", "国学智慧"];

export function buildVideoMeta(date: string, ganzhi: string, keyword?: string): VideoMeta {
  const [, m, d] = date.split("-").map(Number);
  const tags = keyword && !FIXED_TAGS.includes(keyword) ? [...FIXED_TAGS, keyword] : [...FIXED_TAGS];
  return { title: `今日运势｜${m}月${d}日 ${ganzhi}日`, tags };
}
```

- [ ] **Step 4: 跑测试确认通过** — `pnpm vitest run lib/publish/video-meta.test.ts`。
- [ ] **Step 5: Commit** — `git add lib/publish/video-meta.* && git commit -m "feat(publish): 视频标题/话题确定性拼装"`

### Task 3: SAU 客户端 `lib/publish/sau-client.ts`

**Files:**
- Create: `lib/publish/sau-client.ts`
- Test: `lib/publish/sau-client.test.ts`

- [ ] **Step 1: 写失败测试**

```ts
import { afterEach, describe, expect, it, vi } from "vitest";
import { createSauClient, resolveUploadTimeoutMs, PLATFORM_TYPE } from "./sau-client";

const BASE = "http://sau:5409";
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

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
```

- [ ] **Step 2: 跑测试确认失败** — `pnpm vitest run lib/publish/sau-client.test.ts`。
- [ ] **Step 3: 实现**

```ts
import "server-only";

/**
 * social-auto-upload HTTP 客户端（spec auto-publish §4.1）
 *
 * SAU /postVideo 是阻塞式：HTTP 响应即最终发布结果（200 成功 / 500 失败），
 * 单平台上传 1-5 分钟，超时默认 5 分钟（SAU_UPLOAD_TIMEOUT_MS 覆盖，垃圾值回落默认）。
 * fileList 相对 SAU videoFile/ 解析；accountList 相对 cookiesFile/ 解析（值 = 账号表 filePath）。
 */

export type Platform = "tencent" | "xiaohongshu" | "douyin" | "kuaishou";

/** 与 SAU sau_backend.py postVideo 的 match/case 对齐：1=xhs 2=视频号 3=抖音 4=快手 */
export const PLATFORM_TYPE: Record<Platform, number> = {
  xiaohongshu: 1,
  tencent: 2,
  douyin: 3,
  kuaishou: 4,
};

export interface SauAccount {
  id: number;
  type: number;
  filePath: string;
  userName: string;
  status: number; // 1=cookie 有效 0=失效
}

export interface PostVideoInput {
  platform: Platform;
  /** 相对 SAU videoFile/ 的路径，如 occult/2026-07-08.mp4 */
  fileName: string;
  title: string;
  tags: string[];
  /** 账号 cookie 文件名（SauAccount.filePath） */
  accountFile: string;
}

export interface SauClient {
  getValidAccounts(): Promise<SauAccount[]>;
  postVideo(input: PostVideoInput): Promise<void>;
}

export interface SauClientOpts {
  fetchFn?: typeof fetch;
  uploadTimeoutMs?: number;
}

const DEFAULT_UPLOAD_TIMEOUT_MS = 5 * 60_000;
const ACCOUNTS_TIMEOUT_MS = 3 * 60_000; // 逐账号起浏览器验 cookie，慢

export function resolveUploadTimeoutMs(): number {
  const raw = Number(process.env.SAU_UPLOAD_TIMEOUT_MS);
  return Number.isFinite(raw) && raw > 0 ? raw : DEFAULT_UPLOAD_TIMEOUT_MS;
}

interface SauEnvelope<T> {
  code?: number;
  msg?: string | null;
  data?: T;
}

async function requestJson<T>(
  fetchFn: typeof fetch,
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<T> {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const resp = await fetchFn(url, { ...init, signal: ac.signal });
    const body = (await resp.json().catch(() => null)) as SauEnvelope<T> | null;
    if (!resp.ok || !body || body.code !== 200) {
      throw new Error(`SAU ${new URL(url).pathname} 失败 http=${resp.status} msg=${body?.msg ?? "无响应体"}`);
    }
    return body.data as T;
  } finally {
    clearTimeout(timer);
  }
}

export function createSauClient(baseUrl: string, opts: SauClientOpts = {}): SauClient {
  const fetchFn = opts.fetchFn ?? fetch;
  const uploadTimeout = opts.uploadTimeoutMs ?? resolveUploadTimeoutMs();

  return {
    async getValidAccounts() {
      const rows = await requestJson<unknown[][]>(
        fetchFn, `${baseUrl}/getValidAccounts`, {}, ACCOUNTS_TIMEOUT_MS,
      );
      return (rows ?? []).map((r) => ({
        id: Number(r[0]),
        type: Number(r[1]),
        filePath: String(r[2]),
        userName: String(r[3]),
        status: Number(r[4]),
      }));
    },

    async postVideo(input) {
      await requestJson<null>(fetchFn, `${baseUrl}/postVideo`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          fileList: [input.fileName],
          accountList: [input.accountFile],
          type: PLATFORM_TYPE[input.platform],
          title: input.title,
          tags: input.tags,
          category: 0,
          enableTimer: false,
        }),
      }, uploadTimeout);
    },
  };
}
```

- [ ] **Step 4: 跑测试确认通过** — `pnpm vitest run lib/publish/sau-client.test.ts`。
- [ ] **Step 5: Commit** — `git add lib/publish/sau-client.* && git commit -m "feat(publish): SAU 客户端（postVideo 阻塞语义 + 账号校验，源码钉死 schema）"`

### Task 4: 钉钉分发结果消息 `lib/notify/publish-result.ts`

**Files:**
- Create: `lib/notify/publish-result.ts`
- Test: `lib/notify/publish-result.test.ts`

- [ ] **Step 1: 写失败测试**

```ts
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
```

- [ ] **Step 2: 跑测试确认失败** — `pnpm vitest run lib/notify/publish-result.test.ts`。
- [ ] **Step 3: 实现**

```ts
import "server-only";
import type { Platform } from "@/lib/publish/sau-client";
import { sendMarkdown } from "./dingtalk";

/** 分发结果钉钉消息（spec auto-publish §8）——独立于素材消息，成败都发，吞一切错 */

export const PLATFORM_LABEL: Record<Platform, string> = {
  tencent: "视频号",
  xiaohongshu: "小红书",
  douyin: "抖音",
  kuaishou: "快手",
};

export interface PublishResultLine {
  platform: Platform;
  status: "ok" | "failed" | "skipped";
  detail: string;
}

const RENEW_HINT =
  "cookie 续期：`ssh -L 5409:127.0.0.1:5409 ubuntu@140.143.168.131` 后开 http://127.0.0.1:5409 扫码";

export function buildPublishResultMarkdown(
  date: string,
  results: PublishResultLine[],
): { title: string; text: string } {
  const mark = { ok: "✓", failed: "✗", skipped: "–" } as const;
  const lines = [`### 问山分发结果 ${date}`];
  for (const r of results) {
    const label = PLATFORM_LABEL[r.platform];
    lines.push(`${mark[r.status]} ${label}${r.detail ? `：${r.detail}` : ""}`);
  }
  if (results.some((r) => r.detail.includes("cookie"))) lines.push(RENEW_HINT);
  return { title: `问山分发结果 ${date}`, text: lines.join("\n\n") };
}

export async function notifyPublishResult(date: string, results: PublishResultLine[]): Promise<void> {
  try {
    const { title, text } = buildPublishResultMarkdown(date, results);
    const ok = await sendMarkdown(title, text);
    if (!ok) console.error(`[publish] 分发结果推送未成功 date=${date}`);
  } catch (e) {
    console.error(`[publish] 分发结果推送异常 date=${date}`, e);
  }
}
```

- [ ] **Step 4: 跑测试确认通过** — `pnpm vitest run lib/notify/publish-result.test.ts`。
- [ ] **Step 5: Commit** — `git add lib/notify/publish-result.* && git commit -m "feat(publish): 钉钉分发结果消息（含 cookie 续期指引）"`

### Task 5: 编排 `lib/publish/publish-daily.ts`

**Files:**
- Create: `lib/publish/publish-daily.ts`
- Test: `lib/publish/publish-daily.test.ts`

- [ ] **Step 1: 写失败测试**（DB 用真实 dev 库 + 独立 TEST_DATE，模式对齐 `lib/video/generate.test.ts`）

```ts
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { mpArticles, mpPublishes } from "@/lib/db/schema";
import { publishDailyVideo, isPublishInFlight } from "./publish-daily";
import type { SauClient } from "./sau-client";

const TEST_DATE = "1999-04-04";
const db = getDb();

function seedVideo() {
  db.delete(mpArticles).where(eq(mpArticles.date, TEST_DATE)).run();
  db.insert(mpArticles).values({
    date: TEST_DATE, content_html: "<p>x</p>", ai_text: "事业稳。",
    card_image_path: "", video_path: `data/videos/${TEST_DATE}.mp4`,
  }).run();
}

function fakeClient(overrides: Partial<SauClient> = {}): SauClient {
  return {
    getValidAccounts: vi.fn().mockResolvedValue([
      { id: 1, type: 2, filePath: "tencent_uid.json", userName: "问山", status: 1 },
      { id: 2, type: 1, filePath: "xhs_uid.json", userName: "问山", status: 1 },
    ]),
    postVideo: vi.fn().mockResolvedValue(undefined),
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

  it("video_path 空 → 放弃，不调 SAU 不推送", async () => {
    db.delete(mpArticles).where(eq(mpArticles.date, TEST_DATE)).run();
    db.insert(mpArticles).values({
      date: TEST_DATE, content_html: "<p>x</p>", ai_text: "x", card_image_path: "",
    }).run();
    const client = fakeClient();
    const notify = vi.fn();
    const r = await publishDailyVideo(TEST_DATE, { client, notify });
    expect(r.results).toEqual([]);
    expect(client.postVideo).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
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
    // tencent 已 ok 短路，只发 xiaohongshu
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
    expect(r.results).toHaveLength(1); // weibo 不进结果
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
});
```

- [ ] **Step 2: 跑测试确认失败** — `pnpm vitest run lib/publish/publish-daily.test.ts`。
- [ ] **Step 3: 实现**

```ts
import "server-only";
import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { mpArticles, mpPublishes } from "@/lib/db/schema";
import { getDayPillar } from "@/lib/bazi/today";
import { notifyPublishResult, type PublishResultLine } from "@/lib/notify/publish-result";
import { buildVideoMeta } from "./video-meta";
import { createSauClient, PLATFORM_TYPE, type Platform, type SauClient } from "./sau-client";

/**
 * 日运视频分发编排（spec auto-publish §4）
 *
 * 分发是视频线的下游附属：永不外抛、单平台失败不传染、结果全进钉钉。
 * SAU_API_BASE_URL 未配置 = 整体关闭（本地 dev 天然跳过）。
 * 幂等只认 ok（failed/skipped 每次重试都重新尝试）；force 无视 ok 重发。
 */

/** 发布顺序固定：视频号 → 小红书 → 抖音 → 快手（串行天然错峰） */
const PLATFORM_ORDER: Platform[] = ["tencent", "xiaohongshu", "douyin", "kuaishou"];

export interface PublishOpts {
  force?: boolean;
  client?: SauClient;
  notify?: (date: string, results: PublishResultLine[]) => Promise<void>;
}

let inFlight = false;

export function isPublishInFlight(): boolean {
  return inFlight;
}

function enabledPlatforms(): Platform[] {
  const raw = (process.env.PUBLISH_PLATFORMS ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  const known = raw.filter((p): p is Platform => p in PLATFORM_TYPE);
  for (const p of raw) {
    if (!(p in PLATFORM_TYPE)) console.warn(`[publish] 未知平台名跳过：${p}`);
  }
  return PLATFORM_ORDER.filter((p) => known.includes(p));
}

export async function publishDailyVideo(
  date: string,
  opts: PublishOpts = {},
): Promise<{ results: PublishResultLine[] }> {
  const baseUrl = process.env.SAU_API_BASE_URL ?? "";
  if (!baseUrl && !opts.client) {
    console.info(`[publish] SAU_API_BASE_URL 未配置，分发关闭 date=${date}`);
    return { results: [] };
  }
  if (inFlight) {
    console.warn(`[publish] 已有分发任务进行中，跳过 date=${date}`);
    return { results: [] };
  }
  inFlight = true;
  const t0 = Date.now();
  const notify = opts.notify ?? notifyPublishResult;
  const results: PublishResultLine[] = [];
  let attempted = false;

  try {
    const db = getDb();
    const [row] = db.select({ video_path: mpArticles.video_path })
      .from(mpArticles).where(eq(mpArticles.date, date)).limit(1).all();
    if (!row?.video_path) {
      console.warn(`[publish] 视频未生成，放弃分发 date=${date}`);
      return { results: [] };
    }

    const platforms = enabledPlatforms();
    if (platforms.length === 0) {
      console.info(`[publish] PUBLISH_PLATFORMS 为空，分发关闭 date=${date}`);
      return { results: [] };
    }
    attempted = true;

    const day = getDayPillar(new Date(`${date}T12:00:00+08:00`));
    const meta = buildVideoMeta(date, `${day.gan}${day.zhi}`);
    const client = opts.client ?? createSauClient(baseUrl);
    const fileName = `occult/${date}.mp4`;

    // 账号清单一次拉取（getValidAccounts 逐账号起浏览器，慢且重）
    let accounts: Awaited<ReturnType<SauClient["getValidAccounts"]>> = [];
    let accountsError = "";
    try {
      accounts = await client.getValidAccounts();
    } catch (e) {
      accountsError = e instanceof Error ? e.message : String(e);
      console.error(`[publish] 账号校验失败 date=${date}`, e);
    }

    for (const platform of platforms) {
      // 幂等：已 ok 且非 force → 跳过且不进结果（避免重复推送噪音）
      const [existing] = db.select().from(mpPublishes)
        .where(eq(mpPublishes.date, date)).all()
        .filter((r) => r.platform === platform).slice(0, 1);
      if (existing?.status === "ok" && !opts.force) continue;

      let line: PublishResultLine;
      if (accountsError) {
        line = { platform, status: "failed", detail: `SAU 不可用：${accountsError}` };
      } else {
        const account = accounts.find((a) => a.type === PLATFORM_TYPE[platform]);
        if (!account) {
          line = { platform, status: "skipped", detail: "未登录（SAU 无该平台账号）" };
        } else if (account.status !== 1) {
          line = { platform, status: "skipped", detail: "cookie 过期" };
        } else {
          try {
            await client.postVideo({
              platform, fileName, title: meta.title, tags: meta.tags,
              accountFile: account.filePath,
            });
            line = { platform, status: "ok", detail: "" };
            console.info(`[publish] ok platform=${platform} date=${date}`);
          } catch (e) {
            const msg = e instanceof Error ? e.message : String(e);
            line = { platform, status: "failed", detail: msg.slice(0, 200) };
            console.error(`[publish] failed platform=${platform} date=${date}`, e);
          }
        }
      }

      db.insert(mpPublishes).values({
        date, platform, status: line.status, detail: line.detail, published_at: Date.now(),
      }).onConflictDoUpdate({
        target: [mpPublishes.date, mpPublishes.platform],
        set: { status: line.status, detail: line.detail, published_at: Date.now() },
      }).run();
      results.push(line);
    }

    console.info(`[publish] done date=${date} ms=${Date.now() - t0} results=${results.map((r) => `${r.platform}:${r.status}`).join(",")}`);
    return { results };
  } catch (e) {
    console.error(`[publish] 分发异常 date=${date}`, e);
    return { results };
  } finally {
    inFlight = false;
    if (attempted && results.length > 0) {
      await notify(date, results).catch((e) => console.error(`[publish] 推送异常 date=${date}`, e));
    }
  }
}
```

**实现注意**：幂等短路的平台不进 `results`（全 ok 重跑 → results 空 → 不推送，避免每天 cron 重启补跑时重复消息）；`attempted` 只在真正进入平台循环前置 true。测试以上述用例为准。

- [ ] **Step 4: 跑测试确认通过** — `pnpm vitest run lib/publish/publish-daily.test.ts`。
- [ ] **Step 5: Commit** — `git add lib/publish/publish-daily.* && git commit -m "feat(publish): publishDailyVideo 编排（幂等 + in-flight + 单平台隔离 + 收尾推送）"`

### Task 6: admin 重发 route + PublishRetryButton

**Files:**
- Create: `app/api/admin/mp-daily/publish/regenerate/route.ts`
- Create: `app/admin/mp-daily/_components/PublishRetryButton.tsx`
- Test: `app/api/admin/mp-daily/publish/regenerate/route.test.ts`
- Test: `app/admin/mp-daily/_components/PublishRetryButton.test.tsx`

结构/鉴权/日期校验**逐行照抄** `app/api/admin/mp-daily/video/regenerate/route.ts` 与其测试（含 2026-02-31 语义回环校验），差异仅：

- import 换 `publishDailyVideo, isPublishInFlight`（`@/lib/publish/publish-daily`）
- fire-and-forget 调 `publishDailyVideo(date, { force: true })`
- 日志前缀 `[publish]`

按钮**逐行照抄** `VideoRegenerateButton.tsx` 与其测试，差异仅：

- endpoint `/api/admin/mp-daily/publish/regenerate`
- 文案：按钮「重新分发」、202 提示「已开始分发，约 10 分钟后刷新本页查看」、409「已有分发任务进行中」

- [ ] **Step 1: 写 route 失败测试**（照抄 video/regenerate/route.test.ts，vi.mock 目标换 `@/lib/publish/publish-daily`，断言 `publishDailyVideo` 被以 `(date, { force: true })` 调用；6 个用例：401/404/409/202/非法格式 400/语义非法 2026-02-31 → 400）
- [ ] **Step 2: 跑测试确认失败** — `pnpm vitest run app/api/admin/mp-daily/publish/regenerate/route.test.ts`。
- [ ] **Step 3: 实现 route**（照抄模板改三处，见上）
- [ ] **Step 4: 写按钮失败测试 + 实现按钮**（照抄 VideoRegenerateButton 及测试，4 用例：202/409/500/网络错误）
- [ ] **Step 5: 跑两组测试确认通过** — `pnpm vitest run app/api/admin/mp-daily/publish "app/admin/mp-daily/_components/PublishRetryButton.test.tsx"`。
- [ ] **Step 6: Commit** — `git add app/api/admin/mp-daily/publish app/admin/mp-daily/_components/PublishRetryButton.* && git commit -m "feat(publish): admin 重新分发（202 异步 + 409 防重）"`

### Task 7: admin 页「分发」区块

**Files:**
- Modify: `app/admin/mp-daily/page.tsx`（日运视频 section 之后、「最近 7 天」之前）
- Modify: `app/admin/mp-daily/page.test.tsx`

- [ ] **Step 1: 补失败测试** — 沿用该文件既有 arrange（链式 getDb mock + `dbRows`；需为 mp_publishes 查询扩展 mock：该文件的 getDb mock 返回链需要能按表区分——最简做法是让 `select()` 链的 `.all()` 依调用顺序返回 `dbRows`（文章行）与新增的 `publishRows`；实施时先读该文件现状再定）：

```tsx
it("分发区块：有记录 → 平台徽章 ✓/✗/–；无记录 → 显示未分发 + 重新分发按钮", async () => {
  // arrange：publishRows = [
  //   { date: TODAY, platform: "tencent", status: "ok", detail: "", published_at: 1 },
  //   { date: TODAY, platform: "xiaohongshu", status: "skipped", detail: "cookie 过期", published_at: 1 },
  // ]
  // 断言：文案含 "✓ 视频号"、"– 小红书"、"cookie 过期"；按钮「重新分发」存在
});
```

- [ ] **Step 2: 跑测试确认失败** — `pnpm vitest run app/admin/mp-daily/page.test.tsx`。
- [ ] **Step 3: 实现区块** — 视频 section 之后插入（`PLATFORM_LABEL` 从 `@/lib/notify/publish-result` import；`publishes` 为服务端查询 `mpPublishes` 当日行）：

```tsx
      {today ? (
        <section style={{ marginTop: 24 }}>
          <h2 style={{ fontSize: 15 }}>分发</h2>
          {publishes.length > 0 ? (
            <ul style={{ fontSize: 13, paddingLeft: 18 }}>
              {publishes.map((p) => (
                <li key={p.platform}>
                  {p.status === "ok" ? "✓" : p.status === "failed" ? "✗" : "–"}{" "}
                  {PLATFORM_LABEL[p.platform as keyof typeof PLATFORM_LABEL] ?? p.platform}
                  {p.detail ? `：${p.detail}` : ""}
                </li>
              ))}
            </ul>
          ) : (
            <p style={{ color: "#8a7a9a", fontSize: 13 }}>今日未分发。</p>
          )}
          <PublishRetryButton date={today.date} />
        </section>
      ) : null}
```

page.tsx 数据查询处加：

```tsx
const publishes = today
  ? db.select().from(mpPublishes).where(eq(mpPublishes.date, today.date)).all()
  : [];
```

- [ ] **Step 4: 跑测试确认通过** — `pnpm vitest run app/admin/mp-daily/page.test.tsx`，并全量 `pnpm typecheck`。
- [ ] **Step 5: Commit** — `git add app/admin/mp-daily/ && git commit -m "feat(publish): admin 页分发区块（平台徽章 + 重发）"`

### Task 8: cron 接线 + env 模板

**Files:**
- Modify: `instrumentation.ts`（mp-daily-video 任务体）
- Modify: `.env.prod.example`

- [ ] **Step 1: 改 instrumentation.ts** — mp-daily-video 任务体串上分发（publishDailyVideo 永不 throw；生成失败/无视频时它自会放弃）：

```ts
  if (!listRegistered().some((j) => j.name === "mp-daily-video")) {
    const { publishDailyVideo } = await import("@/lib/publish/publish-daily");
    registerJob({
      name: "mp-daily-video",
      expr: process.env.CRON_DAILY_VIDEO ?? "30 8 * * *",
      task: async () => {
        const date = getDayPillar().date;
        await generateDailyVideo(date);
        await publishDailyVideo(date); // 分发（spec auto-publish §4）；未配 SAU env 时空转
      },
    });
  }
```

（注意 admin「重新生成视频」**不**自动触发分发——重生成后是否重发由运营在 admin 点「重新分发」决定。）

- [ ] **Step 2: 全量回归确认无破坏** — `pnpm typecheck && pnpm test`，期望全 PASS（cron 注册无直接单测断言任务体，若有相关测试失败按新任务体修断言）。
- [ ] **Step 3: 改 .env.prod.example** — 追加：

```bash
# ===== 自动分发（spec auto-publish）=====
# SAU API（docker 网络内地址）；不配置 = 分发整体关闭
SAU_API_BASE_URL=http://sau:5409
# 首批灰度平台（逗号分隔：tencent,xiaohongshu,douyin,kuaishou）
PUBLISH_PLATFORMS=tencent,xiaohongshu
# 单平台上传超时 ms（默认 5 分钟）
# SAU_UPLOAD_TIMEOUT_MS=300000
```

- [ ] **Step 4: Commit** — `git add instrumentation.ts .env.prod.example && git commit -m "feat(publish): cron 视频后串分发；env 模板补 SAU"`

### Task 9: 部署（服务器操作 checklist，人工/主 session 执行）

**前置（用户动作）**：视频号/小红书账号可扫码登录（抖音/快手后续）。

- [ ] **Step 1: SAU 上服务器** — 本地 `git clone https://github.com/dreammis/social-auto-upload ~/Desktop/workspace/social-auto-upload`（服务器连不上 GitHub），rsync 到服务器 `~/social-auto-upload`（排除 .git）。
- [ ] **Step 2: 定制 compose** — 服务器 `~/social-auto-upload/docker-compose.prod.yml`（新建，参考上游 Dockerfile）：

```yaml
services:
  sau:
    build: .
    container_name: sau
    ports:
      - "127.0.0.1:5409:5409"
    volumes:
      - ./cookiesFile:/app/cookiesFile
      - ./db:/app/db
      - /home/ubuntu/occult/data/videos:/app/videoFile/occult:ro
    restart: unless-stopped
    cpus: 0.5
    mem_limit: 1536m
    networks: [default, occult]
networks:
  occult:
    external: true
    name: occult_default
```

⚠️ 构建注意：pip 走清华源（`-i https://pypi.tuna.tsinghua.edu.cn/simple`）、Playwright/Patchright 浏览器下载走 npmmirror（`PLAYWRIGHT_DOWNLOAD_HOST=https://npmmirror.com/mirrors/playwright`）——按上游 Dockerfile 实际内容微调，构建用 `nohup … > /tmp/sau-build.log &` 脱会话（坑 #19）。若上游 Dockerfile 与 :5409 端口/路径有出入，以实测为准并把差异记回本 plan。

- [ ] **Step 3: 起服务 + 冒烟** — `docker compose -f docker-compose.prod.yml up -d`；验证：`curl -sS http://127.0.0.1:5409/getAccounts` 返回 `{"code":200,...}`；`ss -tlnp | grep 5409` 只绑 127.0.0.1；`docker exec sau ls /app/videoFile/occult | head -3` 能看到 mp4。
- [ ] **Step 4: 扫码登录** — 用户 `ssh -L 5409:127.0.0.1:5409 ubuntu@140.143.168.131`，浏览器开 `http://127.0.0.1:5409`，Web UI 里视频号/小红书逐个扫码；完成后 `curl -sS http://127.0.0.1:5409/getValidAccounts` 确认两账号 `status=1`。
- [ ] **Step 5: occult 侧部署** — `.env.prod` 追加 Task 8 的三项 env → rsync occult 代码 → `nohup` 重建 → 容器 env 验证（`docker compose exec qingyun env | grep -E "SAU_|PUBLISH_"` 非空 + 关键 env 计数 ≥11，坑 #8）。
- [ ] **Step 6: 端到端验证** — admin 页点「重新分发」→ 202 → ~10 分钟后刷新：分发区块出现 ✓ 视频号 / ✓ 小红书；钉钉收到「问山分发结果」消息；到视频号/小红书 App 确认视频真实可见。
- [ ] **Step 7: 收尾** — CLAUDE.md §2 加 SAU 邻居表（目录/容器/端口/卷/登录方式/续期命令）+ 坑清单如有新增；memory 更新（mpt-video 或新条目：SAU 上线状态 + 灰度平台 + 抖音/快手开启条件）；TODOS.md 记「抖音/快手开关」与「小红书图文 RPA 评估」。

---

## Self-Review 记录

- **Spec 覆盖**：§4 编排→T5、§4.1 客户端→T3、§4.3 meta→T2、§5 表→T1、§6 cookie→T3/T5（skipped+指引）、§7 admin→T6/T7、§8 钉钉→T4、§9 env→T8、§10 部署→T9、§11 灰度→env 默认值 T8+T9 收尾记录、§12 测试矩阵→逐条落在 T1-T7 的测试、§13 风险→SAU schema 已从源码钉死（本 plan「SAU API 事实」节），部署 Step 3 冒烟兜底。无缺口。
- **类型一致性**：`Platform`/`SauClient`/`PublishResultLine`/`PLATFORM_TYPE`/`PLATFORM_LABEL` 各任务间签名一致；T5 的 notify 签名 `(date, results)` 与 T4 `notifyPublishResult` 对齐；T7 的 `PLATFORM_LABEL` import 路径与 T4 定义一致。
- **占位符扫描**：T6 采用「照抄既有文件改三处」模式（参照物 route/按钮在 P2 已存在且经双审查，属 DRY 而非占位）；T7 Step 1 测试骨架标注了「实施时先读 page.test.tsx 现状」——该文件 mock 结构是既有事实，与 P2 plan Task 11 同样处理方式。
- **已知风险写明**：T5 幂等短路不进 results（防重复推送）；T9 上游 Dockerfile 可能与假设有出入（以实测为准回写 plan）；getValidAccounts 慢（3 分钟超时）。
