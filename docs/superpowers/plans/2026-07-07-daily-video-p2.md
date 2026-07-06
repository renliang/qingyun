# 日运视频 P2（每日自动生成 + 钉钉推送 + admin 交付） Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 每天 08:00 生成日运文章、08:30 自动合成日运短视频（MoneyPrinterTurbo），素材（卡片图/竖图/视频）通过钉钉群机器人推送带 token 直链，admin 页可预览/下载/手动重试。

**Architecture:** 新增 `lib/video/`（口播稿/素材清单/MPT 客户端/编排）与 `lib/notify/`（钉钉）。视频线是文章线的下游附属：任何失败不外抛、不污染文章字段；钉钉推送又是视频线的下游附属，吞错只记日志。素材通过公开路由 `/api/mp-assets/[date]` 以 HMAC token 鉴权提供（钉钉与 admin 共用）。

**Tech Stack:** Next.js 16 App Router (nodejs runtime) / drizzle + better-sqlite3 / node-cron / node:crypto / vitest。

**Spec:** `docs/superpowers/specs/2026-07-07-daily-video-p2-design.md`（含决策记录与部署段，动手前先读一遍）

**既有代码事实（实施前不用再考古）：**

- `chat({ messages, stream: false })`（`@/lib/ai/client`）永不 throw，失败返回兜底文案；判失败用 `isAiFallback(text)`，**绝不用 tokensUsed===0**（CLAUDE.md 坑 #15）。
- `AiFn = () => Promise<{ text: string; tokensUsed: number }>`（`@/lib/mp/article-content`）。
- `getDayPillar(date?: Date): { date: string; gan: Stem; zhi: Branch }`（`@/lib/bazi/today`，UTC+8）。
- `computeAttributes(day): Attributes`（`@/lib/fortune/attributes`）：`{ color: {name, hex}, direction: string, hour: {branch, range}, number: number }`。
- `getLunarToday(date?: Date).lunarMonthDay`（`@/lib/util/lunar-date`）→ 如 `"五月廿二"`。
- `getAlmanac(date): { yi: string[], ji: string[] }`（`@/lib/mp/article-content`）。
- 迁移是 drizzle-kit 产物：改 `lib/db/schema.ts` 后跑 `pnpm db:generate` 自动产出 `db/migrations-sqlite/0005_*.sql` + meta；`lib/db/client.ts` 启动时自动 apply，**不要手写 SQL 迁移文件**。
- admin 鉴权模式（照抄 `app/api/admin/mp-daily/regenerate/route.ts`）：`requireUserId()` 401 / `isAdminUser()` false → 404 掩护。
- 测试 mock 模式照抄 `app/api/admin/mp-daily/regenerate/route.test.ts`（vi.mock 模块 + vi.mocked）。
- `SESSION_SECRET` 为生产必配 env（session cookie 已用）。
- MPT API（P1 已验证）：`POST {base}/api/v1/videos` 提交（响应 `data.task_id`）、`GET {base}/api/v1/tasks/{id}` 轮询（`data.videos` 非空 = 完成，`data.state === -1` = 失败）、`GET {base}/tasks/{id}/final-1.mp4` 下载产物。素材必须用容器内路径 `/MoneyPrinterTurbo/storage/local_videos/*.mp4`。

---

### Task 1: mp_articles 加 video_path 列（schema + 迁移）

**Files:**
- Modify: `lib/db/schema.ts`（mpArticles 表定义，~L310-324）
- Modify: `lib/db/schema.test.ts`（mp_articles 用例）
- Generate: `db/migrations-sqlite/0005_*.sql`（drizzle-kit 产物，勿手写）

- [ ] **Step 1: 写失败测试** — `lib/db/schema.test.ts` 里找到现有 mp_articles 插入测试（TEST_DATE="1999-01-01" 那个），在插入 values 里加 `video_path: "data/videos/1999-01-01.mp4"`，断言读回 `row.video_path` 相等；另断言不传 video_path 时默认空串：

```ts
it("mp_articles.video_path 默认空串，可写入路径", () => {
  db.delete(mpArticles).where(eq(mpArticles.date, TEST_DATE)).run();
  db.insert(mpArticles).values({
    date: TEST_DATE, content_html: "<p>x</p>", ai_text: "x",
    card_image_path: "",
  }).run();
  const [row] = db.select().from(mpArticles).where(eq(mpArticles.date, TEST_DATE)).all();
  expect(row.video_path).toBe("");
  db.update(mpArticles).set({ video_path: `data/videos/${TEST_DATE}.mp4` })
    .where(eq(mpArticles.date, TEST_DATE)).run();
  const [row2] = db.select().from(mpArticles).where(eq(mpArticles.date, TEST_DATE)).all();
  expect(row2.video_path).toBe(`data/videos/${TEST_DATE}.mp4`);
});
```

- [ ] **Step 2: 跑测试确认失败** — `pnpm vitest run lib/db/schema.test.ts`，期望 FAIL（video_path 列不存在 / 类型错误）。
- [ ] **Step 3: 改 schema** — `lib/db/schema.ts` mpArticles 表 `xhs_image_path` 行后加：

```ts
  /** 日运视频 data/videos/{date}.mp4；空串 = 未生成/失败（spec daily-video-p2 §3） */
  video_path: text("video_path").notNull().default(""),
```

- [ ] **Step 4: 生成迁移** — `pnpm db:generate`，确认产出 `db/migrations-sqlite/0005_*.sql` 内容为 `ALTER TABLE mp_articles ADD ... video_path`。
- [ ] **Step 5: 跑测试确认通过** — `pnpm vitest run lib/db/schema.test.ts`，期望 PASS。
- [ ] **Step 6: Commit** — `git add lib/db/schema.ts lib/db/schema.test.ts db/migrations-sqlite/ && git commit -m "feat(video): mp_articles 加 video_path 列（迁移 0005）"`

### Task 2: 素材 token `lib/mp/asset-token.ts`

**Files:**
- Create: `lib/mp/asset-token.ts`
- Test: `lib/mp/asset-token.test.ts`

- [ ] **Step 1: 写失败测试**

```ts
import { afterEach, describe, expect, it, vi } from "vitest";
import { assetToken, verifyAssetToken } from "./asset-token";

describe("asset-token", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("同 date 稳定、异 date 不同、长度 32 hex", () => {
    vi.stubEnv("SESSION_SECRET", "test-secret");
    const t1 = assetToken("2026-07-08");
    expect(t1).toBe(assetToken("2026-07-08"));
    expect(t1).toMatch(/^[0-9a-f]{32}$/);
    expect(t1).not.toBe(assetToken("2026-07-09"));
  });

  it("verify：正确 token 过、篡改/长度不符不过", () => {
    vi.stubEnv("SESSION_SECRET", "test-secret");
    const t = assetToken("2026-07-08");
    expect(verifyAssetToken("2026-07-08", t)).toBe(true);
    expect(verifyAssetToken("2026-07-09", t)).toBe(false);
    expect(verifyAssetToken("2026-07-08", t.slice(0, 31) + "0")).toBe(false);
    expect(verifyAssetToken("2026-07-08", "short")).toBe(false);
  });

  it("SESSION_SECRET 缺失 → assetToken throw、verify 返回 false", () => {
    vi.stubEnv("SESSION_SECRET", "");
    expect(() => assetToken("2026-07-08")).toThrow();
    expect(verifyAssetToken("2026-07-08", "0".repeat(32))).toBe(false);
  });
});
```

- [ ] **Step 2: 跑测试确认失败** — `pnpm vitest run lib/mp/asset-token.test.ts`，期望 FAIL（模块不存在）。
- [ ] **Step 3: 实现**

```ts
import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * 素材路由 HMAC token（spec daily-video-p2 §4.5c）
 *
 * token = HMAC-SHA256(SESSION_SECRET, "mp-assets:{date}") hex 前 32 字符。
 * 按日期确定、不过期：素材本身是待公开发布内容，泄露单日 token 只暴露该日素材。
 */

function computeToken(date: string, secret: string): string {
  return createHmac("sha256", secret).update(`mp-assets:${date}`).digest("hex").slice(0, 32);
}

export function assetToken(date: string): string {
  const secret = process.env.SESSION_SECRET;
  if (!secret) throw new Error("SESSION_SECRET 未配置，无法签发素材 token");
  return computeToken(date, secret);
}

export function verifyAssetToken(date: string, token: string): boolean {
  const secret = process.env.SESSION_SECRET;
  if (!secret || token.length !== 32) return false;
  const expected = Buffer.from(computeToken(date, secret));
  const actual = Buffer.from(token);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}
```

- [ ] **Step 4: 跑测试确认通过** — `pnpm vitest run lib/mp/asset-token.test.ts`，期望 PASS。
- [ ] **Step 5: Commit** — `git add lib/mp/asset-token.* && git commit -m "feat(video): 素材路由 HMAC token 签发与校验"`

### Task 3: 钉钉机器人 `lib/notify/dingtalk.ts`

**Files:**
- Create: `lib/notify/dingtalk.ts`
- Test: `lib/notify/dingtalk.test.ts`

参照物：coin 项目 `/Users/edy/Desktop/workspace/coin/alerts/dingtalk.py`（加签算法必须与其对齐：`HMAC-SHA256(secret, "{ts}\n{secret}")` → base64 → urlencode）。

