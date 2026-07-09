# 免登录匿名开放 + 配额防护 + 域名治理 实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 移除登录门槛（middleware 自动发匿名身份 + UA 落库），加用户 10 次/天 + IP 60 次/天双层 AI 配额，对外物料全面切 wenshanai.com 域名。

**Architecture:** middleware 集中发放匿名 cookie（下游 `requireUserId` 永不抛错，LoginGate 自然失效）；root layout 懒创建 users 行 + 占位档案并记录 UA；配额在既有 `checkRateLimit`/`recordRateLimitEvent` 上叠两层日配额伞（重解读 intent 才计入，classify 豁免），IP 从 `x-real-ip` 链取。

**Tech Stack:** Next.js 16 middleware（edge）、drizzle + better-sqlite3、vitest。

**Spec:** `docs/superpowers/specs/2026-07-10-anon-access-domain-design.md`

**约定（读我）：**
- 直接提交 main（本仓惯例），每 Task 一 commit；测试单文件 `pnpm vitest run <path>`。
- 若工作树有其他会话脏文件：不许碰、不许 add，commit 只点名本任务文件。
- middleware 是 **edge runtime**：只能 import 纯模块（`SESSION_COOKIE_KEY` 常量、`shouldSecureCookie` 纯函数可以；**绝不能**把 DB/node 内置模块引进它的依赖链——懒创建因此放在 root layout 而非 middleware/session.ts）。

**文件总览：**

| 文件 | 动作 | 职责 |
|---|---|---|
| `lib/db/schema.ts` | 改 | users 加 `ua`；rate_limit_events 加 `ip` + 索引 |
| `middleware.ts` / `middleware.test.ts` | 改 | 无 cookie → 现场发匿名身份放行（删 401 分支） |
| `lib/auth/session.ts` | 改 | 导出 `SESSION_MAX_AGE_SECONDS` 供 middleware 复用 |
| `lib/auth/ensure-known-user.ts`（+test） | 建 | 懒创建 users 行 + 首见 UA 落库（进程内缓存） |
| `app/layout.tsx` | 改 | root layout 调 ensureKnownUser |
| `lib/ai/rate-limit.ts`（+test） | 改 | HEAVY_INTENTS / 日限额解析 / 北京日起点 / RateLimitResult.scope |
| `lib/ai/check-rate-limit.ts`（+test） | 改 | 三层检查：小时桶 → 用户日伞 → IP 日伞 |
| `lib/ai/rate-limit-events.ts` | 改 | recordRateLimitEvent 加 clientIp |
| `lib/auth/client-ip.ts`（+test） | 建 | 从请求头取真实 IP |
| `lib/chat/route-helpers.ts` | 改 | enforceRateLimit 加 clientIp + 日配额温和文案 |
| `app/api/chat/route.ts`、`app/api/intent/classify/route.ts`、4 个 divination 路由 | 改 | 传 IP、记账带 IP |
| `app/me/settings/page.tsx` | 改 | 手机绑定文案改可选口径 |
| `lib/mp/xhs-images.ts` | 改 | 水印加域名「问山｜wenshanai.com」 |
| `.env.prod.example` / `CLAUDE.md` | 改 | 运维口径 |

---

### Task 1: 迁移 0008（users.ua + rate_limit_events.ip）

**Files:**
- Modify: `lib/db/schema.ts`（users 表 ~34-42 行；rateLimitEvents 表 ~294-307 行）
- Generate: `db/migrations-sqlite/`（0008）

- [ ] **Step 1: schema 加列**

users 表 `privacy_accepted_at` 之后加：

```ts
  /** 首次见到该用户时的 User-Agent（截断 256 字符）；仅画像/排查用，不参与鉴权或限流（spec anon-access §1） */
  ua: text("ua").notNull().default(""),
```

rateLimitEvents 表 `intent` 之后加列，并在索引数组追加一项：

```ts
    /** 记账时的客户端 IP（x-real-ip 链，spec anon-access §2）；空串 = 旧数据/未知 */
    ip: text("ip").notNull().default(""),
```

```ts
  (t) => [
    index("idx_rle_user_intent_time").on(t.user_id, t.intent, t.created_at),
    index("idx_rle_ip_time").on(t.ip, t.created_at),
  ],
```

- [ ] **Step 2: 生成并应用迁移**

Run: `pnpm db:generate && pnpm db:migrate`
Expected: 0008 迁移（两条 ADD COLUMN + 一条 CREATE INDEX），migrate 无报错。

- [ ] **Step 3: typecheck + 全量测试**

Run: `pnpm typecheck && pnpm test`
Expected: PASS（新列有 default）。

- [ ] **Step 4: Commit**

```bash
git add lib/db/schema.ts db/migrations-sqlite/
git commit -m "feat(auth): users.ua + rate_limit_events.ip 列（迁移 0008）"
```

⚠️ 确认 `db/migrations-sqlite/meta/_journal.json` 在 commit 里（0007 时踩过漏提交）。

---

### Task 2: middleware 匿名发身份

**Files:**
- Modify: `middleware.ts`
- Modify: `lib/auth/session.ts`（导出常量）
- Test: `middleware.test.ts`

- [ ] **Step 1: session.ts 导出 maxAge 常量**

