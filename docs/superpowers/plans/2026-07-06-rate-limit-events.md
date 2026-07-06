# AI 限流恒 0 修复（独立配额事件表）实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** AI 配额从"数聊天记录里的 user 消息"改为"数独立事件表"，让 bazi/meihua 限流真正生效、intent/classify 上配额、删会话不再重置配额。

**Architecture:** 新表 `rate_limit_events`（1 次通过限流的 AI 请求 = 1 行）；`checkRateLimit` 换计数源但保留 `isWithinLimit` 纯逻辑与 fail-open 语义；`enforceRateLimit` 通过后自动记账（5 个子路由零改动获益）；chat 路由与 classify 路由单独接线。

**Tech Stack:** drizzle ORM（启动时自动 migrate，`lib/db/client.ts`）、vitest。

**背景（TODOS.md P1）：** `check-rate-limit.ts` 数 `messages.role="user"` 行，但 bazi/meihua 路由只写 assistant 行 → used 恒 0 → 8 次/小时配额从未生效；`/api/intent/classify` 完全无配额；用户删会话可清空计数。

**记账语义（拍板）：** 每个路由记自己的 intent——chat 路由每条消息记 1 笔（按分类 intent），子动作路由（bazi/meihua/qianwen/explain/dream）实际调用时各记 1 笔。「chat 里说想看八字 → 点卡片进 bazi API」的链路会计 2 笔（chat 桶的 bazi intent + bazi 桶各一），方向从紧，可接受；限额太紧调 `INTENT_LIMITS` 即可。

**部署瞬间副作用：** 事件表为空 → 所有人当前小时计数归零（窗口 1h，可忽略）。

---

## File Structure

| 文件 | 动作 | 职责 |
|---|---|---|
| `lib/db/schema.ts` | 修改 | 加 `rateLimitEvents` 表 |
| `db/migrations-sqlite/0003_*.sql` | 生成 | drizzle-kit generate 产物 |
| `lib/ai/rate-limit-events.ts` | 新建 | `recordRateLimitEvent(userId, intent)` |
| `lib/ai/rate-limit-events.test.ts` | 新建 | 插入 + 时间戳测试 |
| `lib/ai/rate-limit.ts` | 修改 | `RateLimitIntent` 加 `"classify"`，限 60/h |
| `lib/ai/check-rate-limit.ts` | 修改 | 计数源 messages → rate_limit_events |
| `lib/ai/check-rate-limit.test.ts` | 修改 | 计数测试改 seed 事件行 |
| `lib/chat/route-helpers.ts` | 修改 | `enforceRateLimit` 通过后记账 |
| `app/api/chat/route.ts` | 修改 | 限流通过后记账 |
| `app/api/intent/classify/route.ts` | 修改 | auth + keyword 免费 → 配额门 → LLM |
| `app/api/intent/classify/route.test.ts` | 新建 | 4 条路径测试 |

---

### Task 1: `rate_limit_events` 表 + 迁移 + `recordRateLimitEvent`

**Files:**
- Modify: `lib/db/schema.ts`（文件尾追加新表段）
- Generate: `db/migrations-sqlite/0003_add_rate_limit_events.sql`
- Create: `lib/ai/rate-limit-events.ts`
- Test: `lib/ai/rate-limit-events.test.ts`

- [ ] **Step 1: schema 加表**（沿用文件内 `tsNow` helper 与 index 数组惯例）

```ts
// ---------- 15. rate_limit_events（AI 配额事件；TODOS P1 限流恒0 修复）----------
// 1 次通过限流检查的 AI 请求 = 1 行。计数与聊天内容解耦：
// bazi/meihua 不写 user 消息也能计数；删会话不再重置配额。
export const rateLimitEvents = sqliteTable(
  "rate_limit_events",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    user_id: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    intent: text("intent").notNull(),
    created_at: tsNow("created_at"),
  },
  (t) => [index("idx_rle_user_intent_time").on(t.user_id, t.intent, t.created_at)],
);
```

`intent` 不用 enum 约束（与 `INTENT_LIMITS` 的 key 同步成本 > 收益，非法值只会落进 default 桶）。

- [ ] **Step 2: 生成迁移**

Run: `pnpm exec drizzle-kit generate --name add_rate_limit_events`
Expected: `db/migrations-sqlite/0003_add_rate_limit_events.sql` 出现，内容含 `CREATE TABLE rate_limit_events` + index。检查 SQL 无多余表改动。

- [ ] **Step 3: 写 recordRateLimitEvent 的失败测试**

先看 `lib/ai/check-rate-limit.test.ts` 与 `lib/db/` 下 DB 测试的现有惯例（`:memory:` 或共享 dev.db、beforeEach truncate、FK 先插 users）。测试骨架：