- [ ] **Step 1: 写失败测试**

```ts
import { afterEach, describe, expect, it, vi } from "vitest";
import { signUrl, sendMarkdown } from "./dingtalk";

afterEach(() => vi.unstubAllEnvs());

describe("signUrl", () => {
  it("加签算法与 coin alerts/dingtalk.py 对齐（固定输入快照）", () => {
    // python: hmac.new(b"SECabc", b"1700000000000\nSECabc", sha256) → base64 → quote_plus
    const url = signUrl("https://oapi.dingtalk.com/robot/send?access_token=tok", "SECabc", 1700000000000);
    expect(url).toContain("access_token=tok");
    expect(url).toContain("&timestamp=1700000000000&sign=");
    // 快照锁死算法（值由 node 侧首跑生成后回填，实现时先跑一次取值）
    expect(url).toMatchSnapshot();
  });
  it("webhook 无 query 时用 ? 连接", () => {
    expect(signUrl("https://x/robot", "SECabc", 1)).toMatch(/robot\?timestamp=1&sign=/);
  });
});

describe("sendMarkdown", () => {
  it("未配置 webhook → false，且不发请求", async () => {
    vi.stubEnv("DINGTALK_WEBHOOK", "");
    const fetchFn = vi.fn();
    expect(await sendMarkdown("t", "x", { fetchFn })).toBe(false);
    expect(fetchFn).not.toHaveBeenCalled();
  });
  it("errcode=0 → true；payload 为 markdown 类型", async () => {
    const fetchFn = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ errcode: 0 }), { status: 200 }),
    );
    const ok = await sendMarkdown("标题", "**正文**", {
      webhook: "https://x/robot?access_token=t", secret: "", fetchFn,
    });
    expect(ok).toBe(true);
    const body = JSON.parse(vi.mocked(fetchFn).mock.calls[0][1]!.body as string);
    expect(body).toEqual({ msgtype: "markdown", markdown: { title: "标题", text: "**正文**" } });
  });
  it("网络错误 / errcode 非 0 → false 不抛", async () => {
    const boom = vi.fn().mockRejectedValue(new Error("net"));
    expect(await sendMarkdown("t", "x", { webhook: "https://x", secret: "", fetchFn: boom })).toBe(false);
    const denied = vi.fn().mockResolvedValue(new Response(JSON.stringify({ errcode: 310000 })));
    expect(await sendMarkdown("t", "x", { webhook: "https://x", secret: "", fetchFn: denied })).toBe(false);
  });
});
```

- [ ] **Step 2: 跑测试确认失败** — `pnpm vitest run lib/notify/dingtalk.test.ts`，期望 FAIL。
- [ ] **Step 3: 实现**

```ts
import "server-only";
import { createHmac } from "node:crypto";

/**
 * 钉钉自定义群机器人推送（移植 coin alerts/dingtalk.py，spec daily-video-p2 §4.5b）
 *
 * env：DINGTALK_WEBHOOK（含 access_token 完整地址）、DINGTALK_SECRET（加签密钥 SEC 开头，
 * 关键词安全模式留空）。未配置 webhook 静默返回 false；任何网络/接口错误吞掉返回 false，
 * 推送失败绝不影响生成主流程。
 */

const DEFAULT_TIMEOUT_MS = 10_000;

export interface SendOpts {
  webhook?: string;
  secret?: string;
  fetchFn?: typeof fetch;
  timeoutMs?: number;
}

/** 加签：HMAC-SHA256(secret, "{ts}\n{secret}") → base64 → urlencode，与钉钉官方/coin 对齐 */
export function signUrl(webhook: string, secret: string, timestampMs: number): string {
  const hmac = createHmac("sha256", secret).update(`${timestampMs}\n${secret}`).digest("base64");
  const sign = encodeURIComponent(hmac);
  const sep = webhook.includes("?") ? "&" : "?";
  return `${webhook}${sep}timestamp=${timestampMs}&sign=${sign}`;
}

export async function sendMarkdown(title: string, text: string, opts: SendOpts = {}): Promise<boolean> {
  const webhook = opts.webhook ?? process.env.DINGTALK_WEBHOOK ?? "";
  const secret = opts.secret ?? process.env.DINGTALK_SECRET ?? "";
  if (!webhook) return false;

  const url = secret ? signUrl(webhook, secret, Date.now()) : webhook;
  const fetchFn = opts.fetchFn ?? fetch;
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), opts.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  try {
    const resp = await fetchFn(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ msgtype: "markdown", markdown: { title, text } }),
      signal: ac.signal,
    });
    const data = (await resp.json()) as { errcode?: number };
    return data.errcode === 0;
  } catch (e) {
    console.error("[notify] 钉钉推送失败", e);
    return false;
  } finally {
    clearTimeout(timer);
  }
}
```

注意 `encodeURIComponent` 与 python `urllib.parse.quote_plus` 对 base64 字符集（`+/=`）编码结果一致（`+`→`%2B`、`/`→`%2F`、`=`→`%3D`）；快照测试首跑后把生成值固化。

- [ ] **Step 4: 跑测试确认通过** — `pnpm vitest run lib/notify/dingtalk.test.ts`（首跑生成快照，检查 sign 值非空后再跑一次确认稳定）。
- [ ] **Step 5: Commit** — `git add lib/notify/dingtalk.* && git commit -m "feat(notify): 钉钉群机器人 sendMarkdown（加签，移植 coin）"`

### Task 4: 素材消息组装 `lib/notify/daily-assets.ts`

**Files:**
- Create: `lib/notify/daily-assets.ts`
- Test: `lib/notify/daily-assets.test.ts`

- [ ] **Step 1: 写失败测试**

```ts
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
```

- [ ] **Step 2: 跑测试确认失败** — `pnpm vitest run lib/notify/daily-assets.test.ts`。
- [ ] **Step 3: 实现**

```ts
import "server-only";
import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { mpArticles } from "@/lib/db/schema";
import { getDayPillar } from "@/lib/bazi/today";
import { assetToken } from "@/lib/mp/asset-token";
import { sendMarkdown } from "./dingtalk";

/**
 * 日运素材钉钉消息（spec daily-video-p2 §4.5b）
 *
 * 绝对 URL 一律 PUBLIC_BASE_URL 拼（CLAUDE.md 坑 #14，反代后请求推导不可达）。
 * notifyDailyAssets 吞一切错误：推送是视频线的下游附属，失败只记日志。
 */

interface AssetRow {
  date: string;
  ganzhi: string;
  degraded: boolean;
  video_path: string;
  card_image_path: string;
  xhs_image_path: string;
}

export function buildDailyAssetsMarkdown(row: AssetRow): { title: string; text: string } {
  const base = process.env.PUBLIC_BASE_URL ?? "https://demo.aifuturex.com";
  const t = assetToken(row.date);
  const asset = (v: "card" | "xhs" | "video") => `${base}/api/mp-assets/${row.date}?v=${v}&token=${t}`;

  const lines = [
    `### 问山日运素材 ${row.date}`,
    `**${row.ganzhi}日** · 文章 ✓${row.degraded ? "（⚠️ AI 降级，建议后台重生成）" : ""} · 视频 ${row.video_path ? "✓" : "✗ 未生成，可去后台重试"}`,
  ];
  if (row.card_image_path) lines.push(`![卡片](${asset("card")})`);
  if (row.video_path) lines.push(`- [下载视频 mp4](${asset("video")})`);
  if (row.xhs_image_path) lines.push(`- [下载小红书竖图](${asset("xhs")})`);
  lines.push(`- [管理后台](${base}/admin/mp-daily)`);

  return { title: `问山日运素材 ${row.date}`, text: lines.join("\n\n") };
}

/** 读库组消息并推送；行缺失/任何错误吞掉只记日志 */
export async function notifyDailyAssets(date: string): Promise<void> {
  try {
    const [row] = getDb().select().from(mpArticles).where(eq(mpArticles.date, date)).limit(1).all();
    if (!row) {
      await sendMarkdown(`问山日运素材 ${date}`, `### 问山日运素材 ${date}\n\n⚠️ 今日文章未生成，请到后台排查。`);
      return;
    }
    const day = getDayPillar(new Date(`${date}T12:00:00+08:00`));
    const msg = buildDailyAssetsMarkdown({
      date, ganzhi: `${day.gan}${day.zhi}`, degraded: row.degraded,
      video_path: row.video_path, card_image_path: row.card_image_path, xhs_image_path: row.xhs_image_path,
    });
    const ok = await sendMarkdown(msg.title, msg.text);
    if (!ok) console.error(`[notify] 日运素材推送未成功 date=${date}（webhook 未配或接口失败）`);
  } catch (e) {
    console.error(`[notify] 日运素材推送异常 date=${date}`, e);
  }
}
```

- [ ] **Step 4: 跑测试确认通过** — `pnpm vitest run lib/notify/daily-assets.test.ts`。
- [ ] **Step 5: Commit** — `git add lib/notify/daily-assets.* && git commit -m "feat(notify): 日运素材钉钉 markdown 组装与推送"`

### Task 5: 素材清单 `lib/video/materials.ts`

**Files:**
- Create: `lib/video/materials.ts`
- Test: `lib/video/materials.test.ts`

- [ ] **Step 1: 写失败测试**

```ts
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { listMaterials } from "./materials";