`const ONE_YEAR_SECONDS = 60 * 60 * 24 * 365;` 改为：

```ts
export const SESSION_MAX_AGE_SECONDS = 60 * 60 * 24 * 365;
```

文件内三处 `ONE_YEAR_SECONDS` 引用同步改名。Run `pnpm typecheck` 确认无残留引用。

- [ ] **Step 2: 先改测试**

`middleware.test.ts`：先读整个文件熟悉既有 helper（`reqAtHost` 等）。

① 原「missing session on an API route -> 401 JSON」用例（~71 行）替换为：

```ts
  it("missing session on an API route → 现场发匿名身份并放行（不再 401）", () => {
    const r = middleware(reqAtHost("www.wenshanai.com", "/api/chat"));
    expect(r.headers.get("x-middleware-next")).toBe("1");
    const setCookie = r.headers.get("set-cookie") ?? "";
    expect(setCookie).toContain("qy_uid=");
    expect(setCookie.toLowerCase()).toContain("httponly");
    expect(setCookie.toLowerCase()).toContain("samesite=lax");
  });
```

② 原「other /api/divination routes still require session -> 401」用例（~83 行）替换为：

```ts
  it("/api/divination 无 cookie → 同样发匿名身份放行", () => {
    const r = middleware(reqAtHost("www.wenshanai.com", "/api/divination/bazi"));
    expect(r.headers.get("x-middleware-next")).toBe("1");
    expect(r.headers.get("set-cookie") ?? "").toContain("qy_uid=");
  });
```

③ 新增两个用例：

```ts
  it("无 cookie 的页面请求也发匿名身份（页面与 API 一致）", () => {
    const r = middleware(reqAtHost("www.wenshanai.com", "/chat"));
    expect(r.headers.get("x-middleware-next")).toBe("1");
    expect(r.headers.get("set-cookie") ?? "").toContain("qy_uid=");
  });

  it("已有 cookie → 放行且不重复 Set-Cookie", () => {
    // 用该文件既有的带 cookie 请求构造方式（参考 ~90 行「session cookie present」用例）
    const r = middleware(reqWithCookie("/api/divination/bazi"));
    expect(r.headers.get("x-middleware-next")).toBe("1");
    expect(r.headers.get("set-cookie")).toBeNull();
  });
```

（`reqWithCookie` 是示意——用该文件 ~90 行既有用例的请求构造写法；若无现成 helper 就照那个用例内联构造。）

④ 既有「missing session + wechat/browser UA -> page passes through」两用例（~51/56 行）：断言追加 `expect(r.headers.get("set-cookie") ?? "").toContain("qy_uid=")`（页面路径现在也发身份）。

⑤ 公开路径用例（/legal、/api/healthz 等）不动——公开路径**不发** cookie（isPublic 提前 return），断言维持现状。

- [ ] **Step 3: 跑测试确认失败**

Run: `pnpm vitest run middleware.test.ts`
Expected: FAIL（现实现对 API 返回 401、不发 cookie）。

- [ ] **Step 4: 实现**

`middleware.ts`：

① import 区加：

```ts
import { SESSION_COOKIE_KEY, SESSION_MAX_AGE_SECONDS } from "@/lib/auth/session";
import { shouldSecureCookie } from "@/lib/auth/cookie-flags";
```

（`SESSION_COOKIE_KEY` 原本就在 import，合并即可。）

② `middleware` 函数尾部，把原来的：

```ts
  const session = req.cookies.get(SESSION_COOKIE_KEY)?.value;
  if (session) return NextResponse.next();

  if (path.startsWith("/api/")) {
    return new NextResponse(JSON.stringify({ error: "unauthorized" }), {
      status: 401,
      headers: { "content-type": "application/json" },
    });
  }
  return NextResponse.next();
```

替换为：

```ts
  const session = req.cookies.get(SESSION_COOKIE_KEY)?.value;
  if (session) return NextResponse.next();

  // 匿名即用（spec anon-access §1）：无身份一律现场发放，页面与 API 一致处理。
  // cookie 属性与 lib/auth/session.ts setUserId 保持一致（httpOnly/lax/1年/secure 按环境）。
  // users 行与占位档案由 root layout 的 ensureKnownUser 懒创建（middleware 是 edge，不能碰 DB）。
  const res = NextResponse.next();
  res.cookies.set(SESSION_COOKIE_KEY, crypto.randomUUID(), {
    httpOnly: true,
    sameSite: "lax",
    secure: shouldSecureCookie(),
    maxAge: SESSION_MAX_AGE_SECONDS,
    path: "/",
  });
  return res;
```

③ 文件头注释里「无 cookie -> 401（API）」的描述同步更新为「无 cookie -> 现场发匿名身份放行」。

- [ ] **Step 5: 跑测试确认通过**

Run: `pnpm vitest run middleware.test.ts && pnpm typecheck`
Expected: PASS（全部用例，含既有域名收口用例）。

- [ ] **Step 6: Commit**

```bash
git add middleware.ts middleware.test.ts lib/auth/session.ts
git commit -m "feat(auth): middleware 集中发匿名身份，移除 API 401 登录门槛"
```

---

### Task 3: 懒创建 users 行 + UA 落库（root layout）