```ts
// lib/ai/rate-limit-events.test.ts
import { describe, it, expect, beforeEach, vi } from "vitest";

vi.mock("server-only", () => ({}));

const { getDb } = await import("@/lib/db/client");
const { users, rateLimitEvents } = await import("@/lib/db/schema");
const { recordRateLimitEvent } = await import("./rate-limit-events");

describe("recordRateLimitEvent", () => {
  beforeEach(async () => {
    const db = getDb();
    await db.delete(rateLimitEvents);
    // FK：先保证 user 存在（沿用仓库 DB 测试的 user seed 惯例）
    await db
      .insert(users)
      .values({ id: "u-rle-1" })
      .onConflictDoNothing();
  });

  it("插入一行：user_id + intent + ISO created_at", async () => {
    await recordRateLimitEvent("u-rle-1", "bazi");
    const db = getDb();
    const rows = await db.select().from(rateLimitEvents);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.user_id).toBe("u-rle-1");
    expect(rows[0]!.intent).toBe("bazi");
    expect(new Date(rows[0]!.created_at).getTime()).not.toBeNaN();
  });
});
```

（users 表若有 NOT NULL 必填列，按 schema 补最小值——先读 schema 确认。）

- [ ] **Step 4: 跑测试确认失败**

Run: `pnpm vitest run lib/ai/rate-limit-events.test.ts`
Expected: FAIL — Cannot find module './rate-limit-events'

- [ ] **Step 5: 实现**

```ts
// lib/ai/rate-limit-events.ts
import { getDb } from "@/lib/db/client";
import { rateLimitEvents } from "@/lib/db/schema";
import type { RateLimitIntent } from "./rate-limit";

/**
 * 记一笔 AI 配额消耗（TODOS P1 限流恒0 修复）
 *
 * 调用时机：限流检查通过后、发起 LLM 前 — 流式长挂请求也先占额。
 * 失败吞掉（fail-open 与 checkRateLimit 对齐）：记账挂了不该拦业务，
 * 但要留日志供监控。
 */
export async function recordRateLimitEvent(
  userId: string,
  intent: RateLimitIntent,
): Promise<void> {
  try {
    await getDb().insert(rateLimitEvents).values({ user_id: userId, intent });
  } catch (err) {
    console.error("[rate-limit] recordRateLimitEvent 写入失败", err);
  }
}
```

- [ ] **Step 6: 跑测试通过 + typecheck**

Run: `pnpm vitest run lib/ai/rate-limit-events.test.ts && pnpm typecheck`
Expected: PASS / 0 error

- [ ] **Step 7: Commit**

```bash
git add lib/db/schema.ts db/migrations-sqlite lib/ai/rate-limit-events.ts lib/ai/rate-limit-events.test.ts
git commit -m "feat(rate-limit): rate_limit_events 配额事件表 + recordRateLimitEvent — 计数与聊天内容解耦"
```

---

### Task 2: `checkRateLimit` 换计数源 + `classify` intent

**Files:**
- Modify: `lib/ai/rate-limit.ts`（union + 限额表）
- Modify: `lib/ai/check-rate-limit.ts`（计数查询）
- Modify: `lib/ai/check-rate-limit.test.ts` / `lib/ai/rate-limit.test.ts`（按需）

- [ ] **Step 1: rate-limit.ts 加 classify**

`RateLimitIntent` union 加 `| "classify"`；`INTENT_LIMITS` 加 `classify: 60,`，注释：

```ts
  // classify：输入框 debounce 预判，单次便宜但高频 → 60（超额软降级不 429）
```

- [ ] **Step 2: check-rate-limit.ts 换表**

```ts
import { and, count, eq, gte } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { rateLimitEvents } from "@/lib/db/schema";
import {
  isWithinLimit,
  type CountUserMessagesDeps,
  type RateLimitIntent,
  type RateLimitResult,
} from "./rate-limit";

/**
 * 通用入口：数 rate_limit_events 表（TODOS P1 修复后的计数源）
 *
 * 历史：曾数 messages.role="user" 行 — bazi/meihua 只写 assistant 行导致
 * used 恒 0 配额失效，且删会话即重置配额。现在 1 次通过限流的 AI 请求 = 1 行
 * 事件（recordRateLimitEvent），与聊天内容解耦。
 *
 * intent 给定且非 default → 按 intent 桶计；否则数该用户全部事件（老全站口径）。
 */
export async function checkRateLimit(
  userId: string,
  intent?: RateLimitIntent,
): Promise<RateLimitResult> {
  const db = getDb();
  const deps: CountUserMessagesDeps = {
    countUserMessages: async (uid, sinceIso, scopedIntent) => {
      const filters = [
        eq(rateLimitEvents.user_id, uid),
        gte(rateLimitEvents.created_at, sinceIso),
      ];
      if (scopedIntent && scopedIntent !== "default") {
        filters.push(eq(rateLimitEvents.intent, scopedIntent));
      }
      const r = await db
        .select({ n: count() })
        .from(rateLimitEvents)
        .where(and(...filters));
      return r[0]?.n ?? 0;
    },
  };
  return isWithinLimit(userId, deps, { intent });
}
```