let dir: string;
beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "mpt-mat-"));
  vi.stubEnv("MPT_MATERIALS_DIR", dir);
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await fs.rm(dir, { recursive: true, force: true });
});

describe("listMaterials", () => {
  it("只取 .mp4，映射为 MPT 容器内路径，排序稳定", async () => {
    await fs.writeFile(path.join(dir, "mist_01.mp4"), "");
    await fs.writeFile(path.join(dir, "bamboo_02.mp4"), "");
    await fs.writeFile(path.join(dir, "notes.txt"), "");
    expect(await listMaterials()).toEqual([
      "/MoneyPrinterTurbo/storage/local_videos/bamboo_02.mp4",
      "/MoneyPrinterTurbo/storage/local_videos/mist_01.mp4",
    ]);
  });
  it("目录为空 → throw", async () => {
    await expect(listMaterials()).rejects.toThrow(/素材/);
  });
  it("目录缺失 → throw", async () => {
    vi.stubEnv("MPT_MATERIALS_DIR", path.join(dir, "nope"));
    await expect(listMaterials()).rejects.toThrow();
  });
});
```

- [ ] **Step 2: 跑测试确认失败** — `pnpm vitest run lib/video/materials.test.ts`。
- [ ] **Step 3: 实现**

```ts
import "server-only";
import fs from "node:fs/promises";

/**
 * MPT 本地素材清单（spec daily-video-p2 §4.2）
 *
 * 读主应用容器只读挂载的素材目录（宿主 ~/MoneyPrinterTurbo/storage/local_videos），
 * 映射为 MPT 容器内路径（MPT 路径白名单要求，见 CLAUDE.md §2 同机邻居表）。
 * 服务器素材增删自动生效，代码零改动。
 */

const MPT_CONTAINER_PREFIX = "/MoneyPrinterTurbo/storage/local_videos";
const DEFAULT_DIR = "/app/mpt-materials";

export async function listMaterials(): Promise<string[]> {
  const dir = process.env.MPT_MATERIALS_DIR ?? DEFAULT_DIR;
  const names = await fs.readdir(dir); // 目录缺失自然 throw ENOENT
  const mp4s = names.filter((n) => n.endsWith(".mp4")).sort();
  if (mp4s.length === 0) throw new Error(`素材目录为空：${dir}（检查 compose 只读挂载）`);
  return mp4s.map((n) => `${MPT_CONTAINER_PREFIX}/${n}`);
}
```

- [ ] **Step 4: 跑测试确认通过** — `pnpm vitest run lib/video/materials.test.ts`。
- [ ] **Step 5: Commit** — `git add lib/video/materials.* && git commit -m "feat(video): MPT 素材清单（readdir 挂载目录映射容器路径）"`

### Task 6: 口播稿 `lib/video/script.ts`

**Files:**
- Create: `lib/video/script.ts`
- Test: `lib/video/script.test.ts`

- [ ] **Step 1: 写失败测试**

```ts
import { describe, expect, it } from "vitest";
import { buildScriptPrompt, buildVideoScript, fallbackScript, type VideoScriptInput } from "./script";
import { __TEST__ } from "@/lib/ai/client";

const input: VideoScriptInput = {
  date: "2026-07-08", ganzhi: "壬午", lunarMonthDay: "五月廿三",
  aiText: "事业：稳步推进。财运：宜盘点。感情：多沟通。",
  attributes: {
    color: { name: "朱红", hex: "#c03f2e" }, direction: "正南",
    hour: { branch: "午", range: "11:00-13:00" }, number: 7,
  },
};

describe("buildScriptPrompt", () => {
  it("含日期/干支/农历/原文/固定结尾要求", () => {
    const p = buildScriptPrompt(input);
    for (const kw of ["7月8", "壬午", "五月廿三", "稳步推进", "我是问山", "220", "260"]) {
      expect(p).toContain(kw);
    }
  });
});

describe("fallbackScript", () => {
  it("确定性拼稿：含干支/幸运项/固定结尾，长度 120-300 字", () => {
    const s = fallbackScript(input);
    for (const kw of ["壬午", "朱红", "7", "正南", "我是问山，每天一分钟，看清今天的运势。我们明天见。"]) {
      expect(s).toContain(kw);
    }
    expect(s.length).toBeGreaterThan(120);
    expect(s.length).toBeLessThan(300);
  });
});

describe("buildVideoScript", () => {
  it("AI 正常 → 用 AI 稿，degraded=false", async () => {
    const ai = async () => ({ text: "  今天壬午日，稳。我是问山。  ", tokensUsed: 0 }); // tokensUsed=0 也算成功（坑 #15）
    const r = await buildVideoScript(input, ai);
    expect(r).toEqual({ script: "今天壬午日，稳。我是问山。", degraded: false });
  });
  it("AI 返回兜底文案 → fallback 稿，degraded=true", async () => {
    const ai = async () => ({ text: __TEST__.FALLBACK_TEXT, tokensUsed: 0 });
    const r = await buildVideoScript(input, ai);
    expect(r.degraded).toBe(true);
    expect(r.script).toBe(fallbackScript(input));
  });
  it("AI 抛错 / 空文本 → fallback，不外抛", async () => {
    const boom = async () => { throw new Error("net"); };
    expect((await buildVideoScript(input, boom)).degraded).toBe(true);
    const empty = async () => ({ text: "   ", tokensUsed: 5 });
    expect((await buildVideoScript(input, empty)).degraded).toBe(true);
  });
});
```

- [ ] **Step 2: 跑测试确认失败** — `pnpm vitest run lib/video/script.test.ts`。
- [ ] **Step 3: 实现**

```ts
import "server-only";
import { isAiFallback } from "@/lib/ai/client";
import type { AiFn } from "@/lib/mp/article-content";
import type { Attributes } from "@/lib/fortune/attributes";

/**
 * 日运视频口播稿（spec daily-video-p2 §4.1）
 *
 * AI 改写固化 P1 样片人工稿风格（few-shot 样片全文在 prompt 里）；
 * 失败判定沿用 isAiFallback（CLAUDE.md 坑 #15，绝不看 tokensUsed），
 * 失败/空文本落确定性 fallback 稿——任何情况下都有可用稿，不阻塞合成。
 */

export interface VideoScriptInput {
  date: string; // yyyy-mm-dd
  ganzhi: string;
  lunarMonthDay: string; // 如 "五月廿三"
  aiText: string; // mp_articles.ai_text 书面日运
  attributes: Attributes;
}

const ENDING = "我是问山，每天一分钟，看清今天的运势。我们明天见。";

/** P1 样片人工稿（2026-07-06 辛巳日），few-shot 用 */
const SAMPLE_SCRIPT =
  "7月6号，辛巳日，农历五月廿二。今天的关键词，是稳。事业上，适合把手头的事按部就班往前推。" +
  "重要的决定别急着拍板，多放一晚，答案会更清楚。财运方面，今天宜盘点、宜记录。大额支出先放一放，" +
  "捂住口袋，就是进账。感情里，少一点猜测，多一句直接的沟通。把话说开，比什么都强。" +
  "今日幸运色，象牙白。幸运数字，六。幸运方位，东南。傍晚五点到七点，是一天里的顺风时段，" +
  "重要的事，不妨放在这个时间办。" + ENDING;

function dateSpoken(date: string): string {
  const [, m, d] = date.split("-").map(Number);
  return `${m}月${d}号`;
}

export function buildScriptPrompt(input: VideoScriptInput): string {
  const a = input.attributes;
  return [
    `把下面的书面日运解读，改写成一段 220-260 字的短视频口播稿。`,
    `今天是 ${dateSpoken(input.date)}，${input.ganzhi}日，农历${input.lunarMonthDay}。`,
    `幸运色：${a.color.name}；幸运数字：${a.number}；幸运方位：${a.direction}；吉时：${a.hour.branch}时（${a.hour.range}）。`,
    `\n【书面原文】\n${input.aiText}\n`,
    `\n【风格范例（严格模仿其结构与口吻）】\n${SAMPLE_SCRIPT}\n`,
    `\n要求：口语短句、温和克制、给可执行建议；结构 = 日期干支农历开场 → 「今天的关键词，是X」`,
    `→ 事业/财运/感情各 1-2 句 → 幸运色/数字/方位 → 吉时提示 → 固定结尾「${ENDING}」。`,
    `不要吉凶断言、不要提 AI、不要标题和开场白，直接输出口播稿正文。`,
  ].join("");
}

export function fallbackScript(input: VideoScriptInput): string {
  const a = input.attributes;
  return [
    `${dateSpoken(input.date)}，${input.ganzhi}日，农历${input.lunarMonthDay}。今天的关键词，是稳。`,
    `事业上，按既定节奏推进手头的事，重要决定多放一晚再定。`,
    `财运方面，宜盘点、宜记录，大额支出先缓一缓。`,
    `感情里，少猜多问，把话说开，比什么都强。`,
    `今日幸运色，${a.color.name}。幸运数字，${a.number}。幸运方位，${a.direction}。`,
    `${a.hour.branch}时，${a.hour.range}，是一天里的顺风时段，重要的事不妨放在这个时间办。`,
    ENDING,
  ].join("");
}