**Files:**
- Create: `lib/auth/ensure-known-user.ts`
- Test: `lib/auth/ensure-known-user.test.ts`
- Modify: `lib/auth/ensure-placeholder-profile.ts`（不改逻辑，只确认幂等——若需要则零改动）
- Modify: `app/layout.tsx`

- [ ] **Step 1: 写失败测试**

创建 `lib/auth/ensure-known-user.test.ts`：

```ts
import { afterEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { profiles, users } from "@/lib/db/schema";
import { ensureKnownUser, _resetKnownCacheForTest } from "./ensure-known-user";

const UID = "anon-test-user-0001";
const db = getDb();

afterEach(() => {
  db.delete(profiles).where(eq(profiles.user_id, UID)).run();
  db.delete(users).where(eq(users.id, UID)).run();
  _resetKnownCacheForTest();
});

describe("ensureKnownUser", () => {
  it("首次调用：建 users 行 + 占位档案 + 记 UA（截断 256）", () => {
    ensureKnownUser(UID, "x".repeat(300));
    const [u] = db.select().from(users).where(eq(users.id, UID)).all();
    expect(u).toBeDefined();
    expect(u.ua).toBe("x".repeat(256));
    const p = db.select().from(profiles).where(eq(profiles.user_id, UID)).all();
    expect(p.length).toBe(1);
  });

  it("已有 UA 的用户不被覆盖（只记首见）", () => {
    ensureKnownUser(UID, "first-ua");
    _resetKnownCacheForTest(); // 模拟进程重启后再遇到同一用户
    ensureKnownUser(UID, "second-ua");
    const [u] = db.select().from(users).where(eq(users.id, UID)).all();
    expect(u.ua).toBe("first-ua");
  });

  it("进程内缓存：第二次调用零 DB 操作（用已删行验证不会重建）", () => {
    ensureKnownUser(UID, "ua");
    db.delete(profiles).where(eq(profiles.user_id, UID)).run();
    db.delete(users).where(eq(users.id, UID)).run();
    ensureKnownUser(UID, "ua"); // 缓存命中，不该重建
    expect(db.select().from(users).where(eq(users.id, UID)).all()).toHaveLength(0);
  });

  it("ua 为 null/undefined 时不写 UA 但行照建", () => {
    ensureKnownUser(UID, null);
    const [u] = db.select().from(users).where(eq(users.id, UID)).all();
    expect(u.ua).toBe("");
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `pnpm vitest run lib/auth/ensure-known-user.test.ts`
Expected: FAIL（模块不存在）。

- [ ] **Step 3: 实现**

创建 `lib/auth/ensure-known-user.ts`：

```ts
import "server-only";
import { and, eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { users } from "@/lib/db/schema";
import { ensureUserWithPlaceholderProfile } from "./ensure-placeholder-profile";

/**
 * 匿名即用的懒创建钩子（spec anon-access §1）：
 * middleware 只发 cookie（edge 不能碰 DB），users 行 + 占位档案在这里补齐。
 * root layout 每次页面渲染调用；进程内 Set 缓存保证每个 userId 只落一次 DB。
 * UA 只记首见（ua 列为空才写），仅画像/排查用，不参与鉴权或限流。
 */

const UA_MAX_LEN = 256;
const known = new Set<string>();

/** 测试专用：清进程内缓存 */
export function _resetKnownCacheForTest(): void {
  known.clear();
}

export function ensureKnownUser(userId: string, ua?: string | null): void {
  if (known.has(userId)) return;
  ensureUserWithPlaceholderProfile(userId);
  if (ua) {
    getDb()
      .update(users)
      .set({ ua: ua.slice(0, UA_MAX_LEN) })
      .where(and(eq(users.id, userId), eq(users.ua, "")))
      .run();
  }
  known.add(userId);
}
```

- [ ] **Step 4: 跑测试确认通过**

Run: `pnpm vitest run lib/auth/ensure-known-user.test.ts`
Expected: PASS。
（若「已有 UA 不覆盖」用例失败且原因是 `ensureUserWithPlaceholderProfile` 内 users insert 用了非 onConflictDoNothing 语义——去读该文件确认；已知实现是 `onConflictDoNothing`，应无此问题。）

- [ ] **Step 5: root layout 接入**

先完整读 `app/layout.tsx`（另一会话最近改过图标相关内容）。把 RootLayout 改为 async（若不是），在函数体开头加：

```ts
  // 匿名即用（spec anon-access §1）：middleware 已发身份 cookie，这里懒创建 DB 行。
  // 首个请求（middleware 刚 Set-Cookie 的那次）请求头里还没有 cookie —— 首屏匿名渲染、
  // 首次交互时身份已在，是 spec §4 声明接受的行为，不做特殊处理。
  const cookieStore = await cookies();
  const uid = cookieStore.get(SESSION_COOKIE_KEY)?.value;
  if (uid) {
    try {
      ensureKnownUser(uid, (await headers()).get("user-agent"));
    } catch (e) {
      console.error("[anon] ensureKnownUser 失败（不阻塞渲染）", e);
    }
  }
```

import 区加：

```ts
import { cookies, headers } from "next/headers";
import { SESSION_COOKIE_KEY } from "@/lib/auth/session";
import { ensureKnownUser } from "@/lib/auth/ensure-known-user";
```

- [ ] **Step 6: 验证 + Commit**

Run: `pnpm typecheck && pnpm test`
Expected: 全 PASS。

```bash
git add lib/auth/ensure-known-user.ts lib/auth/ensure-known-user.test.ts app/layout.tsx
git commit -m "feat(auth): root layout 懒创建匿名用户行 + 首见 UA 落库"
```

---

### Task 4: rate-limit.ts 纯函数层（重解读集合 / 日限额 / 北京日起点 / scope）

**Files:**
- Modify: `lib/ai/rate-limit.ts`
- Test: `lib/ai/rate-limit.test.ts`（追加 describe，不动既有用例）

- [ ] **Step 1: 写失败测试**

`lib/ai/rate-limit.test.ts` 追加（import 行同步加新导出）：

```ts
describe("HEAVY_INTENTS / isHeavyIntent（spec anon-access §2）", () => {
  it("重解读五类在集合内，classify/default 豁免", () => {
    for (const i of ["chat", "divination", "bazi", "meihua", "dream"]) {
      expect(isHeavyIntent(i)).toBe(true);
    }
    expect(isHeavyIntent("classify")).toBe(false);
    expect(isHeavyIntent("default")).toBe(false);
    expect(isHeavyIntent(undefined)).toBe(false);
  });
});

describe("resolveDailyUserLimit / resolveDailyIpLimit", () => {
  afterEach(() => vi.unstubAllEnvs());
  it("默认 10 / 60；env 覆盖生效；垃圾值回落默认", () => {
    expect(resolveDailyUserLimit()).toBe(10);
    expect(resolveDailyIpLimit()).toBe(60);
    vi.stubEnv("DAILY_AI_LIMIT_PER_USER", "5");
    vi.stubEnv("DAILY_AI_LIMIT_PER_IP", "100");
    expect(resolveDailyUserLimit()).toBe(5);
    expect(resolveDailyIpLimit()).toBe(100);
    vi.stubEnv("DAILY_AI_LIMIT_PER_USER", "abc");
    vi.stubEnv("DAILY_AI_LIMIT_PER_IP", "-1");
    expect(resolveDailyUserLimit()).toBe(10);
    expect(resolveDailyIpLimit()).toBe(60);
  });
});

describe("beijingDayStartIso", () => {
  it("北京时间当日 00:00 的 UTC 表示（跨 UTC 日界两侧都对）", () => {
    // UTC 20:00 = 北京次日 04:00 → 日起点是北京 07-10 零点 = UTC 07-09T16:00
    expect(beijingDayStartIso(new Date("2026-07-09T20:00:00Z"))).toBe("2026-07-09T16:00:00.000Z");
    // UTC 10:00 = 北京当日 18:00 → 日起点是北京 07-09 零点 = UTC 07-08T16:00
    expect(beijingDayStartIso(new Date("2026-07-09T10:00:00Z"))).toBe("2026-07-08T16:00:00.000Z");
  });
});
```

（该测试文件若未 import `vi`/`afterEach`，同步补。）

- [ ] **Step 2: 跑测试确认失败**

Run: `pnpm vitest run lib/ai/rate-limit.test.ts`
Expected: FAIL（新导出不存在）。

- [ ] **Step 3: 实现**

`lib/ai/rate-limit.ts`：

① `RateLimitResult` 接口加一个可选字段：

```ts
  /** 命中哪层限额（spec anon-access §2）；未触发日配额检查时缺省 */
  scope?: "hourly" | "daily_user" | "daily_ip";
```

② 文件尾部追加：

```ts
/**
 * 日配额（spec anon-access §2）：真调大模型的重解读 intent 才计入
 * 用户 10 次/天 与 IP 60 次/天 两层伞；classify（输入框预判）豁免。
 */
export const HEAVY_INTENTS = ["chat", "divination", "bazi", "meihua", "dream"] as const;

export function isHeavyIntent(intent?: RateLimitIntent | string | null): boolean {
  return !!intent && (HEAVY_INTENTS as readonly string[]).includes(intent);
}

const DEFAULT_DAILY_USER_LIMIT = 10;
const DEFAULT_DAILY_IP_LIMIT = 60;

/** 垃圾值/非正数回落默认（防御同 resolveTimeoutMs，CLAUDE.md 坑 #8/#9） */
export function resolveDailyUserLimit(): number {
  const raw = Number(process.env.DAILY_AI_LIMIT_PER_USER);
  return Number.isFinite(raw) && raw > 0 ? raw : DEFAULT_DAILY_USER_LIMIT;
}

export function resolveDailyIpLimit(): number {
  const raw = Number(process.env.DAILY_AI_LIMIT_PER_IP);
  return Number.isFinite(raw) && raw > 0 ? raw : DEFAULT_DAILY_IP_LIMIT;
}

/** 北京时区自然日起点的 ISO（UTC 表示）——日配额窗口口径 Asia/Shanghai */
export function beijingDayStartIso(now: Date = new Date()): string {
  const ymd = now.toLocaleDateString("en-CA", { timeZone: "Asia/Shanghai" }); // "YYYY-MM-DD"
  return new Date(`${ymd}T00:00:00+08:00`).toISOString();
}
```

- [ ] **Step 4: 跑测试确认通过 + Commit**

Run: `pnpm vitest run lib/ai/rate-limit.test.ts && pnpm typecheck`
Expected: PASS。

```bash
git add lib/ai/rate-limit.ts lib/ai/rate-limit.test.ts
git commit -m "feat(ai): 日配额纯函数层——重解读集合/限额解析/北京日起点/scope"
```

---

### Task 5: 三层限流检查 + 记账带 IP + client-ip helper

**Files:**
- Modify: `lib/ai/check-rate-limit.ts`
- Modify: `lib/ai/rate-limit-events.ts`
- Create: `lib/auth/client-ip.ts`
- Test: `lib/ai/check-rate-limit.test.ts`（新建或追加）、`lib/auth/client-ip.test.ts`

- [ ] **Step 1: 写 client-ip 失败测试**

创建 `lib/auth/client-ip.test.ts`：

```ts
import { describe, expect, it } from "vitest";
import { getClientIp } from "./client-ip";

function reqWith(headers: Record<string, string>): Request {
  return new Request("http://x/api/chat", { headers });
}

describe("getClientIp", () => {
  it("x-real-ip 优先", () => {
    expect(getClientIp(reqWith({ "x-real-ip": "1.2.3.4", "x-forwarded-for": "5.6.7.8" }))).toBe("1.2.3.4");
  });
  it("退 x-forwarded-for 首段（去空格）", () => {
    expect(getClientIp(reqWith({ "x-forwarded-for": " 5.6.7.8 , 9.9.9.9" }))).toBe("5.6.7.8");
  });
  it("全缺 → unknown（unknown 桶也计数，防裸奔）", () => {
    expect(getClientIp(reqWith({}))).toBe("unknown");
  });
});
```

- [ ] **Step 2: 实现 client-ip**

创建 `lib/auth/client-ip.ts`：

```ts
/**
 * 取客户端真实 IP（spec anon-access §2）：x-real-ip → x-forwarded-for 首段 → "unknown"。
 * 部署硬依赖：nginx 必须 proxy_set_header X-Real-IP $remote_addr，否则容器侧
 * 全是回环地址、全站共享一个 IP 桶（部署清单第一项）。
 * 纯函数（不带 server-only），便于测试。
 */
export function getClientIp(req: Request): string {
  const real = req.headers.get("x-real-ip")?.trim();
  if (real) return real;
  const first = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return first || "unknown";
}
```

Run: `pnpm vitest run lib/auth/client-ip.test.ts` — Expected: PASS。

- [ ] **Step 3: 写三层检查失败测试**

新建（或在已有文件追加）`lib/ai/check-rate-limit.test.ts`：

```ts
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { eq, inArray } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { rateLimitEvents, users } from "@/lib/db/schema";
import { checkRateLimit } from "./check-rate-limit";
import { recordRateLimitEvent } from "./rate-limit-events";

const U1 = "rl-daily-user-1";
const U2 = "rl-daily-user-2";
const db = getDb();

beforeEach(() => {
  for (const id of [U1, U2]) {
    db.insert(users).values({ id }).onConflictDoNothing().run();
  }
  // 把日限额缩小到易测数值
  vi.stubEnv("DAILY_AI_LIMIT_PER_USER", "2");
  vi.stubEnv("DAILY_AI_LIMIT_PER_IP", "3");
});
afterEach(() => {
  vi.unstubAllEnvs();
  db.delete(rateLimitEvents).where(inArray(rateLimitEvents.user_id, [U1, U2])).run();
  for (const id of [U1, U2]) db.delete(users).where(eq(users.id, id)).run();
});

describe("checkRateLimit 三层（spec anon-access §2）", () => {
  it("用户日伞：重解读累计 2 次后第 3 次拒绝，scope=daily_user（跨 intent 合计）", async () => {
    await recordRateLimitEvent(U1, "bazi", "9.9.9.1");
    await recordRateLimitEvent(U1, "dream", "9.9.9.1");
    const r = await checkRateLimit(U1, "chat", "9.9.9.1");
    expect(r.allowed).toBe(false);
    expect(r.scope).toBe("daily_user");
    expect(r.limit).toBe(2);
  });

  it("classify 豁免日伞：用户已满额仍放行", async () => {
    await recordRateLimitEvent(U1, "bazi", "9.9.9.1");
    await recordRateLimitEvent(U1, "dream", "9.9.9.1");
    const r = await checkRateLimit(U1, "classify", "9.9.9.1");
    expect(r.allowed).toBe(true);
  });

  it("IP 日伞：同 IP 跨用户累计 3 次后拒绝，scope=daily_ip（换 cookie 刷量被兜住）", async () => {
    await recordRateLimitEvent(U1, "bazi", "8.8.8.8");
    await recordRateLimitEvent(U1, "dream", "8.8.8.8");
    await recordRateLimitEvent(U2, "chat", "8.8.8.8");
    const r = await checkRateLimit(U2, "meihua", "8.8.8.8");
    expect(r.allowed).toBe(false);
    expect(r.scope).toBe("daily_ip");
    expect(r.limit).toBe(3);
  });

  it("不传 ip → 只做用户层（向后兼容）", async () => {
    await recordRateLimitEvent(U1, "bazi", "8.8.8.8");
    const r = await checkRateLimit(U1, "chat");
    expect(r.allowed).toBe(true);
  });

  it("classify 记账也带 ip（落库验证）", async () => {
    await recordRateLimitEvent(U1, "classify", "7.7.7.7");
    const rows = db.select().from(rateLimitEvents).where(eq(rateLimitEvents.user_id, U1)).all();
    expect(rows[0]?.ip).toBe("7.7.7.7");
  });
});
```

- [ ] **Step 4: 跑测试确认失败**

Run: `pnpm vitest run lib/ai/check-rate-limit.test.ts`
Expected: FAIL（checkRateLimit 无第三参、recordRateLimitEvent 无 ip 参、scope 不存在）。

- [ ] **Step 5: 实现**

① `lib/ai/rate-limit-events.ts` 签名扩展：

```ts
export async function recordRateLimitEvent(
  userId: string,
  intent: RateLimitIntent,
  clientIp = "",
): Promise<void> {
  try {
    await getDb()
      .insert(rateLimitEvents)
      .values({ user_id: userId, intent, ip: clientIp.slice(0, 64) });
  } catch (err) {
    console.error("[rate-limit] recordRateLimitEvent 写入失败", err);
  }
}
```

② `lib/ai/check-rate-limit.ts` 整体改为：

```ts
import { and, count, eq, gte, inArray } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { rateLimitEvents } from "@/lib/db/schema";
import {
  HEAVY_INTENTS,
  beijingDayStartIso,
  isHeavyIntent,
  isWithinLimit,
  resolveDailyIpLimit,
  resolveDailyUserLimit,
  type CountUserMessagesDeps,
  type RateLimitIntent,
  type RateLimitResult,
} from "./rate-limit";

/**
 * 三层检查（spec anon-access §2）：
 *   1. 小时桶（既有逻辑不动，intent 粒度）
 *   2. 用户日伞：重解读 intent 合计 10/天（classify 豁免）
 *   3. IP 日伞：60/天，仅作脚本墙（换 cookie 刷量在此兜住）
 * 日伞查询失败 fail-open（与小时桶一致）；窗口口径北京自然日。
 */
export async function checkRateLimit(
  userId: string,
  intent?: RateLimitIntent,
  clientIp?: string,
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
  const hourly = await isWithinLimit(userId, deps, { intent });
  if (!hourly.allowed) return { ...hourly, scope: "hourly" };

  // 日伞只罩重解读（classify/default 豁免）
  if (!isHeavyIntent(intent)) return hourly;

  const dayStart = beijingDayStartIso();
  const heavy = [...HEAVY_INTENTS];
  try {
    const userLimit = resolveDailyUserLimit();
    const [u] = await db
      .select({ n: count() })
      .from(rateLimitEvents)
      .where(and(
        eq(rateLimitEvents.user_id, userId),
        inArray(rateLimitEvents.intent, heavy),
        gte(rateLimitEvents.created_at, dayStart),
      ));
    const usedToday = u?.n ?? 0;
    if (usedToday >= userLimit) {
      return { allowed: false, used: usedToday, remaining: 0, limit: userLimit, intent, scope: "daily_user" };
    }

    if (clientIp) {
      const ipLimit = resolveDailyIpLimit();
      const [i] = await db
        .select({ n: count() })
        .from(rateLimitEvents)
        .where(and(
          eq(rateLimitEvents.ip, clientIp),
          inArray(rateLimitEvents.intent, heavy),
          gte(rateLimitEvents.created_at, dayStart),
        ));
      const ipUsed = i?.n ?? 0;
      if (ipUsed >= ipLimit) {
        return { allowed: false, used: ipUsed, remaining: 0, limit: ipLimit, intent, scope: "daily_ip" };
      }
    }
  } catch (err) {
    // fail-open：日伞查询失败不封流量，靠日志监控（与小时桶口径一致）
    console.error("[rate-limit] 日配额查询失败，放行", err);
  }
  return hourly;
}
```

- [ ] **Step 6: 跑测试确认通过 + Commit**

Run: `pnpm vitest run lib/ai/check-rate-limit.test.ts lib/auth/client-ip.test.ts && pnpm typecheck && pnpm test`
Expected: 全 PASS（全量跑一次，确认既有限流相关路由测试不回归——checkRateLimit 新参可选，向后兼容）。

```bash
git add lib/ai/check-rate-limit.ts lib/ai/check-rate-limit.test.ts lib/ai/rate-limit-events.ts lib/auth/client-ip.ts lib/auth/client-ip.test.ts
git commit -m "feat(ai): 三层限流（小时桶+用户日伞+IP 日伞）+ 记账带 IP"
```

---

### Task 6: 路由接线（传 IP + 日配额温和文案）

**Files:**
- Modify: `lib/chat/route-helpers.ts:60-73`
- Modify: `app/api/chat/route.ts:79-98`
- Modify: `app/api/intent/classify/route.ts:67-71`
- Modify: `app/api/divination/qianwen/route.ts`、`qianwen/explain/route.ts`、`bazi/route.ts`、`meihua/route.ts`、`dream/route.ts`（enforceRateLimit / recordRateLimitEvent 调用点）
- Test: 相关路由既有测试 + `lib/chat/route-helpers.test.ts`（若存在则追加；不存在则在 route 测试断言）

- [ ] **Step 1: 先改 route-helpers 测试**

找到 enforceRateLimit 的既有测试（`grep -rn "enforceRateLimit" --include="*.test.ts" lib app`）。追加用例（按既有 mock 风格适配——checkRateLimit 若被 vi.mock，给 mock 返回 daily scope）：

```ts
  it("日配额超额 → 429 温和文案（不暴露技术细节）", async () => {
    // mock checkRateLimit 返回 { allowed:false, scope:"daily_user", ... }（按该测试文件既有 mock 方式）
    const resp = await enforceRateLimit("u1", "bazi", "八字", "1.2.3.4");
    expect(resp).not.toBeNull();
    expect(resp!.status).toBe(429);
    const body = await resp!.json();
    expect(body.error).toContain("今日的缘分已经用完啦");
  });
```

（若 enforceRateLimit 无既有单测，就在 bazi route 的既有测试文件里加同断言的路由级用例；两者选一，报告里说明选了哪个。）

- [ ] **Step 2: 实现 route-helpers**

`enforceRateLimit` 改为：

```ts
export async function enforceRateLimit(
  userId: string,
  intent: RateLimitIntent,
  label: string,
  clientIp?: string,
): Promise<Response | null> {
  const limit = await checkRateLimit(userId, intent, clientIp);
  if (limit.allowed) {
    return null;
  }
  // 日配额（用户/IP 伞）超额：温和文案走前端既有 error toast 通道（spec anon-access §2）
  if (limit.scope === "daily_user" || limit.scope === "daily_ip") {
    return jsonError("今日的缘分已经用完啦，明天再来看看 🌙", 429);
  }
  return jsonError(
    `每小时${label}上限 ${limit.limit} 次，请稍后再试（已发 ${limit.used}）`,
    429,
  );
}
```

- [ ] **Step 3: 五个 divination 路由接线**

每个路由（qianwen / qianwen/explain / bazi / meihua / dream）：

① 文件顶部加 `import { getClientIp } from "@/lib/auth/client-ip";`
② 在 handler 内取一次 `const clientIp = getClientIp(req);`（req 参数名以各文件实际为准）
③ `enforceRateLimit(userId, "<intent>", "<label>")` 调用加第四参 `clientIp`
④ `recordRateLimitEvent(userId, "<intent>")` 调用加第三参 `clientIp`

- [ ] **Step 4: chat route 接线**

`app/api/chat/route.ts`：

① import 加 getClientIp；handler 内 `const clientIp = getClientIp(req);`
② 第 79 行改 `const limit = await checkRateLimit(userId, intent, clientIp);`
③ 超额分支（第 80-92 行）改为先判日伞：

```ts
  if (!limit.allowed) {
    if (limit.scope === "daily_user" || limit.scope === "daily_ip") {
      return jsonError("今日的缘分已经用完啦，明天再来看看 🌙", 429);
    }
    const intentLabel: Record<string, string> = {
      chat: "聊天", divination: "抽签", bazi: "八字", meihua: "梅花", dream: "解梦",
    };
    return jsonError(
      `每小时${intentLabel[intent] ?? intent}上限 ${limit.limit} 次，请稍后再试（已发 ${limit.used}）`,
      429,
    );
  }
```

④ 第 97 行 `recordRateLimitEvent(userId, "chat", clientIp)`。

- [ ] **Step 5: classify route 接线**

`app/api/intent/classify/route.ts`：记账加 IP（classify 不参与日伞，但事件统一带 IP 便于排查）：

```ts
  await recordRateLimitEvent(userId, "classify", getClientIp(req));
```

（import 同步加；checkRateLimit 调用不加 ip——classify 非重解读，加了也是空跑。）

- [ ] **Step 6: 验证 + Commit**

Run: `pnpm typecheck && pnpm test`
Expected: 全 PASS（路由既有测试因参数可选不应回归；若个别测试 mock 了 checkRateLimit 签名需同步 mock 第三参）。

```bash
git add lib/chat/route-helpers.ts app/api/chat/route.ts app/api/intent/classify/route.ts app/api/divination/
git commit -m "feat(api): AI 路由接三层限流——传真实 IP + 日配额温和文案"
```

---

### Task 7: 手机绑定文案 + 水印加域名

**Files:**
- Modify: `app/me/settings/page.tsx`（手机绑定区块，~60-75 行）
- Modify: `lib/mp/xhs-images.ts`（drawBrand）
- Test: `lib/mp/xhs-images.test.ts`（阈值不变，跑一遍确认）

- [ ] **Step 1: settings 文案**

先读 `app/me/settings/page.tsx` 手机区块。在「手机号」标签下方（或「未绑定」旁）加一行说明文案（样式跟随文件内既有 `text-[12px] text-[var(--color-ink-fade)]` 写法）：

```tsx
          <p className="text-[12px] text-[var(--color-ink-fade)]">
            绑定后换设备不丢记录（可选）
          </p>
```

（插入位置以实际 JSX 结构为准；不改任何绑定逻辑。）

- [ ] **Step 2: 水印加域名**

`lib/mp/xhs-images.ts`：

```ts
const BRAND = "问山";
```

之后加：

```ts
/** 水印带域名（spec anon-access §3）：分隔必须用全角 ｜ —— Ma Shan Zheng 无 ·(U+00B7) 字形 */
const BRAND_WATERMARK = "问山｜wenshanai.com";
```

`drawBrand` 里 `ctx.fillText(BRAND, ...)` 改为 `ctx.fillText(BRAND_WATERMARK, ...)`。`BRAND` 常量若再无其他引用则删除。

- [ ] **Step 3: 验证 + Commit**

Run: `pnpm vitest run lib/mp/xhs-images.test.ts && pnpm typecheck`
Expected: PASS（域名字符比「问山」多，PNG 只会更大，阈值断言不受影响）。

```bash
git add app/me/settings/page.tsx lib/mp/xhs-images.ts
git commit -m "feat(mp): 水印加回域名（问山｜wenshanai.com）+ 手机绑定文案改可选"
```

---

### Task 8: 运维口径 + 全量验证

**Files:**
- Modify: `.env.prod.example`
- Modify: `CLAUDE.md`

- [ ] **Step 1: .env.prod.example**

限流相关段落追加：

```bash
# 匿名开放的日配额（spec anon-access §2）：重解读（抽签/八字/梅花/解梦/追问）合计
# 用户 10 次/天 + IP 60 次/天（脚本墙）。垃圾值回落默认，一般不用配。
# DAILY_AI_LIMIT_PER_USER=10
# DAILY_AI_LIMIT_PER_IP=60
```

- [ ] **Step 2: CLAUDE.md**

① §2 或「已知坑」附近补一条运维口径（跟随现有排版）：

- 2026-07-10 起免登录匿名开放：middleware 自动发 `qy_uid`，无 401 登录墙；日配额用户 10/IP 60（重解读口径，classify 豁免）；**IP 桶依赖 nginx `proxy_set_header X-Real-IP`，缺了全站共享一个桶**。
- 手机 OTP 降级为可选绑定（`/me/settings`）。

② 若 §3 已知坑里有「middleware 对所有 /api/* 无 cookie 一律 401」相关表述（坑 #18 上下文），同步更新为「无 cookie 自动发匿名身份放行；公开路由加 PUBLIC_PREFIXES 的要求不变（避免公开路径被种无意义 cookie）」。

- [ ] **Step 3: 全量验证 + Commit**

Run: `pnpm typecheck && pnpm test && cd admin-app && pnpm typecheck && pnpm test && cd ..`
Expected: 主仓全绿（1550+ passed）+ admin 74 passed。

```bash
git add .env.prod.example CLAUDE.md
git commit -m "docs: 匿名开放+日配额+域名水印运维口径"
```

---

### Task 9: 部署清单（人工执行，勿自动跑）

1. **nginx X-Real-IP（硬依赖，先做）**：`ssh` 上服务器查 `/etc/nginx/sites-enabled/` 里 wenshanai 配置的 `location /` 是否有：
   ```nginx
   proxy_set_header X-Real-IP $remote_addr;
   proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
   ```
   缺则补上并 `sudo nginx -t && sudo systemctl reload nginx`。
2. rsync 全量推送（排除清单照 CLAUDE.md §2）。
3. `nohup` 脱会话 `docker compose build --no-cache && docker compose up -d`（坑 #19）。
4. 验证：`docker compose exec qingyun env | grep AI_GATEWAY_API_KEY` 非空（坑 #8）；healthz 200；0008 列存在（`PRAGMA table_info(users)` 有 `ua`、`rate_limit_events` 有 `ip`）。
5. 匿名流冒烟：
   ```bash
   # 无 cookie 打首页 → 应有 Set-Cookie: qy_uid=
   curl -sSI https://www.wenshanai.com/ | grep -i set-cookie
   # 经域名（nginx）打一次 AI 接口后查 rate_limit_events.ip 非 127.0.0.1/空
   ```
6. IP 桶实测：容器内查最近事件的 ip 列是真实公网 IP（不是 172.x/127.x）——是回环地址说明第 1 步没生效。
7. 手机浏览器实测：无痕窗口打开 → 直接抽签（不弹登录）→ 第 11 次重解读看到「今日的缘分已经用完啦」（可临时 `DAILY_AI_LIMIT_PER_USER=2` 快速验证后删掉）。
8. **备案**（用户人工）：腾讯云控制台 → ICP 备案 → 个人主体新增网站备案；通过后回来做收口（spec §3 清单：LEGACY_HOSTS 加回 IP、删 COOKIE_SECURE=false）。

---

## Spec 覆盖对照（自查用）

| Spec 条目 | Task |
|---|---|
| §1 middleware 发身份 / 401 移除 / LoginGate 失效 | 2 |
| §1 懒创建 + UA 落库 + 手机绑定可选文案 | 1（列）、3（逻辑）、7（文案） |
| §2 用户日伞 10 / IP 日伞 60 / classify 豁免 / 温和文案 / env 可调 | 4、5、6、8 |
| §2 nginx X-Real-IP 硬依赖 | 5（注释）、9（清单第 1 项） |
| §3 水印域名 / CLAUDE.md 口径 / 用户可见 IP 清扫 | 7、8（清扫已核实：app/components/lib 无残留，唯一命中是 publish-result.ts 的运维 SSH 指引，属管理员可见，保留） |
| §3 备案 + 收口清单 | 9（第 8 项，收口届时另做） |
| §4/§5 权衡与范围外 | 无需实现 ✓ |