- [ ] **Step 3: 更新测试**

先读 `lib/ai/check-rate-limit.test.ts`：其中数 messages 行的集成用例改为 seed `rate_limit_events` 行（同样时间窗/intent 过滤断言），断言值不变；`rate-limit.test.ts` 是纯函数测试，只需加一条 `limitForIntent("classify") === 60`。

- [ ] **Step 4: 跑测试 + typecheck**

Run: `pnpm vitest run lib/ai/check-rate-limit.test.ts lib/ai/rate-limit.test.ts && pnpm typecheck`
Expected: 全 PASS / 0 error

- [ ] **Step 5: Commit**

```bash
git add lib/ai/rate-limit.ts lib/ai/check-rate-limit.ts lib/ai/check-rate-limit.test.ts lib/ai/rate-limit.test.ts
git commit -m "fix(rate-limit): 计数源切 rate_limit_events — bazi/meihua 恒0 与删会话重置配额一并修复；新增 classify 桶 60/h"
```

---

### Task 3: 记账接线（enforceRateLimit + chat 路由）

**Files:**
- Modify: `lib/chat/route-helpers.ts`（enforceRateLimit）
- Modify: `app/api/chat/route.ts`（限流通过后）
- Test: 相应测试文件按现有 mock 惯例补断言

- [ ] **Step 1: enforceRateLimit 通过后记账**

`lib/chat/route-helpers.ts` import 加 `import { recordRateLimitEvent } from "@/lib/ai/rate-limit-events";`，函数改为：

```ts
export async function enforceRateLimit(
  userId: string,
  intent: RateLimitIntent,
  label: string,
): Promise<Response | null> {
  const limit = await checkRateLimit(userId, intent);
  if (limit.allowed) {
    // 通过即记账（发起 LLM 前）— 流式长挂请求也先占额
    await recordRateLimitEvent(userId, intent);
    return null;
  }
  return jsonError(
    `每小时${label}上限 ${limit.limit} 次，请稍后再试（已发 ${limit.used}）`,
    429,
  );
}
```

这一处让 bazi/meihua/qianwen/explain/dream 5 个路由零改动获得记账。

- [ ] **Step 2: chat 路由记账**

`app/api/chat/route.ts` import 加同上；`if (!limit.allowed) {...}` 块结束后加：

```ts
  await recordRateLimitEvent(userId, intent);
```

- [ ] **Step 3: 测试**

- 查 `lib/chat/route-helpers.test.ts`（若有）：mock `@/lib/ai/rate-limit-events`，断言 allowed 路径调用了 `recordRateLimitEvent(userId, intent)`、429 路径没调。
- `app/api/chat/route.test.ts`：该文件 mock 了 `check-rate-limit`；补 mock `rate-limit-events` 防真写 DB（若测试用 :memory:/dev.db 也可不 mock，跟随现状最小改动），加一条"限流通过后记账"断言。
- bazi/meihua/dream/qianwen 的 route 测试 mock 的是 `route-helpers` 或 `check-rate-limit`——先跑一遍确认不破，破了按其 mock 层级补 `rate-limit-events` mock。

- [ ] **Step 4: 跑相关测试 + typecheck**

Run: `pnpm vitest run lib/chat/ app/api/chat/route.test.ts app/api/divination/ && pnpm typecheck`
Expected: 全 PASS / 0 error

- [ ] **Step 5: Commit**

```bash
git add lib/chat/route-helpers.ts app/api/chat/route.ts <相应测试文件>
git commit -m "feat(rate-limit): 限流通过即记账 — enforceRateLimit 中枢接线，5 子路由 + chat 全覆盖"
```

---

### Task 4: classify 路由配额门

**Files:**
- Modify: `app/api/intent/classify/route.ts`
- Create: `app/api/intent/classify/route.test.ts`

**语义：** keyword 命中 → 免费直接返回（不查配额不记账）；无命中 → 查 `classify` 桶：超额 → **200 软降级** `{intent:"chat", confidence:0.5, source:"fallback"}`（这是输入框 debounce 预判端点，429 会在前端变成噪音错误）；未超 → 记账 → 走完整 `classifyIntent`（LLM 兜底）。