export async function buildVideoScript(
  input: VideoScriptInput,
  ai: AiFn,
): Promise<{ script: string; degraded: boolean }> {
  try {
    const r = await ai();
    const text = r.text.trim();
    if (text && !isAiFallback(r.text)) return { script: text, degraded: false };
  } catch (e) {
    console.error("[mp-video] 口播稿 AI 失败，降级 fallback", e);
  }
  return { script: fallbackScript(input), degraded: true };
}
```

- [ ] **Step 4: 跑测试确认通过** — `pnpm vitest run lib/video/script.test.ts`。
- [ ] **Step 5: Commit** — `git add lib/video/script.* && git commit -m "feat(video): 口播稿 AI 改写（固化样片风格）+ 确定性 fallback"`

### Task 7: MPT 客户端 `lib/video/mpt-client.ts`

**Files:**
- Create: `lib/video/mpt-client.ts`
- Test: `lib/video/mpt-client.test.ts`

- [ ] **Step 1: 写失败测试**

```ts
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createMptClient } from "./mpt-client";

const BASE = "http://mpt:8080";
let dir: string;
beforeEach(async () => { dir = await fs.mkdtemp(path.join(os.tmpdir(), "mpt-cli-")); });
afterEach(async () => { await fs.rm(dir, { recursive: true, force: true }); vi.restoreAllMocks(); });

function jsonResp(body: unknown): Response {
  return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
}

describe("submit", () => {
  it("POST /api/v1/videos，payload 固化样片参数，返回 task_id", async () => {
    const fetchFn = vi.fn().mockResolvedValue(jsonResp({ status: 200, data: { task_id: "t1" } }));
    const c = createMptClient(BASE, { fetchFn });
    const id = await c.submit("稿子", "今日运势 壬午日", ["/MoneyPrinterTurbo/storage/local_videos/a.mp4"]);
    expect(id).toBe("t1");
    const [url, init] = vi.mocked(fetchFn).mock.calls[0];
    expect(url).toBe(`${BASE}/api/v1/videos`);
    const p = JSON.parse(init!.body as string);
    expect(p).toMatchObject({
      video_subject: "今日运势 壬午日", video_script: "稿子", video_aspect: "9:16",
      video_concat_mode: "random", video_clip_duration: 4, video_source: "local",
      voice_name: "zh-CN-YunxiNeural-Male", voice_rate: 1.0, bgm_type: "random", bgm_volume: 0.2,
      subtitle_enabled: true, subtitle_position: "bottom", font_size: 60, n_threads: 2, video_count: 1,
    });
    expect(p.video_materials).toEqual([{ provider: "local", url: "/MoneyPrinterTurbo/storage/local_videos/a.mp4", duration: 0 }]);
  });
  it("HTTP 非 200 → throw", async () => {
    const fetchFn = vi.fn().mockResolvedValue(new Response("boom", { status: 500 }));
    await expect(createMptClient(BASE, { fetchFn }).submit("s", "sub", [])).rejects.toThrow();
  });
});

describe("poll", () => {
  it("videos 非空 → resolve；state=-1 → reject；超时 → reject", async () => {
    const pending = jsonResp({ data: { state: 4, progress: 50 } });
    const done = jsonResp({ data: { state: 1, videos: ["http://x/tasks/t1/final-1.mp4"] } });
    const fetchFn = vi.fn().mockResolvedValueOnce(pending).mockResolvedValueOnce(done);
    const c = createMptClient(BASE, { fetchFn, pollIntervalMs: 1, timeoutMs: 5000 });
    await expect(c.poll("t1")).resolves.toBeUndefined();

    const failed = vi.fn().mockResolvedValue(jsonResp({ data: { state: -1 } }));
    await expect(createMptClient(BASE, { fetchFn: failed, pollIntervalMs: 1 }).poll("t2")).rejects.toThrow(/失败/);

    const never = vi.fn().mockResolvedValue(jsonResp({ data: { state: 4 } }));
    await expect(
      createMptClient(BASE, { fetchFn: never, pollIntervalMs: 1, timeoutMs: 5 }).poll("t3"),
    ).rejects.toThrow(/超时/);
  });
});

describe("download", () => {
  it("GET /tasks/{id}/final-1.mp4 写入 dest", async () => {
    const fetchFn = vi.fn().mockResolvedValue(new Response(Buffer.from("MP4DATA")));
    const dest = path.join(dir, "out.mp4");
    await createMptClient(BASE, { fetchFn }).download("t1", dest);
    expect(vi.mocked(fetchFn).mock.calls[0][0]).toBe(`${BASE}/tasks/t1/final-1.mp4`);
    expect(await fs.readFile(dest, "utf8")).toBe("MP4DATA");
  });
  it("404 → throw，不写文件", async () => {
    const fetchFn = vi.fn().mockResolvedValue(new Response(null, { status: 404 }));
    const dest = path.join(dir, "out.mp4");
    await expect(createMptClient(BASE, { fetchFn }).download("t1", dest)).rejects.toThrow();
    await expect(fs.access(dest)).rejects.toThrow();
  });
});
```

- [ ] **Step 2: 跑测试确认失败** — `pnpm vitest run lib/video/mpt-client.test.ts`。
- [ ] **Step 3: 实现**

```ts
import "server-only";
import fs from "node:fs/promises";

/**
 * MoneyPrinterTurbo HTTP 客户端（spec daily-video-p2 §4.3）
 *
 * payload 固化 P1 样片验证过的整套参数（新素材男声版）。
 * 完成判定 = data.videos 非空；失败 = state === -1；超时默认 40 分钟
 * （P1 实测 52s 片约 11 分钟，3 倍余量）。
 * 产物路径模式自己拼（config endpoint="" 时响应里的 URL host 在容器网络不可达）。
 */

export interface MptClientOpts {
  fetchFn?: typeof fetch;
  pollIntervalMs?: number;
  timeoutMs?: number;
}

export interface MptClient {
  submit(script: string, subject: string, materials: string[]): Promise<string>;
  poll(taskId: string): Promise<void>;
  download(taskId: string, destAbsPath: string): Promise<void>;
}

const REQUEST_TIMEOUT_MS = 60_000;
const DOWNLOAD_TIMEOUT_MS = 10 * 60_000;
const DEFAULT_POLL_INTERVAL_MS = 30_000;
const DEFAULT_TIMEOUT_MS = Number(process.env.MPT_TIMEOUT_MS ?? 40 * 60_000);

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function fetchWithTimeout(fetchFn: typeof fetch, url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  try {
    return await fetchFn(url, { ...init, signal: ac.signal });
  } finally {
    clearTimeout(timer);
  }
}

export function createMptClient(baseUrl: string, opts: MptClientOpts = {}): MptClient {
  const fetchFn = opts.fetchFn ?? fetch;
  const interval = opts.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
  const timeout = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  return {
    async submit(script, subject, materials) {
      const payload = {
        video_subject: subject,
        video_script: script,
        video_aspect: "9:16",
        video_concat_mode: "random",
        video_clip_duration: 4,
        video_source: "local",
        video_materials: materials.map((url) => ({ provider: "local", url, duration: 0 })),
        voice_name: "zh-CN-YunxiNeural-Male",
        voice_rate: 1.0,
        bgm_type: "random",
        bgm_volume: 0.2,
        subtitle_enabled: true,
        subtitle_position: "bottom",
        font_size: 60,
        n_threads: 2,
        video_count: 1,
      };
      const resp = await fetchWithTimeout(fetchFn, `${baseUrl}/api/v1/videos`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      }, REQUEST_TIMEOUT_MS);
      if (!resp.ok) throw new Error(`MPT submit HTTP ${resp.status}`);
      const data = (await resp.json()) as { data?: { task_id?: string } };
      const taskId = data.data?.task_id;
      if (!taskId) throw new Error("MPT submit 响应缺 task_id");
      return taskId;
    },

    async poll(taskId) {
      const deadline = Date.now() + timeout;
      for (;;) {
        const resp = await fetchWithTimeout(fetchFn, `${baseUrl}/api/v1/tasks/${taskId}`, {}, REQUEST_TIMEOUT_MS);
        if (resp.ok) {
          const body = (await resp.json()) as { data?: { state?: number; videos?: string[] } };
          if (body.data?.videos?.length) return;
          if (body.data?.state === -1) throw new Error(`MPT 任务失败 taskId=${taskId}`);
        }
        // 单次查询非 200 不立刻判死（MPT 合成高峰偶发超时），交给总超时兜底
        if (Date.now() >= deadline) throw new Error(`MPT 任务超时 taskId=${taskId}（>${timeout}ms）`);
        await sleep(interval);
      }
    },

    async download(taskId, destAbsPath) {
      const resp = await fetchWithTimeout(fetchFn, `${baseUrl}/tasks/${taskId}/final-1.mp4`, {}, DOWNLOAD_TIMEOUT_MS);
      if (!resp.ok) throw new Error(`MPT download HTTP ${resp.status} taskId=${taskId}`);
      const buf = Buffer.from(await resp.arrayBuffer());
      await fs.writeFile(destAbsPath, buf);
    },
  };
}
```

- [ ] **Step 4: 跑测试确认通过** — `pnpm vitest run lib/video/mpt-client.test.ts`。
- [ ] **Step 5: Commit** — `git add lib/video/mpt-client.* && git commit -m "feat(video): MPT 客户端 submit/poll/download（固化样片 payload）"`

### Task 8: 编排 `lib/video/generate.ts`

**Files:**
- Create: `lib/video/generate.ts`
- Test: `lib/video/generate.test.ts`

- [ ] **Step 1: 写失败测试**（关键用例；DB 直接用真实 dev 库 + 独立 TEST_DATE，模式对齐 `lib/db/schema.test.ts`）

```ts
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs/promises";
import path from "node:path";
import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { mpArticles } from "@/lib/db/schema";
import { generateDailyVideo, isVideoInFlight } from "./generate";
import type { MptClient } from "./mpt-client";

const TEST_DATE = "1999-02-02"; // 避开 cron/其他测试
const db = getDb();

function seedArticle(overrides: Partial<typeof mpArticles.$inferInsert> = {}) {
  db.delete(mpArticles).where(eq(mpArticles.date, TEST_DATE)).run();
  db.insert(mpArticles).values({
    date: TEST_DATE, content_html: "<p>x</p>", ai_text: "事业稳。财运稳。感情稳。",
    card_image_path: "", ...overrides,
  }).run();
}

function fakeMpt(overrides: Partial<MptClient> = {}): MptClient {
  return {
    submit: vi.fn().mockResolvedValue("task-1"),
    poll: vi.fn().mockResolvedValue(undefined),
    download: vi.fn().mockImplementation(async (_id: string, dest: string) => {
      await fs.mkdir(path.dirname(dest), { recursive: true });
      await fs.writeFile(dest, "MP4");
    }),
    ...overrides,
  };
}

const okAi = async () => ({ text: "口播稿正文，我是问山。", tokensUsed: 1 });
const okMaterials = async () => ["/MoneyPrinterTurbo/storage/local_videos/a.mp4"];

beforeEach(() => vi.stubEnv("MPT_API_BASE_URL", "http://mpt:8080"));
afterEach(async () => {
  vi.unstubAllEnvs();
  db.delete(mpArticles).where(eq(mpArticles.date, TEST_DATE)).run();
  await fs.rm(path.join(process.cwd(), `data/videos/${TEST_DATE}.mp4`), { force: true });
});

describe("generateDailyVideo", () => {
  it("MPT_API_BASE_URL 未配置 → 功能关闭，不推送", async () => {
    vi.stubEnv("MPT_API_BASE_URL", "");
    const notify = vi.fn();
    const r = await generateDailyVideo(TEST_DATE, { notify });
    expect(r.created).toBe(false);
    expect(notify).not.toHaveBeenCalled();
  });

  it("成功链路：落盘 + 更新 video_path + 收尾推送", async () => {
    seedArticle();
    const notify = vi.fn().mockResolvedValue(undefined);
    const mpt = fakeMpt();
    const r = await generateDailyVideo(TEST_DATE, { ai: okAi, mpt, materials: okMaterials, notify });
    expect(r.created).toBe(true);
    const [row] = db.select().from(mpArticles).where(eq(mpArticles.date, TEST_DATE)).all();
    expect(row.video_path).toBe(`data/videos/${TEST_DATE}.mp4`);
    expect(notify).toHaveBeenCalledWith(TEST_DATE);
    expect(mpt.submit).toHaveBeenCalledWith("口播稿正文，我是问山。", "今日运势 乙巳日", ["/MoneyPrinterTurbo/storage/local_videos/a.mp4"]);
  });

  it("幂等：video_path 非空且非 force → 短路，不调 MPT", async () => {
    seedArticle({ video_path: `data/videos/${TEST_DATE}.mp4` });
    const mpt = fakeMpt();
    const r = await generateDailyVideo(TEST_DATE, { ai: okAi, mpt, materials: okMaterials, notify: vi.fn() });
    expect(r.created).toBe(false);
    expect(mpt.submit).not.toHaveBeenCalled();
  });

  it("MPT poll 失败 → 不外抛、video_path 空、仍推送（失败态消息）", async () => {
    seedArticle();
    const notify = vi.fn().mockResolvedValue(undefined);
    const mpt = fakeMpt({ poll: vi.fn().mockRejectedValue(new Error("MPT 任务失败")) });
    const r = await generateDailyVideo(TEST_DATE, { ai: okAi, mpt, materials: okMaterials, notify });
    expect(r.created).toBe(false);
    const [row] = db.select().from(mpArticles).where(eq(mpArticles.date, TEST_DATE)).all();
    expect(row.video_path).toBe("");
    expect(notify).toHaveBeenCalledWith(TEST_DATE);
  });

  it("素材列举失败 → 不外抛且不 submit", async () => {
    seedArticle();
    const mpt = fakeMpt();
    const r = await generateDailyVideo(TEST_DATE, {
      ai: okAi, mpt, materials: async () => { throw new Error("ENOENT"); }, notify: vi.fn(),
    });
    expect(r.created).toBe(false);
    expect(mpt.submit).not.toHaveBeenCalled();
  });

  it("in-flight：并发第二次调用直接返回 created=false 不重复 submit", async () => {
    seedArticle();
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const mpt = fakeMpt({ poll: vi.fn().mockImplementation(() => gate) });
    const p1 = generateDailyVideo(TEST_DATE, { ai: okAi, mpt, materials: okMaterials, notify: vi.fn() });
    await vi.waitFor(() => expect(isVideoInFlight()).toBe(true));
    const r2 = await generateDailyVideo(TEST_DATE, { ai: okAi, mpt, materials: okMaterials, notify: vi.fn() });
    expect(r2.created).toBe(false);
    expect(mpt.submit).toHaveBeenCalledTimes(1);
    release();
    await p1;
    expect(isVideoInFlight()).toBe(false);
  });
});
```

（注：TEST_DATE=1999-02-02 的日柱是乙巳——实现后若 submit 断言的干支不符，以 `getDayPillar` 实际输出修正断言，勿改实现。）

- [ ] **Step 2: 跑测试确认失败** — `pnpm vitest run lib/video/generate.test.ts`。
- [ ] **Step 3: 实现**

```ts
import "server-only";
import path from "node:path";
import fs from "node:fs/promises";
import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { mpArticles } from "@/lib/db/schema";
import { chat } from "@/lib/ai/client";
import { getDayPillar } from "@/lib/bazi/today";
import { computeAttributes } from "@/lib/fortune/attributes";
import { getLunarToday } from "@/lib/util/lunar-date";
import { ensureTodayArticle, type GenerateOpts as ArticleOpts } from "@/lib/mp/generate";
import type { AiFn } from "@/lib/mp/article-content";
import { notifyDailyAssets } from "@/lib/notify/daily-assets";
import { buildVideoScript, buildScriptPrompt, type VideoScriptInput } from "./script";
import { listMaterials } from "./materials";
import { createMptClient, type MptClient } from "./mpt-client";

/**
 * 日运视频编排（spec daily-video-p2 §4.4）
 *
 * 视频线是文章线的下游附属：任何环节失败不外抛（cron 落账层记 ok，细节看
 * [mp-video] 日志）、不污染文章字段；收尾钉钉推送成败都发（吞错）。
 * MPT_API_BASE_URL 未配置 = 功能整体关闭（本地 dev / 测试环境天然跳过）。
 * in-flight 标记防并发（cron 与 admin regenerate 同受控）。
 */

export interface VideoGenerateOpts {
  force?: boolean;
  ai?: AiFn;
  mpt?: MptClient;
  materials?: () => Promise<string[]>;
  notify?: (date: string) => Promise<void>;
  /** 测试注入文章补跑；生产缺省 ensureTodayArticle */
  ensureArticle?: (opts?: ArticleOpts & { date?: string }) => Promise<void>;
}

let inFlight = false;

/** regenerate route 409 判定用 */
export function isVideoInFlight(): boolean {
  return inFlight;
}