- [ ] **Step 1: 写失败测试**

```ts
// app/api/intent/classify/route.test.ts
import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("server-only", () => ({}));

const requireUserId = vi.fn();
vi.mock("@/lib/auth/session", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/auth/session")>();
  return { ...actual, requireUserId };
});

const checkRateLimit = vi.fn();
vi.mock("@/lib/ai/check-rate-limit", () => ({ checkRateLimit }));

const recordRateLimitEvent = vi.fn();
vi.mock("@/lib/ai/rate-limit-events", () => ({ recordRateLimitEvent }));

const classifyIntent = vi.fn();
vi.mock("@/lib/ai/intent-classifier", () => ({ classifyIntent }));

const { POST } = await import("./route");

function req(text: string): Request {
  return new Request("http://localhost:3000/api/intent/classify", {
    method: "POST",
    body: JSON.stringify({ text }),
  });
}

describe("/api/intent/classify — 配额门（TODOS P1）", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    requireUserId.mockResolvedValue("u-1");
  });

  it("keyword 命中 → 直接返回，不查配额不记账不调 LLM", async () => {
    const r = await POST(req("帮我抽一签"));
    const body = await r.json();
    expect(body.source).toBe("keyword");
    expect(checkRateLimit).not.toHaveBeenCalled();
    expect(recordRateLimitEvent).not.toHaveBeenCalled();
    expect(classifyIntent).not.toHaveBeenCalled();
  });

  it("无命中 + 超额 → 200 软降级 fallback，不记账不调 LLM", async () => {
    checkRateLimit.mockResolvedValue({ allowed: false, used: 60, remaining: 0, limit: 60 });
    const r = await POST(req("今天天气怎么样呢朋友"));
    expect(r.status).toBe(200);
    const body = await r.json();
    expect(body).toEqual({ intent: "chat", confidence: 0.5, source: "fallback" });
    expect(recordRateLimitEvent).not.toHaveBeenCalled();
    expect(classifyIntent).not.toHaveBeenCalled();
  });

  it("无命中 + 未超额 → 记账 classify 桶 + 走完整分类", async () => {
    checkRateLimit.mockResolvedValue({ allowed: true, used: 3, remaining: 57, limit: 60 });
    classifyIntent.mockResolvedValue({ intent: "dream", confidence: 0.85, source: "llm" });
    const r = await POST(req("今天天气怎么样呢朋友"));
    const body = await r.json();
    expect(recordRateLimitEvent).toHaveBeenCalledWith("u-1", "classify");
    expect(body).toEqual({ intent: "dream", confidence: 0.85, source: "llm" });
  });

  it("未登录 → 401", async () => {
    const { UnauthenticatedError } = await import("@/lib/auth/session");
    requireUserId.mockRejectedValue(new UnauthenticatedError());
    const r = await POST(req("帮我抽一签"));
    expect(r.status).toBe(401);
  });
});
```

注意："帮我抽一签"须真被 `classifyByKeyword`（`lib/ai/intent.ts`，未 mock）命中——先跑 `lib/ai/intent.test.ts` 里的样例确认关键词，用一个确定命中 divination 的短语；"今天天气…"须确定不命中。`UnauthenticatedError` 构造签名先看 session.ts。

- [ ] **Step 2: 跑测试确认失败**

Run: `pnpm vitest run app/api/intent/classify/route.test.ts`
Expected: FAIL（现路由无 auth / 无配额逻辑）

- [ ] **Step 3: 实现**