export async function generateDailyVideo(
  date: string,
  opts: VideoGenerateOpts = {},
): Promise<{ created: boolean }> {
  const baseUrl = process.env.MPT_API_BASE_URL ?? "";
  if (!baseUrl && !opts.mpt) {
    console.info(`[mp-video] MPT_API_BASE_URL 未配置，视频功能关闭 date=${date}`);
    return { created: false };
  }
  if (inFlight) {
    console.warn(`[mp-video] 已有生成任务进行中，跳过 date=${date}`);
    return { created: false };
  }
  inFlight = true;
  const t0 = Date.now();
  const notify = opts.notify ?? notifyDailyAssets;
  let created = false;

  try {
    const db = getDb();
    const [existing] = db.select({ video_path: mpArticles.video_path })
      .from(mpArticles).where(eq(mpArticles.date, date)).limit(1).all();
    if (existing?.video_path && !opts.force) return { created: false };

    // 文章兜底（08:00 失败时 08:30 再给一次机会）；仍缺失则放弃，推送会带失败态
    await (opts.ensureArticle ?? ensureTodayArticle)({ date });
    const [row] = db.select().from(mpArticles).where(eq(mpArticles.date, date)).limit(1).all();
    if (!row) {
      console.error(`[mp-video] 文章行缺失，放弃 date=${date}`);
      return { created: false };
    }

    const day = getDayPillar(new Date(`${date}T12:00:00+08:00`));
    const ganzhi = `${day.gan}${day.zhi}`;
    const input: VideoScriptInput = {
      date, ganzhi,
      lunarMonthDay: getLunarToday(new Date(`${date}T12:00:00+08:00`)).lunarMonthDay,
      aiText: row.ai_text,
      attributes: computeAttributes(day),
    };
    const ai: AiFn = opts.ai ?? (() =>
      chat({ messages: [{ role: "user", content: buildScriptPrompt(input) }], stream: false }));
    const { script, degraded } = await buildVideoScript(input, ai);
    if (degraded) console.warn(`[mp-video] 口播稿降级 fallback date=${date}`);

    const materials = await (opts.materials ?? listMaterials)();
    const mpt = opts.mpt ?? createMptClient(baseUrl);

    const taskId = await mpt.submit(script, `今日运势 ${ganzhi}日`, materials);
    console.info(`[mp-video] submitted date=${date} taskId=${taskId}`);
    await mpt.poll(taskId);

    const rel = `data/videos/${date}.mp4`;
    const abs = path.join(process.cwd(), rel);
    await fs.mkdir(path.dirname(abs), { recursive: true });
    await mpt.download(taskId, abs);

    db.update(mpArticles).set({ video_path: rel }).where(eq(mpArticles.date, date)).run();
    created = true;
    console.info(`[mp-video] done date=${date} taskId=${taskId} ms=${Date.now() - t0}`);
    return { created: true };
  } catch (e) {
    console.error(`[mp-video] 生成失败 date=${date} ms=${Date.now() - t0}`, e);
    return { created: false };
  } finally {
    inFlight = false;
    // 成败都推（spec §4.5b）；notify 自身吞错。幂等短路（video_path 已存在且非 force）
    // 也走这里——重复推一条无害，且启动场景不会走到（cron 一天一次）。
    // 例外：功能关闭/in-flight 在上面提前 return，不经过 finally 的推送？——
    // 提前 return 也会进 finally，需用 created/notified 区分：见下。
  }
}
```

**实现注意**：上面 finally 里推送的时机要精确——**功能关闭与 in-flight 跳过时不推送**。正确写法是把推送放在 try/catch 之后、仅当真正执行了生成流程时调用。最终实现用一个局部布尔：

```ts
  // 放在函数体内、inFlight = true 之后：
  let attempted = false;
  try {
    // ... 幂等短路 return 前不置 attempted；进入 ensureArticle 之后置 attempted = true
  } finally {
    inFlight = false;
  }
  if (attempted) {
    await notify(date).catch((e) => console.error(`[mp-video] 推送异常 date=${date}`, e));
  }
```

即：`attempted = true` 紧跟幂等检查之后设置；幂等短路（已有视频）与功能关闭、in-flight 都不推送；真正尝试过生成（无论成败）都推送。`created` 变量按此调整（测试已覆盖这些分支，以测试为准）。

- [ ] **Step 4: 跑测试确认通过** — `pnpm vitest run lib/video/generate.test.ts`。
- [ ] **Step 5: Commit** — `git add lib/video/generate.* && git commit -m "feat(video): generateDailyVideo 编排（幂等 + in-flight + 收尾推送 + 全环节降级）"`

### Task 9: 公开素材路由 `app/api/mp-assets/[date]/route.ts`

**Files:**
- Create: `app/api/mp-assets/[date]/route.ts`
- Test: `app/api/mp-assets/[date]/route.test.ts`

- [x] **Step 1: 写失败测试**

```ts
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("node:fs/promises", () => ({
  default: { readFile: vi.fn(), stat: vi.fn(), open: vi.fn() },
}));

import fs from "node:fs/promises";
import { GET } from "./route";
import { assetToken } from "@/lib/mp/asset-token";

const DATE = "2026-07-08";
beforeEach(() => vi.stubEnv("SESSION_SECRET", "test-secret"));
afterEach(() => { vi.unstubAllEnvs(); vi.clearAllMocks(); });

function call(query: string, headers: Record<string, string> = {}): Promise<Response> {
  const req = new Request(`http://x/api/mp-assets/${DATE}?${query}`, { headers });
  return GET(req, { params: Promise.resolve({ date: DATE }) });
}

describe("GET /api/mp-assets/[date]", () => {
  it("token 缺失/错误/日期不符 → 404（掩护，不区分原因）", async () => {
    expect((await call("v=card")).status).toBe(404);
    expect((await call(`v=card&token=${"0".repeat(32)}`)).status).toBe(404);
    expect((await call(`v=card&token=${assetToken("2026-07-09")}`)).status).toBe(404);
  });

  it("v 非法 → 404", async () => {
    expect((await call(`v=evil&token=${assetToken(DATE)}`)).status).toBe(404);
  });

  it("card/xhs：读 data/mp png，content-type image/png", async () => {
    vi.mocked(fs.readFile).mockResolvedValue(Buffer.from("PNG"));
    const r = await call(`v=card&token=${assetToken(DATE)}`);
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toBe("image/png");
    expect(vi.mocked(fs.readFile).mock.calls[0][0]).toContain(`data/mp/${DATE}.png`);
    await call(`v=xhs&token=${assetToken(DATE)}`);
    expect(vi.mocked(fs.readFile).mock.calls[1][0]).toContain(`data/mp/${DATE}-xhs.png`);
  });

  it("video 无 Range → 200 全量 video/mp4 + accept-ranges", async () => {
    vi.mocked(fs.readFile).mockResolvedValue(Buffer.from("0123456789"));
    const r = await call(`v=video&token=${assetToken(DATE)}`);
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toBe("video/mp4");
    expect(r.headers.get("accept-ranges")).toBe("bytes");
    expect(await r.text()).toBe("0123456789");
  });

  it("video 带 Range → 206 + content-range 片段", async () => {
    vi.mocked(fs.readFile).mockResolvedValue(Buffer.from("0123456789"));
    const r = await call(`v=video&token=${assetToken(DATE)}`, { range: "bytes=2-5" });
    expect(r.status).toBe(206);
    expect(r.headers.get("content-range")).toBe("bytes 2-5/10");
    expect(await r.text()).toBe("2345");
    // 开区间 bytes=8-
    const r2 = await call(`v=video&token=${assetToken(DATE)}`, { range: "bytes=8-" });
    expect(await r2.text()).toBe("89");
  });

  it("Range 越界 → 416", async () => {
    vi.mocked(fs.readFile).mockResolvedValue(Buffer.from("0123456789"));
    const r = await call(`v=video&token=${assetToken(DATE)}`, { range: "bytes=99-" });
    expect(r.status).toBe(416);
  });

  it("文件缺失 → 404", async () => {
    vi.mocked(fs.readFile).mockRejectedValue(Object.assign(new Error("ENOENT"), { code: "ENOENT" }));
    expect((await call(`v=video&token=${assetToken(DATE)}`)).status).toBe(404);
  });
});
```

- [x] **Step 2: 跑测试确认失败** — `pnpm vitest run "app/api/mp-assets/[date]/route.test.ts"`。
- [x] **Step 3: 实现**

```ts
import path from "node:path";
import fs from "node:fs/promises";
import { NextResponse } from "next/server";
import { verifyAssetToken } from "@/lib/mp/asset-token";

export const runtime = "nodejs";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const FILE_BY_VARIANT: Record<string, (date: string) => { rel: string; type: string }> = {
  card: (d) => ({ rel: `data/mp/${d}.png`, type: "image/png" }),
  xhs: (d) => ({ rel: `data/mp/${d}-xhs.png`, type: "image/png" }),
  video: (d) => ({ rel: `data/videos/${d}.mp4`, type: "video/mp4" }),
};

/**
 * 公开素材路由（spec daily-video-p2 §4.5c）：HMAC token 鉴权，供钉钉消息直链
 * 与 admin 页 <video> 共用。校验失败一律 404 掩护存在性；video 支持单段 Range
 * （<video> 拖进度条必需）。
 */
export async function GET(
  req: Request,
  ctx: { params: Promise<{ date: string }> },
): Promise<Response> {
  const { date } = await ctx.params;
  const url = new URL(req.url);
  const token = url.searchParams.get("token") ?? "";
  const variant = url.searchParams.get("v") ?? "";

  if (!DATE_RE.test(date) || !verifyAssetToken(date, token)) return new NextResponse(null, { status: 404 });
  const spec = FILE_BY_VARIANT[variant];
  if (!spec) return new NextResponse(null, { status: 404 });

  const { rel, type } = spec(date);
  let buf: Buffer;
  try {
    buf = await fs.readFile(path.join(process.cwd(), rel));
  } catch {
    return new NextResponse(null, { status: 404 });
  }

  const common = {
    "content-type": type,
    "cache-control": "private, max-age=3600",
    "accept-ranges": "bytes",
  };

  const range = req.headers.get("range");
  if (variant === "video" && range) {
    const m = /^bytes=(\d+)-(\d*)$/.exec(range);
    if (!m) return new NextResponse(null, { status: 416 });
    const start = Number(m[1]);
    const end = m[2] ? Math.min(Number(m[2]), buf.length - 1) : buf.length - 1;
    if (start >= buf.length || start > end) {
      return new NextResponse(null, { status: 416, headers: { "content-range": `bytes */${buf.length}` } });
    }
    return new NextResponse(new Uint8Array(buf.subarray(start, end + 1)), {
      status: 206,
      headers: { ...common, "content-range": `bytes ${start}-${end}/${buf.length}` },
    });
  }

  return new NextResponse(new Uint8Array(buf), { headers: common });
}
```

- [x] **Step 4: 跑测试确认通过** — `pnpm vitest run "app/api/mp-assets/[date]/route.test.ts"`。
- [x] **Step 5: Commit** — `git add "app/api/mp-assets/" && git commit -m "feat(video): 公开素材路由（token 鉴权 + video Range）"`

### Task 10: regenerate route + VideoRegenerateButton

**Files:**
- Create: `app/api/admin/mp-daily/video/regenerate/route.ts`
- Create: `app/admin/mp-daily/_components/VideoRegenerateButton.tsx`
- Test: `app/api/admin/mp-daily/video/regenerate/route.test.ts`
- Test: `app/admin/mp-daily/_components/VideoRegenerateButton.test.tsx`

- [ ] **Step 1: 写 route 失败测试**（mock 模式照抄 `app/api/admin/mp-daily/regenerate/route.test.ts`）

```ts
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/auth/session", () => ({
  requireUserId: vi.fn(),
  UnauthenticatedError: class extends Error {},
}));
vi.mock("@/lib/auth/admin", () => ({ isAdminUser: vi.fn() }));
vi.mock("@/lib/video/generate", () => ({
  generateDailyVideo: vi.fn(),
  isVideoInFlight: vi.fn(),
}));

import { POST } from "./route";
import { requireUserId, UnauthenticatedError } from "@/lib/auth/session";
import { isAdminUser } from "@/lib/auth/admin";
import { generateDailyVideo, isVideoInFlight } from "@/lib/video/generate";

afterEach(() => vi.clearAllMocks());

function req(body: unknown = {}): Request {
  return new Request("http://x/api/admin/mp-daily/video/regenerate", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

function asAdmin() {
  vi.mocked(requireUserId).mockResolvedValue("u1");
  vi.mocked(isAdminUser).mockReturnValue(true);
  vi.mocked(isVideoInFlight).mockReturnValue(false);
}

describe("POST /api/admin/mp-daily/video/regenerate", () => {
  it("未登录 → 401", async () => {
    vi.mocked(requireUserId).mockRejectedValue(new UnauthenticatedError());
    expect((await POST(req())).status).toBe(401);
  });
  it("非白名单 → 404（掩护）", async () => {
    vi.mocked(requireUserId).mockResolvedValue("u1");
    vi.mocked(isAdminUser).mockReturnValue(false);
    expect((await POST(req())).status).toBe(404);
  });
  it("in-flight → 409", async () => {
    asAdmin();
    vi.mocked(isVideoInFlight).mockReturnValue(true);
    expect((await POST(req())).status).toBe(409);
    expect(generateDailyVideo).not.toHaveBeenCalled();
  });
  it("白名单 → 202 异步触发 force，不 await 完成", async () => {
    asAdmin();
    let resolve!: (v: { created: boolean }) => void;
    vi.mocked(generateDailyVideo).mockReturnValue(new Promise((r) => { resolve = r; }));
    const r = await POST(req({ date: "2026-07-08" }));
    expect(r.status).toBe(202);
    expect(await r.json()).toMatchObject({ accepted: true });
    expect(generateDailyVideo).toHaveBeenCalledWith("2026-07-08", { force: true });
    resolve({ created: true });
  });
  it("非法 date → 400", async () => {
    asAdmin();
    expect((await POST(req({ date: "07/08" }))).status).toBe(400);
  });
});
```

- [ ] **Step 2: 跑测试确认失败** — `pnpm vitest run app/api/admin/mp-daily/video/regenerate/route.test.ts`。
- [ ] **Step 3: 实现 route**

```ts
import { NextResponse } from "next/server";
import { requireUserId, UnauthenticatedError } from "@/lib/auth/session";
import { isAdminUser } from "@/lib/auth/admin";
import { generateDailyVideo, isVideoInFlight } from "@/lib/video/generate";
import { getDayPillar } from "@/lib/bazi/today";

export const runtime = "nodejs";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * admin 手动重新生成日运视频（spec daily-video-p2 §4.6）。
 * 202 异步触发——合成 10-20 分钟，同步挂请求会被中转机反代超时砍断；
 * 结果以 mp_articles.video_path 是否落库为准，前端刷新页面查看。
 */
export async function POST(req: Request): Promise<Response> {
  let userId: string;
  try {
    userId = await requireUserId();
  } catch (e) {
    if (e instanceof UnauthenticatedError) return new NextResponse("unauthorized", { status: 401 });
    throw e;
  }
  if (!isAdminUser(userId)) return new NextResponse(null, { status: 404 });

  let date = getDayPillar().date;
  try {
    const body = (await req.json()) as { date?: unknown };
    if (body.date !== undefined) {
      if (typeof body.date !== "string" || !DATE_RE.test(body.date)) {
        return NextResponse.json({ error: "invalid date" }, { status: 400 });
      }
      date = body.date;
    }
  } catch {
    // body 为空/非 JSON → 用今日
  }

  if (isVideoInFlight()) {
    return NextResponse.json({ error: "已有生成任务进行中" }, { status: 409 });
  }

  // fire-and-forget：generateDailyVideo 自身永不 throw，.catch 兜底防御
  generateDailyVideo(date, { force: true }).catch((e) =>
    console.error(`[mp-video] regenerate 异步任务异常 date=${date}`, e));
  console.info(`[mp-video] regenerate accepted date=${date}`);
  return NextResponse.json({ accepted: true, date }, { status: 202 });
}
```

- [ ] **Step 4: 写按钮测试**（模式照抄 `RegenerateButton.test.tsx`，如无既有模式则用下面）

```tsx
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

import { VideoRegenerateButton } from "./VideoRegenerateButton";

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe("VideoRegenerateButton", () => {
  it("202 → 显示已开始生成提示", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ accepted: true }), { status: 202 })));
    render(<VideoRegenerateButton date="2026-07-08" />);
    fireEvent.click(screen.getByRole("button"));
    await waitFor(() => expect(screen.getByText(/约 15 分钟/)).toBeTruthy());
    expect(vi.mocked(fetch).mock.calls[0][0]).toBe("/api/admin/mp-daily/video/regenerate");
  });
  it("409 → 提示已有任务进行中", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("{}", { status: 409 })));
    render(<VideoRegenerateButton />);
    fireEvent.click(screen.getByRole("button"));
    await waitFor(() => expect(screen.getByText(/进行中/)).toBeTruthy());
  });
});
```

- [ ] **Step 5: 实现按钮**

```tsx
"use client";

import { useState } from "react";

interface VideoRegenerateButtonProps {
  /** 缺省 = 服务端今日 */
  date?: string;
}

/** 202 异步模式：触发后提示刷新查看，不轮询（spec daily-video-p2 §4.6） */
export function VideoRegenerateButton({ date }: VideoRegenerateButtonProps) {
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);

  async function regen() {
    if (busy) return;
    setBusy(true);
    setMsg("");
    try {
      const r = await fetch("/api/admin/mp-daily/video/regenerate", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(date ? { date } : {}),
      });
      if (r.status === 202) setMsg("已开始生成，约 15 分钟后刷新本页查看");
      else if (r.status === 409) setMsg("已有生成任务进行中，稍后刷新查看");
      else setMsg(`触发失败：HTTP ${r.status}`);
    } catch {
      setMsg("触发失败：网络错误");
    } finally {
      setBusy(false);
    }
  }

  return (
    <span>
      <button onClick={regen} disabled={busy} style={{ padding: "4px 12px" }}>
        {busy ? "提交中…" : "重新生成视频"}
      </button>
      {msg ? <span style={{ marginLeft: 8, fontSize: 13, color: "#8a7a9a" }}>{msg}</span> : null}
    </span>
  );
}
```

- [ ] **Step 6: 跑两组测试确认通过** — `pnpm vitest run app/api/admin/mp-daily/video app/admin/mp-daily/_components/VideoRegenerateButton.test.tsx`。
- [ ] **Step 7: Commit** — `git add app/api/admin/mp-daily/video app/admin/mp-daily/_components/VideoRegenerateButton.* && git commit -m "feat(video): admin 重新生成视频（202 异步 + 409 防重）"`

### Task 11: admin 页视频区块

**Files:**
- Modify: `app/admin/mp-daily/page.tsx`（小红书素材 section 之后、「最近 7 天」之前）
- Modify: `app/admin/mp-daily/page.test.tsx`（补两态用例）

- [ ] **Step 1: 补失败测试** — 在现有 page.test.tsx 里加（沿用该文件既有的渲染/数据 mock 方式；若它用 seed DB 方式则同样 seed `video_path`）：

```tsx
it("video_path 非空 → 渲染 <video> 预览 + 下载链接（带 token）", async () => {
  // 沿用文件内既有 arrange 手法，令 today 行 video_path = "data/videos/2026-07-08.mp4"
  // 断言：
  // - container.querySelector("video")?.getAttribute("src") 匹配 /api/mp-assets/2026-07-08?v=video&token=[0-9a-f]{32}
  // - 存在文案 "下载视频"
});