```ts
import { NextResponse } from "next/server";
import { z } from "zod";
import { classifyByKeyword } from "@/lib/ai/intent";
import { classifyIntent } from "@/lib/ai/intent-classifier";
import { requireUserId, UnauthenticatedError } from "@/lib/auth/session";
import { checkRateLimit } from "@/lib/ai/check-rate-limit";
import { recordRateLimitEvent } from "@/lib/ai/rate-limit-events";

export const runtime = "nodejs";

/**
 * /api/intent/classify — 前端预判端点（M2.27, spec §4.2）
 *
 * 配额门（TODOS P1）：keyword 命中免费；LLM 兜底走 classify 桶（60/h）。
 * 超额 200 软降级 fallback 而非 429 — debounce 预判端点降级即可，
 * 报错会在输入框旁变成噪音。
 */

const RequestSchema = z.object({
  text: z.string().trim().min(1).max(500),
});

export async function POST(req: Request) {
  let userId: string;
  try {
    userId = await requireUserId();
  } catch (e) {
    if (e instanceof UnauthenticatedError) {
      return NextResponse.json({ error: "unauthorized" }, { status: 401 });
    }
    throw e;
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }

  const parsed = RequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "invalid_input", issues: parsed.error.issues },
      { status: 400 },
    );
  }

  // 第一层：关键词命中 → 免费返回（与 classifyIntent 内部第一层同源）
  const kw = classifyByKeyword(parsed.data.text);
  if (kw.intent) {
    return NextResponse.json({ intent: kw.intent, confidence: 1, source: "keyword" });
  }

  // 第二层：LLM 兜底前过 classify 配额；超额软降级（等价于 llmCall 缺省的 fallback）
  const limit = await checkRateLimit(userId, "classify");
  if (!limit.allowed) {
    return NextResponse.json({ intent: "chat", confidence: 0.5, source: "fallback" });
  }
  await recordRateLimitEvent(userId, "classify");

  const result = await classifyIntent(parsed.data.text);
  return NextResponse.json({
    intent: result.intent,
    confidence: result.confidence,
    source: result.source,
  });
}
```

（`classifyByKeyword` 返回形状以 `lib/ai/intent.ts` 实际定义为准，`kw.intent` 判空写法对齐 intent.ts:71 的内部用法。）

- [ ] **Step 4: 跑测试通过 + typecheck**

Run: `pnpm vitest run app/api/intent/classify/route.test.ts lib/ai/intent.test.ts && pnpm typecheck`
Expected: 全 PASS / 0 error

- [ ] **Step 5: Commit**

```bash
git add app/api/intent/classify/
git commit -m "fix(rate-limit): classify 端点上配额门 — keyword 免费、LLM 兜底 60/h、超额软降级"
```

---

### Task 5: 全量回归 + TODOS 勾账 + 部署 + 线上验证

- [ ] **Step 1: 全量回归**（⚠️ 清 dev.db，联调需重登）

Run: `pnpm typecheck && pnpm test`
Expected: 0 error / 全绿（baseline 1363+）

- [ ] **Step 2: TODOS.md 勾账**

P1 组里「bazi/meihua 限流计数恒为 0」「intent/classify 完全不计量」两条改为 `[x]` 并注 commit；组头叙事补一句"限流恒0 与 classify 不计量已修（2026-07-06 rate_limit_events）；cookie 轮换与流式超时仍开放"。

```bash
git add TODOS.md && git commit -m "docs(todos): 限流恒0 + classify 不计量已修 — rate_limit_events 方案"
```

- [ ] **Step 3: 部署**（迁移由启动时 `migrate()` 自动应用，无需手工步骤）

```bash
rsync -az --delete -e "ssh -i /Users/edy/Downloads/renliang.pem" \
  --exclude '.git' --exclude 'node_modules' --exclude '.next' --exclude 'data' \
  --exclude '.env.local' --exclude '.env.prod' --exclude '.env.prod.bak-20260706' \
  --exclude '.turbo' --exclude '.claude' --exclude 'test-results' --exclude 'dev.db*' \
  ./ ubuntu@101.32.221.117:~/occult/
ssh -i /Users/edy/Downloads/renliang.pem ubuntu@101.32.221.117 \
  "cd ~/occult && docker compose build --no-cache && docker compose up -d && sleep 8 && curl -sS http://127.0.0.1:3100/api/healthz && docker compose exec qingyun env | grep -c -E '^(WECHAT_|AI_GATEWAY_|SESSION_)'"
```

Expected: healthz ok + env 计数 ≥9。

- [ ] **Step 4: 线上验证**

```bash
# 1. 迁移应用成功（healthz ok 即 getDb 初始化成功；再确认表存在）
ssh ... "docker compose -f ~/occult/docker-compose.yml exec qingyun node -e \"const db=require('better-sqlite3')('/app/data/qingyun.db');console.log(db.prepare(\\\"SELECT name FROM sqlite_master WHERE name='rate_limit_events'\\\").get())\""
# 期望输出 { name: 'rate_limit_events' }
# 2. 登录 + 发一条 chat 消息（域名下）→ 200，然后查事件表有行
# 3. 容器日志无 "rate-limit ... 查询失败" / "recordRateLimitEvent 写入失败"
ssh ... "docker compose -f ~/occult/docker-compose.yml logs --since 10m qingyun | grep -i 'rate-limit' | head"
```

（node 不在镜像里带 better-sqlite3 CLI 的话，退化为：host 上 `sqlite3 ~/occult/data/qingyun.db ".tables"`，或跳过直查、以"chat 消息后限流仍正常 + 无错误日志"为准。）