it("video_path 空 → 显示未生成 + 重新生成按钮", async () => {
  // 断言存在文案 "今日视频未生成" 与按钮 "重新生成视频"
});
```

（page.test.tsx 的既有 mock 结构决定具体写法——实施时先读该文件，把上面两个断言塞进同一套 arrange。SESSION_SECRET 需 `vi.stubEnv`。）

- [ ] **Step 2: 跑测试确认失败** — `pnpm vitest run app/admin/mp-daily/page.test.tsx`。
- [ ] **Step 3: 实现区块** — `page.tsx` 顶部加 import：

```tsx
import { assetToken } from "@/lib/mp/asset-token";
import { VideoRegenerateButton } from "./_components/VideoRegenerateButton";
```

在小红书 section（`{today?.xhs_text ? ... : null}`）之后插入：

```tsx
      {today ? (
        <section style={{ marginTop: 24 }}>
          <h2 style={{ fontSize: 15 }}>日运视频</h2>
          {today.video_path ? (
            <>
              <ol style={{ fontSize: 13, color: "#8a7a9a", paddingLeft: 18 }}>
                <li>下载视频 → 视频号 / 抖音 / 小红书创作者后台上传（自动发布 P3 接入）</li>
                <li>钉钉群每天 8 点半后也会收到本条素材直链</li>
              </ol>
              {/* eslint-disable-next-line jsx-a11y/media-has-caption -- 字幕已烧录进画面 */}
              <video
                controls
                preload="metadata"
                src={`/api/mp-assets/${today.date}?v=video&token=${assetToken(today.date)}`}
                style={{ maxWidth: 320 }}
              />
              <p>
                <a
                  href={`/api/mp-assets/${today.date}?v=video&token=${assetToken(today.date)}`}
                  download={`${today.date}.mp4`}
                >
                  下载视频
                </a>
                <VideoRegenerateButton date={today.date} />
              </p>
            </>
          ) : (
            <p style={{ color: "#8a7a9a", fontSize: 13 }}>
              今日视频未生成。<VideoRegenerateButton date={today.date} />
            </p>
          )}
        </section>
      ) : null}
```

- [ ] **Step 4: 跑测试确认通过** — `pnpm vitest run app/admin/mp-daily/page.test.tsx`。
- [ ] **Step 5: Commit** — `git add app/admin/mp-daily/ && git commit -m "feat(video): admin 页日运视频区块（预览/下载/重试）"`

### Task 12: cron 注册（文章挪 08:00 + 视频 08:30）+ env 模板

**Files:**
- Modify: `instrumentation.ts`
- Modify: `.env.prod.example`
- Check: `lib/cron/index.test.ts` 等如有 `30 0 * * *` 断言需同步

- [ ] **Step 1: 查既有断言** — `grep -rn "30 0 \* \* \*" --include="*.ts" .`（排除 node_modules）；有测试断言的先改成期望 `0 8 * * *` 并跑出 FAIL。
- [ ] **Step 2: 改 instrumentation.ts** — 文章 expr 默认值改 + 注册视频任务：

```ts
  // mp-daily：公众号日运文章跑批（spec 2026-07-06-mp-daily-article；08:00 上班前就绪，spec daily-video-p2 §4.5）
  const { registerJob, listRegistered, startCron } = await import("@/lib/cron");
  const { generateDailyArticle, ensureTodayArticle } = await import("@/lib/mp/generate");
  const { generateDailyVideo } = await import("@/lib/video/generate");
  const { getDayPillar } = await import("@/lib/bazi/today");
  // dev 热重载下 register() 可能多次执行，registerJob 重名会 throw → 注册前查重（最小改法）
  if (!listRegistered().some((j) => j.name === "mp-daily-article")) {
    registerJob({
      name: "mp-daily-article",
      expr: process.env.CRON_DAILY_FORTUNE ?? "0 8 * * *",
      task: async () => { await generateDailyArticle(getDayPillar().date); },
    });
  }
  // mp-daily-video：文章后半小时合成视频 + 钉钉推送（spec daily-video-p2）。
  // 刻意无启动补跑：白天重启补跑一条要占 CPU 20 分钟挤压 C 端，漏了用 admin 手动重试。
  if (!listRegistered().some((j) => j.name === "mp-daily-video")) {
    registerJob({
      name: "mp-daily-video",
      expr: process.env.CRON_DAILY_VIDEO ?? "30 8 * * *",
      task: async () => { await generateDailyVideo(getDayPillar().date); },
    });
  }
  startCron();
```

- [ ] **Step 3: 改 .env.prod.example** — 追加一段：

```bash
# ---------- 日运视频（spec daily-video-p2） ----------
# MPT API（docker 网络内地址）；不配置 = 视频功能整体关闭
MPT_API_BASE_URL=http://moneyprinterturbo-api:8080
# 素材目录（容器内只读挂载点，默认 /app/mpt-materials）
# MPT_MATERIALS_DIR=/app/mpt-materials
# 合成总超时 ms（默认 40 分钟）
# MPT_TIMEOUT_MS=2400000
# cron 覆盖（默认 文章 0 8 * * * / 视频 30 8 * * *，Asia/Shanghai）
# CRON_DAILY_FORTUNE=0 8 * * *
# CRON_DAILY_VIDEO=30 8 * * *

# ---------- 钉钉素材推送 ----------
# 群机器人（自定义机器人，安全设置=加签）；不配置 = 不推送
DINGTALK_WEBHOOK=
DINGTALK_SECRET=
```

- [ ] **Step 4: 全量回归** — `pnpm typecheck && pnpm test`，期望 0 error / 全部 PASS（1442+）。
- [ ] **Step 5: Commit** — `git add instrumentation.ts .env.prod.example lib/cron && git commit -m "feat(video): cron 文章挪 08:00 + 视频 08:30 注册；env 模板补 MPT/钉钉"`

### Task 13: 部署（服务器操作 checklist，人工/主 session 执行）

**前置（用户提供）**：钉钉群机器人 webhook + SEC 密钥。

- [ ] **Step 1: MPT 加入 occult docker 网络** — 服务器 `docker network ls` 确认 occult 网络实际名（预期 `occult_default`）；编辑 `~/MoneyPrinterTurbo/docker-compose.prod.yml`，api 服务加 `networks: [default, occult]`，底部加：

```yaml
networks:
  occult:
    external: true
    name: occult_default
```

`docker compose -f docker-compose.prod.yml up -d` 重建后验证：`docker ps` 双容器 healthy、`ss -tlnp | grep -E '8080|8501'` 仍只绑 127.0.0.1。

- [ ] **Step 2: 主应用 compose 加素材卷** — `~/occult/docker-compose.yml` qingyun 服务 volumes 追加 `- /home/ubuntu/MoneyPrinterTurbo/storage/local_videos:/app/mpt-materials:ro`。
- [ ] **Step 3: .env.prod 增量** — 追加 `MPT_API_BASE_URL=http://moneyprinterturbo-api:8080`、`DINGTALK_WEBHOOK=…`、`DINGTALK_SECRET=…`；若已有 `CRON_DAILY_FORTUNE` 改为 `0 8 * * *`。
- [ ] **Step 4: rsync + 重建** — 按 CLAUDE.md §2 rsync 命令推代码；`docker compose build --no-cache && docker compose up -d`；`docker compose exec qingyun env | grep -cE '^(WECHAT_|AI_GATEWAY_|SESSION_)'` ≥9（防御坑 #8）+ `grep MPT_API_BASE_URL`、`grep DINGTALK` 非空。
- [ ] **Step 5: 链路验证** —
  1. `docker compose exec qingyun wget -qO- http://moneyprinterturbo-api:8080/docs | head -c 100`（网络通）
  2. `docker compose exec qingyun ls /app/mpt-materials | head -3`（卷通）
  3. `curl -sS https://demo.aifuturex.com/api/healthz`（主应用正常）
  4. admin 页点「重新生成视频」→ 202 → ~15 分钟后刷新出现 `<video>`；钉钉群收到素材消息，卡片图显示、视频链接可下载
  5. 次日 08:00/08:30 后查 `sqlite3 ~/occult/data/qingyun.db "select name,status from cron_runs order by started_at desc limit 4"` 有 `mp-daily-article`/`mp-daily-video` ok 行
- [ ] **Step 6: 收尾** — CLAUDE.md §2 表补 `MPT_API_BASE_URL`/钉钉 env 与 cron 时间变更；memory 更新。

---

## Self-Review 记录

- Spec 覆盖：§3 迁移→T1；§4.1→T6；§4.2→T5；§4.3→T7；§4.4→T8；§4.5 cron→T12；§4.5b 钉钉→T3/T4；§4.5c token+路由→T2/T9;§4.6 admin→T10/T11；§7 部署→T13。无缺口。
- 类型一致性：`AiFn`/`MptClient`/`VideoScriptInput`/`assetToken` 各任务间签名一致；T8 的 `ensureArticle` 注入参数对齐 `ensureTodayArticle(opts & { date? })` 实际签名。
- 已知风险点已写明：T8 推送时机（attempted 标记）、T3 快照首跑回填、T11 依赖既有 page.test.tsx mock 结构（实施时先读）。
