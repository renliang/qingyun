# 分享回流闭环（域名收口 + /s/[n] 签文承接页）实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 签图 QR 从裸 IP 首页改指域名上的签文承接页，未登录可看签文全文 + 「我也求一签」CTA，串起 图片打开 → 落地页 → CTA → 建档 四段埋点漏斗。

**Architecture:** 落地页 `app/s/[n]/page.tsx` 是零 DB / 零 LLM 的 Server Component（直读 `SLIPS_V2` 静态数据）；登录态分流和 CTA 计数收在 `/s/[n]/go` 302 跳转路由；域名收口靠 `.env.prod` 的 `PUBLIC_BASE_URL` 切换 + middleware 对旧 IP host 301。

**Tech Stack:** Next.js 16 App Router（async params）、vitest + RTL、Playwright、既有 `share-metrics` console 埋点模式。

**Spec:** `docs/superpowers/specs/2026-07-06-share-landing-design.md`

**对 spec 的一处澄清（非偏离）：** spec B2 说落地页"纯静态可长缓存"，但页面读 `searchParams`（维度）和 `headers()`（landing 埋点判登录态），在 Next 16 里这就是 dynamic 渲染。spec 的真实意图是"渲染便宜、不碰 DB/LLM"，dynamic SSR 同样满足；且 B5 的 per-view 服务端埋点**只有** dynamic 渲染才可能实现。两者冲突时按 B5 执行。

**工作流警告：** `pnpm test` 全量会清空 `./dev.db`（TODOS.md 已记）。开发期间只跑目标测试文件；最后 Task 8 跑全量后如需本地联调要重新登录。

---

## File Structure

| 文件 | 动作 | 职责 |
|---|---|---|
| `lib/divination/dim-slug.ts` | 新建 | 6 维度 ↔ URL 短 slug 双向映射（唯一映射源） |
| `lib/divination/dim-slug.test.ts` | 新建 | 映射 + 非法降级测试 |
| `lib/observability/share-metrics.ts` | 修改 | 新增 landing / cta / convert 三个埋点函数 |
| `lib/observability/share-metrics.test.ts` | 修改 | 新函数测试 |
| `app/s/[n]/page.tsx` | 新建 | 签文承接页（RSC）+ generateMetadata（OG 卡片） |
| `app/s/[n]/page.test.tsx` | 新建 | RTL：渲染 / 404 / 降级 / metadata |
| `app/s/[n]/go/route.ts` | 新建 | CTA 302 分流 + 点击埋点 |
| `app/s/[n]/go/route.test.ts` | 新建 | 有/无 cookie 302 目标 + 埋点 |
| `app/api/divination/slip-image/[n]/route.ts:51-58` | 修改 | QR 指向 `/s/{n}?d={slug}` |
| `lib/canvas/slip-render.test.ts:90-121` | 修改 | QR URL 断言改落地页形态 |
| `middleware.ts` | 修改 | 旧 IP host 301 到域名 |
| `middleware.test.ts` | 修改 | 301 + healthz 豁免 + 域名不重定向 |
| `app/onboarding/_components/Step3Confirm.tsx` | 修改 | 提交 URL 透传 `?src=share` |
| `app/api/me/profiles/route.ts` | 修改 | POST 成功后 convert 埋点 |
| `app/api/me/profiles/[id]/route.ts` | 修改 | PUT 成功后 convert 埋点 |
| `app/api/me/profiles/route.test.ts` | 修改 | convert 埋点断言 |
| `e2e/share-landing.spec.ts` | 新建 | 落地页 → CTA → onboarding 走通 |
| `CLAUDE.md` / `.env.prod.example` | 修改 | 域名收口文档 |

---

### Task 1: 维度 slug 双向映射 `lib/divination/dim-slug.ts`

**Files:**
- Create: `lib/divination/dim-slug.ts`
- Test: `lib/divination/dim-slug.test.ts`

**背景：** QR 烧的 URL 里维度不能用中文（percent-encode 后 URL 长 3 倍，108px QR 模块密度逼近可扫极限），所以维度进 URL 走短 ASCII slug。这个文件是唯一映射源，落地页 / go 路由 / slip-image 路由都从这里取。

- [ ] **Step 1: 写失败测试**

```ts
// lib/divination/dim-slug.test.ts
import { describe, it, expect } from "vitest";
import { DIM_TO_SLUG, slugOfDim, dimOfSlug } from "./dim-slug";
import { DIVINATION_DIMS } from "./slips";

describe("dim-slug", () => {
  it("6 个维度各有唯一 slug，且都是短 ASCII", () => {
    const slugs = DIVINATION_DIMS.map((d) => DIM_TO_SLUG[d]);
    expect(new Set(slugs).size).toBe(6);
    for (const s of slugs) {
      expect(s).toMatch(/^[a-z]{4,8}$/);
    }
  });

  it("slugOfDim ↔ dimOfSlug 双向一致", () => {
    for (const dim of DIVINATION_DIMS) {
      expect(dimOfSlug(slugOfDim(dim))).toBe(dim);
    }
  });

  it("综合运势 → overall（QR/落地页缺省维度的锚定断言）", () => {
    expect(slugOfDim("综合运势")).toBe("overall");
  });

  it("非法 / 缺失 slug 降级综合运势（展示性参数不 404）", () => {
    expect(dimOfSlug("bogus")).toBe("综合运势");
    expect(dimOfSlug(null)).toBe("综合运势");
    expect(dimOfSlug(undefined)).toBe("综合运势");
    expect(dimOfSlug("")).toBe("综合运势");
    // 中文全名不是 slug，同样降级（URL 协议只认 slug）
    expect(dimOfSlug("财运")).toBe("综合运势");
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `pnpm vitest run lib/divination/dim-slug.test.ts`
Expected: FAIL — `Cannot find module './dim-slug'`

- [ ] **Step 3: 最小实现**

```ts
// lib/divination/dim-slug.ts
import type { DivinationDim } from "./slips";

/**
 * 维度 ↔ URL 短 slug（分享落地页 /s/[n]?d=<slug>）
 *
 * 刻意不用中文维度名进 URL：percent-encode 后 URL 长 3 倍，
 * 108px 签图 QR 的模块密度会逼近可扫极限（spec B1）。
 */
export const DIM_TO_SLUG = {
  综合运势: "overall",
  事业学业: "career",
  财运: "wealth",
  感情姻缘: "love",
  人际贵人: "social",
  平安健康: "health",
} as const satisfies Record<DivinationDim, string>;

export type DimSlug = (typeof DIM_TO_SLUG)[DivinationDim];

const SLUG_TO_DIM: Readonly<Record<string, DivinationDim>> = Object.fromEntries(
  (Object.entries(DIM_TO_SLUG) as [DivinationDim, DimSlug][]).map(([dim, slug]) => [
    slug,
    dim,
  ]),
);

export function slugOfDim(dim: DivinationDim): DimSlug {
  return DIM_TO_SLUG[dim];
}

/** 非法/缺失 slug 降级综合运势 — 与 slip-image 对非法 category 的容错一致（spec B3） */
export function dimOfSlug(slug: string | null | undefined): DivinationDim {
  if (!slug) return "综合运势";
  return SLUG_TO_DIM[slug] ?? "综合运势";
}
```

- [ ] **Step 4: 跑测试确认通过**

Run: `pnpm vitest run lib/divination/dim-slug.test.ts`
Expected: 4 passed

- [ ] **Step 5: Commit**

```bash
git add lib/divination/dim-slug.ts lib/divination/dim-slug.test.ts
git commit -m "feat(share): 六维度 URL 短 slug 双向映射 — 落地页/QR 用 ASCII 控 QR 密度"
```

---

### Task 2: share-metrics 新增 landing / cta / convert 埋点

**Files:**
- Modify: `lib/observability/share-metrics.ts`（文件尾追加）
- Test: `lib/observability/share-metrics.test.ts`（追加 describe）

**背景：** 现有 `logSlipImageView` 打 `[slip-share] view` console 行（A0 决议：console + grep，真 metrics 后端等 Sentry）。本 task 补齐漏斗后三段，格式与前缀保持一致。`hasSession` 私有函数已在该文件，直接复用。

- [ ] **Step 1: 写失败测试（追加到现有测试文件）**

先看现有 `lib/observability/share-metrics.test.ts` 的 import 与 mock 头部，沿用其对 `console.info` 的 spy 方式；若现有文件没有 spy 先例，用下面的独立 describe：

```ts
// 追加到 lib/observability/share-metrics.test.ts
import { logShareLandingView, logShareCta, logShareConvert } from "./share-metrics";

describe("share-metrics — landing / cta / convert（A0 漏斗后三段）", () => {
  let info: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    info = vi.spyOn(console, "info").mockImplementation(() => {});
  });
  afterEach(() => {
    info.mockRestore();
  });

  it("landing：无 session 记一行 [slip-share] landing", () => {
    const logged = logShareLandingView({
      slipNumber: 7,
      dimSlug: "career",
      cookieHeader: null,
    });
    expect(logged).toBe(true);
    expect(info).toHaveBeenCalledWith(
      "[slip-share] landing slip=7 d=career",
    );
  });

  it("landing：带 session cookie 不记（自己看自己不算回流）", () => {
    const logged = logShareLandingView({
      slipNumber: 7,
      dimSlug: "career",
      cookieHeader: "qy_uid=abc-123",
    });
    expect(logged).toBe(false);
    expect(info).not.toHaveBeenCalled();
  });

  it("cta：登录/未登录都记，session=0/1 区分，返回登录态供跳转分流", () => {
    expect(
      logShareCta({ slipNumber: 7, dimSlug: "overall", cookieHeader: null }),
    ).toBe(false);
    expect(info).toHaveBeenCalledWith(
      "[slip-share] cta slip=7 d=overall session=0",
    );

    expect(
      logShareCta({
        slipNumber: 7,
        dimSlug: "overall",
        cookieHeader: "qy_uid=abc-123",
      }),
    ).toBe(true);
    expect(info).toHaveBeenCalledWith(
      "[slip-share] cta slip=7 d=overall session=1",
    );
  });

  it("convert：记 action", () => {
    logShareConvert("update");
    expect(info).toHaveBeenCalledWith("[slip-share] convert action=update");
  });
});
```

（若现有文件的 `describe` 顶部没有 import `vi/beforeEach/afterEach`，补进已有的 vitest import 行。）

- [ ] **Step 2: 跑测试确认失败**

Run: `pnpm vitest run lib/observability/share-metrics.test.ts`
Expected: FAIL — `logShareLandingView is not a function`（现有 view 测试仍 PASS）

- [ ] **Step 3: 实现（追加到 share-metrics.ts 文件尾）**

```ts
// ===== 分享落地页漏斗（spec B5）：view（上方已有）→ landing → cta → convert =====

export interface ShareLandingViewEvent {
  slipNumber: number;
  dimSlug: string;
  cookieHeader: string | null;
}

/** 落地页浏览。只在无 session 时记 — 逻辑同 logSlipImageView，回流才算传播 */
export function logShareLandingView(evt: ShareLandingViewEvent): boolean {
  if (hasSession(evt.cookieHeader)) return false;
  // eslint-disable-next-line no-console
  console.info(`[slip-share] landing slip=${evt.slipNumber} d=${evt.dimSlug}`);
  return true;
}

export interface ShareCtaEvent {
  slipNumber: number;
  dimSlug: string;
  cookieHeader: string | null;
}

/**
 * CTA 点击。登录/未登录都记（session=0/1 区分老用户回流 vs 新客）。
 * @returns 是否有 session — go 路由用同一次判定做跳转分流，避免判两遍
 */
export function logShareCta(evt: ShareCtaEvent): boolean {
  const authed = hasSession(evt.cookieHeader);
  // eslint-disable-next-line no-console
  console.info(
    `[slip-share] cta slip=${evt.slipNumber} d=${evt.dimSlug} session=${authed ? 1 : 0}`,
  );
  return authed;
}

/** 建档转化 — onboarding 完成落库且请求带 src=share（spec B5 漏斗末段） */
export function logShareConvert(action: "create" | "update"): void {
  // eslint-disable-next-line no-console
  console.info(`[slip-share] convert action=${action}`);
}
```

- [ ] **Step 4: 跑测试确认通过**

Run: `pnpm vitest run lib/observability/share-metrics.test.ts`
Expected: 全 PASS（含既有 view 用例）

- [ ] **Step 5: Commit**

```bash
git add lib/observability/share-metrics.ts lib/observability/share-metrics.test.ts
git commit -m "feat(share): 埋点补齐漏斗后三段 — landing / cta / convert"
```

---

### Task 3: 承接页 `app/s/[n]/page.tsx`

**Files:**
- Create: `app/s/[n]/page.tsx`
- Test: `app/s/[n]/page.test.tsx`

**背景：** 未登录可看的签文页。middleware 对页面路由全放行（只拦 `/api/*`），不需要动 `PUBLIC_PREFIXES`。页面读 `searchParams` + `headers()` → dynamic 渲染（见计划头部澄清）。零 DB、零 LLM——只读 `SLIPS_V2` 内存常量。CTA 是 `<a href="/s/{n}/go?d={slug}">`（go 路由 Task 4 建，本 task 只管 href 正确）。

- [ ] **Step 1: 写失败测试**

```tsx
// app/s/[n]/page.test.tsx
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";

vi.mock("server-only", () => ({}));

// headers()：无 cookie（匿名访客视角）；单测里可换实现验证埋点跳过逻辑
const headersMock = vi.fn(async () => new Headers());
vi.mock("next/headers", () => ({ headers: () => headersMock() }));

// notFound()：抛哨兵错误以便断言（真实 next 行为也是 throw）
const NOT_FOUND = new Error("NEXT_NOT_FOUND");
vi.mock("next/navigation", () => ({
  notFound: vi.fn(() => {
    throw NOT_FOUND;
  }),
}));

const { default: SharedSlipPage, generateMetadata } = await import("./page");
const { getSlip } = await import("@/lib/divination/slips");

function props(n: string, d?: string) {
  return {
    params: Promise.resolve({ n }),
    searchParams: Promise.resolve({ d }),
  };
}

describe("/s/[n] 签文承接页", () => {
  let info: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    info = vi.spyOn(console, "info").mockImplementation(() => {});
    return () => info.mockRestore();
  });

  it("正常渲染：签号 / 等级 / 签题 / 签诗 / 当前维度解读 / CTA href", async () => {
    const slip = getSlip(7);
    render(await SharedSlipPage(props("7", "career")));

    expect(screen.getByText(`第 ${slip.number} 签`)).toBeInTheDocument();
    expect(screen.getByText(slip.level)).toBeInTheDocument();
    expect(screen.getByText(slip.title)).toBeInTheDocument();
    expect(screen.getByText(slip.poem)).toBeInTheDocument();
    expect(
      screen.getByText(slip.categoryReadings["事业学业"]),
    ).toBeInTheDocument();

    const cta = screen.getByRole("link", { name: /我也求一签/ });
    expect(cta).toHaveAttribute("href", "/s/7/go?d=career");
  });

  it("d 非法 → 降级综合运势（不 404）", async () => {
    const slip = getSlip(7);
    render(await SharedSlipPage(props("7", "bogus")));
    expect(
      screen.getByText(slip.categoryReadings["综合运势"]),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /我也求一签/ })).toHaveAttribute(
      "href",
      "/s/7/go?d=overall",
    );
  });

  it("n 越界 / 非数字 → notFound", async () => {
    await expect(SharedSlipPage(props("0"))).rejects.toThrow("NEXT_NOT_FOUND");
    await expect(SharedSlipPage(props("101"))).rejects.toThrow("NEXT_NOT_FOUND");
    await expect(SharedSlipPage(props("abc"))).rejects.toThrow("NEXT_NOT_FOUND");
  });

  it("匿名访问打 landing 埋点行", async () => {
    render(await SharedSlipPage(props("7", "career")));
    expect(info).toHaveBeenCalledWith("[slip-share] landing slip=7 d=career");
  });

  it("generateMetadata：标题含签号等级签题，og:image 指向签图 API", async () => {
    const slip = getSlip(7);
    const meta = await generateMetadata(props("7", "wealth"));
    expect(meta.title).toContain(`第 ${slip.number} 签`);
    expect(meta.title).toContain(slip.title);
    expect(meta.description).toBe(slip.poem);
    const og = meta.openGraph?.images;
    expect(JSON.stringify(og)).toContain(
      `/api/divination/slip-image/7?category=${encodeURIComponent("财运")}`,
    );
  });

  it("generateMetadata：非法 n 不炸，回退站名", async () => {
    const meta = await generateMetadata(props("999"));
    expect(meta.title).toBe("轻运 AI");
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `pnpm vitest run "app/s/[n]/page.test.tsx"`
Expected: FAIL — `Cannot find module './page'`

- [ ] **Step 3: 实现页面**

```tsx
// app/s/[n]/page.tsx
import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { getSlip, type SlipFull } from "@/lib/divination/slips";
import { dimOfSlug, slugOfDim } from "@/lib/divination/dim-slug";
import { logShareLandingView } from "@/lib/observability/share-metrics";
import { getEnv } from "@/lib/env";

/**
 * /s/[n]?d=<slug> — 分享签文承接页（spec B）
 *
 * 签图 QR 的落点。未登录可看（middleware 页面路由全放行），
 * 零 DB / 零 LLM：只读 SLIPS_V2 内存常量。CTA 分流收在 ./go 路由，
 * 本页不读登录态做内容分支（headers() 仅用于 landing 埋点判重）。
 */
export const runtime = "nodejs";

interface PageProps {
  params: Promise<{ n: string }>;
  searchParams: Promise<{ d?: string }>;
}

function parseSlipNumber(raw: string): number | null {
  if (!/^\d{1,3}$/.test(raw)) return null;
  const n = Number.parseInt(raw, 10);
  return n >= 1 && n <= 100 ? n : null;
}

function publicBase(): string {
  try {
    return getEnv().PUBLIC_BASE_URL;
  } catch {
    return ""; // env 异常时 og:image 退相对路径，页面本体不受影响
  }
}

export async function generateMetadata({
  params,
  searchParams,
}: PageProps): Promise<Metadata> {
  const n = parseSlipNumber((await params).n);
  if (n === null) return { title: "轻运 AI" };
  let slip: SlipFull;
  try {
    slip = getSlip(n);
  } catch {
    return { title: "轻运 AI" };
  }
  const dim = dimOfSlug((await searchParams).d);
  const title = `第 ${slip.number} 签 · ${slip.level} · ${slip.title} — 轻运 AI`;
  const image = `${publicBase()}/api/divination/slip-image/${slip.number}?category=${encodeURIComponent(dim)}`;
  return {
    title,
    description: slip.poem,
    openGraph: { title, description: slip.poem, images: [image] },
  };
}

export default async function SharedSlipPage({ params, searchParams }: PageProps) {
  const n = parseSlipNumber((await params).n);
  if (n === null) notFound();
  let slip: SlipFull;
  try {
    slip = getSlip(n);
  } catch {
    notFound();
  }
  const dim = dimOfSlug((await searchParams).d);
  const slug = slugOfDim(dim);

  const h = await headers();
  logShareLandingView({ slipNumber: n, dimSlug: slug, cookieHeader: h.get("cookie") });

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col items-center justify-center gap-6 px-6 py-12">
      <p className="text-sm tracking-widest text-[var(--color-ink-fade)]">
        朋友与你分享了一支签 · {dim}
      </p>

      <section className="w-full rounded-2xl border border-[rgba(160,130,195,0.4)] bg-[#F5EFE6] px-6 py-10 text-center text-[#3a2a4a] shadow-sm">
        <p className="text-lg">
          第 {slip.number} 签
          <span className="mx-2 inline-block h-1 w-1 rounded-full bg-current align-middle" />
          <span>{slip.level}</span>
        </p>
        <h1 className="mt-6 font-serif text-3xl">{slip.title}</h1>
        <div className="mx-auto my-6 h-px w-24 bg-[rgba(160,130,195,0.4)]" />
        <p className="text-base leading-8">{slip.poem}</p>
        <p className="mt-8 text-sm leading-7 text-[rgba(80,60,100,0.85)]">
          {slip.categoryReadings[dim]}
        </p>
      </section>

      <a
        href={`/s/${n}/go?d=${slug}`}
        className="w-full rounded-full bg-[var(--color-accent-plum)] px-8 py-3 text-center text-white"
      >
        我也求一签 →
      </a>
      <p className="text-xs text-[var(--color-ink-fade)]">
        轻运 AI · 每日一签 · 生辰定制解读
      </p>
    </main>
  );
}
```

注意：
- CTA 用原生 `<a>` 而非 `next/link` — 目标是 route handler（302），不是页面，client 端预取/软导航没有意义。
- 视觉 token（米黄 `#F5EFE6`、紫墨 `#3a2a4a`、淡紫描边）直接取自 `lib/canvas/slip-render.ts` 的签图配色，落地页与被扫的那张图观感一致。

- [ ] **Step 4: 跑测试确认通过**

Run: `pnpm vitest run "app/s/[n]/page.test.tsx"`
Expected: 6 passed

- [ ] **Step 5: Commit**

```bash
git add "app/s/[n]/page.tsx" "app/s/[n]/page.test.tsx"
git commit -m "feat(share): /s/[n] 签文承接页 — 未登录可看签文全文 + CTA + landing 埋点 + OG 卡片"
```

---

### Task 4: CTA 分流路由 `app/s/[n]/go/route.ts`

**Files:**
- Create: `app/s/[n]/go/route.ts`
- Test: `app/s/[n]/go/route.test.ts`

**背景：** 落地页 CTA 的落点。职责：① 记 cta 埋点（`logShareCta` 顺带返回登录态）；② 302 分流——有 session → `/chat?src=share`，无 → `/onboarding?src=share`。跳转目标是服务端固定集合，无 open-redirect 面（spec B4）。路径不在 `/api/` 下，middleware 天然放行。

- [ ] **Step 1: 写失败测试**

```ts
// app/s/[n]/go/route.test.ts
import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("server-only", () => ({}));

const { GET } = await import("./route");

function req(path: string, cookie?: string): Request {
  const headers = new Headers();
  if (cookie) headers.set("cookie", cookie);
  return new Request(`http://localhost:3000${path}`, { headers });
}

function ctx(n: string) {
  return { params: Promise.resolve({ n }) };
}

describe("/s/[n]/go — CTA 302 分流", () => {
  let info: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    info = vi.spyOn(console, "info").mockImplementation(() => {});
    return () => info.mockRestore();
  });

  it("无 session → 302 /onboarding?src=share", async () => {
    const r = await GET(req("/s/7/go?d=career"), ctx("7"));
    expect(r.status).toBe(302);
    expect(new URL(r.headers.get("location")!).pathname).toBe("/onboarding");
    expect(new URL(r.headers.get("location")!).searchParams.get("src")).toBe("share");
  });

  it("有 session → 302 /chat?src=share", async () => {
    const r = await GET(req("/s/7/go?d=career", "qy_uid=abc-123"), ctx("7"));
    expect(r.status).toBe(302);
    expect(new URL(r.headers.get("location")!).pathname).toBe("/chat");
  });

  it("记 cta 埋点（含 session 位）", async () => {
    await GET(req("/s/7/go?d=career"), ctx("7"));
    expect(info).toHaveBeenCalledWith("[slip-share] cta slip=7 d=career session=0");
  });

  it("d 非法 → 埋点降级 overall，仍正常分流", async () => {
    const r = await GET(req("/s/7/go?d=bogus"), ctx("7"));
    expect(r.status).toBe(302);
    expect(info).toHaveBeenCalledWith("[slip-share] cta slip=7 d=overall session=0");
  });

  it("n 非法 → 404", async () => {
    const r = await GET(req("/s/999/go"), ctx("999"));
    expect(r.status).toBe(404);
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `pnpm vitest run "app/s/[n]/go/route.test.ts"`
Expected: FAIL — `Cannot find module './route'`

- [ ] **Step 3: 实现**

```ts
// app/s/[n]/go/route.ts
import { NextResponse } from "next/server";
import { dimOfSlug, slugOfDim } from "@/lib/divination/dim-slug";
import { logShareCta } from "@/lib/observability/share-metrics";

/**
 * GET /s/[n]/go?d=<slug> — 落地页 CTA 的 302 分流（spec B4）
 *
 * 有 session → /chat?src=share（老用户直接去求签）
 * 无 session → /onboarding?src=share（新客先建档；apiFetch 401 拦截会弹登录）
 *
 * 跳转目标是服务端固定集合，不接受用户传入 URL — 无 open-redirect 面。
 * 埋点与分流共用一次 cookie 判定（logShareCta 返回登录态）。
 */
export const runtime = "nodejs";

export async function GET(
  req: Request,
  ctx: { params: Promise<{ n: string }> },
): Promise<Response> {
  const { n: rawN } = await ctx.params;
  const n = Number.parseInt(rawN, 10);
  if (!Number.isFinite(n) || n < 1 || n > 100) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }

  const url = new URL(req.url);
  // 非法 slug 降级 overall — 与落地页容错一致，保证漏斗两段的 d 字段同源可比
  const slug = slugOfDim(dimOfSlug(url.searchParams.get("d")));

  const authed = logShareCta({
    slipNumber: n,
    dimSlug: slug,
    cookieHeader: req.headers.get("cookie"),
  });

  const dest = authed ? "/chat?src=share" : "/onboarding?src=share";
  return NextResponse.redirect(new URL(dest, url.origin), 302);
}
```

- [ ] **Step 4: 跑测试确认通过**

Run: `pnpm vitest run "app/s/[n]/go/route.test.ts"`
Expected: 5 passed

- [ ] **Step 5: Commit**

```bash
git add "app/s/[n]/go/route.ts" "app/s/[n]/go/route.test.ts"
git commit -m "feat(share): /s/[n]/go CTA 302 分流 — 登录去 /chat、新客去 /onboarding + cta 埋点"
```

---

### Task 5: 签图 QR 改指落地页

**Files:**
- Modify: `app/api/divination/slip-image/[n]/route.ts:51-58`
- Modify: `lib/canvas/slip-render.test.ts:90-121`（QR 断言）
- Test: 现有两个测试文件

**背景：** 当前 QR 烧的是裸 `PUBLIC_BASE_URL`（首页 = 登录墙）。改成 `${base}/s/{n}?d={slug}`。维度缺省按"综合运势"（QR 必带 d 参数，落地页埋点的 d 字段不出现空值）。

- [ ] **Step 1: 改 route（`app/api/divination/slip-image/[n]/route.ts`）**

import 区加：

```ts
import { slugOfDim } from "@/lib/divination/dim-slug";
```

把 51-58 行的 shareUrl 块替换为：

```ts
  // 回流 QR 指向签文承接页 /s/{n}?d={slug}（spec B6）。base 用 deploy 稳定的
  // PUBLIC_BASE_URL（非请求 host，避免把易变 host 烧进 immutable 缓存图）。
  // env 读取失败则回退请求 origin，保证图片路由不因 env 问题 500。
  const landingPath = `/s/${slip.number}?d=${slugOfDim(category ?? "综合运势")}`;
  let shareUrl: string;
  try {
    shareUrl = `${getEnv().PUBLIC_BASE_URL}${landingPath}`;
  } catch {
    shareUrl = `${url.origin}${landingPath}`;
  }
```

- [ ] **Step 2: 更新 slip-render 测试的 QR URL 形态**

`lib/canvas/slip-render.test.ts` 90-121 行区域，把两处旧 URL 换成落地页形态（QR 内容变了图必变，断言逻辑不动）：

- `shareUrl: "http://192.144.226.27:3000"` → `shareUrl: "https://demo.aifuturex.com/s/7?d=overall"`
- 对比用的两个 URL 改成 `"https://demo.aifuturex.com/s/7?d=overall"` 与 `"https://demo.aifuturex.com/s/8?d=career"`

- [ ] **Step 3: 给 slip-image route 测试补 QR 指向断言**

查看 `app/api/divination/slip-image/[n]` 目录下有无 route 测试文件（Task 前置调研：该目录当前只有 route.ts，QR 相关断言全在 slip-render.test.ts）。为锁住「route 传给 renderer 的 shareUrl 形态」，新建 `app/api/divination/slip-image/[n]/route.test.ts`：

```ts
// app/api/divination/slip-image/[n]/route.test.ts
import { describe, it, expect, vi } from "vitest";

vi.mock("server-only", () => ({}));

const renderSpy = vi.fn(async () => Buffer.alloc(40_000));
vi.mock("@/lib/canvas/slip-render", () => ({
  renderSlipToBuffer: renderSpy,
}));

const { GET } = await import("./route");

function ctx(n: string) {
  return { params: Promise.resolve({ n }) };
}

describe("slip-image route — QR shareUrl 形态（spec B6）", () => {
  it("带 category → shareUrl = base + /s/{n}?d={slug}", async () => {
    await GET(
      new Request("http://localhost:3000/api/divination/slip-image/7?category=事业学业"),
      ctx("7"),
    );
    const input = renderSpy.mock.calls.at(-1)![0] as { shareUrl?: string };
    expect(input.shareUrl).toMatch(/\/s\/7\?d=career$/);
  });

  it("无 category → 缺省 overall", async () => {
    await GET(
      new Request("http://localhost:3000/api/divination/slip-image/7"),
      ctx("7"),
    );
    const input = renderSpy.mock.calls.at(-1)![0] as { shareUrl?: string };
    expect(input.shareUrl).toMatch(/\/s\/7\?d=overall$/);
  });
});
```

（mock 掉 renderer 后不再依赖 canvas/字体，测试轻快。`Buffer.alloc(40_000)` 满足路由无额外校验的返回路径。）

- [ ] **Step 4: 跑三个相关测试**

Run: `pnpm vitest run lib/canvas/slip-render.test.ts "app/api/divination/slip-image/[n]/route.test.ts"`
Expected: 全 PASS

- [ ] **Step 5: Commit**

```bash
git add app/api/divination/slip-image lib/canvas/slip-render.test.ts
git commit -m "feat(share): 签图 QR 改指 /s/{n}?d={slug} 承接页 — 不再落在首页登录墙"
```

---

### Task 6: middleware 旧 IP host 301

**Files:**
- Modify: `middleware.ts`
- Test: `middleware.test.ts`（追加用例）

**背景：** 已分发的旧签图 QR 烧的是 `http://101.32.221.117:3100`。对该 host 的请求 301 到域名同路径，把旧流量整体导过去；`/api/healthz` 豁免（容器内部探活走 `127.0.0.1:3000`，host 本就不命中，豁免是双保险 + 语义声明）。

- [ ] **Step 1: 写失败测试（追加到 middleware.test.ts）**

test helper `req()` 用 URL 推 host，需要一个能显式设 host 的变体。在文件的 `req()` 下方加：

```ts
function reqAtHost(host: string, path: string): NextRequest {
  const url = new URL(`http://${host}${path}`);
  return new NextRequest(url, { headers: new Headers({ host }) });
}
```

追加用例：

```ts
  // ===== 域名收口：旧 IP host 301（spec A3）=====

  it("旧 IP host → 301 到域名同路径（含 query）", () => {
    const r = middleware(reqAtHost("101.32.221.117:3100", "/s/7?d=career"));
    expect(r.status).toBe(301);
    expect(r.headers.get("location")).toBe(
      "https://demo.aifuturex.com/s/7?d=career",
    );
  });

  it("旧 IP host 的 /api/healthz 豁免 301（探活语义）", () => {
    const r = middleware(reqAtHost("101.32.221.117:3100", "/api/healthz"));
    expect(r.headers.get("x-middleware-next")).toBe("1");
  });

  it("域名 host 不重定向", () => {
    const r = middleware(reqAtHost("demo.aifuturex.com", "/s/7"));
    expect(r.headers.get("x-middleware-next")).toBe("1");
  });

  it("localhost（dev / 容器内部）不重定向", () => {
    const r = middleware(reqAtHost("localhost:3000", "/legal/privacy"));
    expect(r.headers.get("x-middleware-next")).toBe("1");
  });
```

- [ ] **Step 2: 跑测试确认失败**

Run: `pnpm vitest run middleware.test.ts`
Expected: 新增 4 条中前 1 条 FAIL（301 那条；其余 3 条本来就放行会先 PASS）

- [ ] **Step 3: 实现（middleware.ts）**

`PUBLIC_PREFIXES` 常量上方加：

```ts
/**
 * 域名收口（spec A3）：旧签图 QR 烧的是 IP 直连地址，301 整体导到域名。
 * /api/healthz 豁免 — 探活不该被重定向语义污染。
 * 常量而非 env：middleware 跑在 edge runtime，且这两个值变更频率 = 换机频率。
 */
const LEGACY_HOSTS = new Set(["101.32.221.117:3100"]);
const CANONICAL_ORIGIN = "https://demo.aifuturex.com";
```

`middleware()` 函数体开头（`const path` 之后、`isPublic` 之前）加：

```ts
  const host = req.headers.get("host");
  if (host && LEGACY_HOSTS.has(host) && !path.startsWith("/api/healthz")) {
    return NextResponse.redirect(
      `${CANONICAL_ORIGIN}${path}${req.nextUrl.search}`,
      301,
    );
  }
```

- [ ] **Step 4: 跑测试确认通过**

Run: `pnpm vitest run middleware.test.ts`
Expected: 全 PASS（原有 13 条 + 新 4 条）

- [ ] **Step 5: Commit**

```bash
git add middleware.ts middleware.test.ts
git commit -m "feat(deploy): 旧 IP host 301 到 demo.aifuturex.com — 已分发旧 QR 兜底（healthz 豁免）"
```

---

### Task 7: 建档转化埋点（src=share 透传）

**Files:**
- Modify: `app/onboarding/_components/Step3Confirm.tsx`（submit 内）
- Modify: `app/api/me/profiles/route.ts`（POST 成功路径）
- Modify: `app/api/me/profiles/[id]/route.ts`（PUT 成功路径）
- Test: `app/api/me/profiles/route.test.ts`（追加 2 条）

**背景：** 漏斗末段。go 路由把新客带到 `/onboarding?src=share`；wizard 三步全是 client state，URL 不变，所以 Step3Confirm 在 submit 时直接读 `window.location.search`，命中就把 `?src=share` 拼到 POST/PUT 的 URL 上；两个 route 成功落库后按 query 打 convert。不透传 GET 列表请求（那不是转化动作）。

- [ ] **Step 1: 写失败测试（追加到 `app/api/me/profiles/route.test.ts`）**

沿用该文件既有 mock（`requireUserId` / `createProfile` / `updateProfile` 已 vi.fn，`PROFILE_FIXTURE` 已有）。追加 describe：

```ts
describe("convert 埋点（spec B5 漏斗末段）", () => {
  it("POST ?src=share 成功 → 打 [slip-share] convert action=create", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    vi.mocked(requireUserId).mockResolvedValue(USER_ID);
    vi.mocked(createProfile).mockResolvedValue(PROFILE_FIXTURE);

    await POST(
      new Request("http://localhost:3000/api/me/profiles?src=share", {
        method: "POST",
        body: JSON.stringify({
          nickname: "测试",
          gender: "female",
          birth_date: "2000-08-08",
          birth_time: "08:00",
          birth_place: "上海",
        }),
      }),
    );
    expect(info).toHaveBeenCalledWith("[slip-share] convert action=create");
    info.mockRestore();
  });

  it("PUT ?src=share 成功 → convert action=update；不带 src 不打", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    vi.mocked(requireUserId).mockResolvedValue(USER_ID);
    vi.mocked(updateProfile).mockResolvedValue(PROFILE_FIXTURE);

    await PUT(
      new Request("http://localhost:3000/api/me/profiles/p-1?src=share", {
        method: "PUT",
        body: JSON.stringify({ nickname: "新名" }),
      }),
      { params: Promise.resolve({ id: "p-1" }) },
    );
    expect(info).toHaveBeenCalledWith("[slip-share] convert action=update");

    info.mockClear();
    await PUT(
      new Request("http://localhost:3000/api/me/profiles/p-1", {
        method: "PUT",
        body: JSON.stringify({ nickname: "又改" }),
      }),
      { params: Promise.resolve({ id: "p-1" }) },
    );
    expect(info).not.toHaveBeenCalledWith(
      expect.stringContaining("[slip-share] convert"),
    );
    info.mockRestore();
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `pnpm vitest run app/api/me/profiles/route.test.ts`
Expected: 新 2 条 FAIL（convert 行没打），既有用例 PASS

- [ ] **Step 3: 实现两个 route 的埋点**

`app/api/me/profiles/route.ts` — import 加 `import { logShareConvert } from "@/lib/observability/share-metrics";`，POST 里 `const created = await createProfile(...)` 之后、`return` 之前加：

```ts
    if (new URL(req.url).searchParams.get("src") === "share") {
      logShareConvert("create");
    }
```

`app/api/me/profiles/[id]/route.ts` — 同样 import，PUT 里 `const updated = await updateProfile(...)` 之后加：

```ts
    if (new URL(req.url).searchParams.get("src") === "share") {
      logShareConvert("update");
    }
```

- [ ] **Step 4: Step3Confirm 透传 src**

`app/onboarding/_components/Step3Confirm.tsx` 的 `submit()` 开头（`const patch` 之前）加：

```ts
      // 分享回流转化标记（spec B5）：/onboarding?src=share 三步 wizard 不改 URL，
      // 提交时读当前 location 透传给落库请求，服务端打 convert
      const shareSrc =
        typeof window !== "undefined" &&
        new URLSearchParams(window.location.search).get("src") === "share"
          ? "?src=share"
          : "";
```

两处提交 URL 改为：

- `apiFetch("/api/me/profiles", ...)` → `apiFetch(\`/api/me/profiles${shareSrc}\`, ...)`（POST 那处）
- `apiFetch(\`/api/me/profiles/${targetId}\`, ...)` → `apiFetch(\`/api/me/profiles/${targetId}${shareSrc}\`, ...)`（PUT 那处）

GET 列表那句**不改**。

- [ ] **Step 5: 跑测试确认通过 + 回归 onboarding 组件测试**

Run: `pnpm vitest run app/api/me/profiles/route.test.ts app/onboarding/_components/`
Expected: 全 PASS

- [ ] **Step 6: Commit**

```bash
git add app/onboarding/_components/Step3Confirm.tsx app/api/me/profiles/
git commit -m "feat(share): 建档转化埋点 — onboarding ?src=share 透传到落库请求，服务端打 convert"
```

---

### Task 8: e2e + 全量回归

**Files:**
- Create: `e2e/share-landing.spec.ts`

- [ ] **Step 1: 写 e2e**

```ts
// e2e/share-landing.spec.ts
import { test, expect } from "@playwright/test";

test("分享落地页：匿名可看签文，CTA 302 到 onboarding?src=share", async ({ page }) => {
  await page.goto("/s/7?d=career");
  await expect(page.getByText("第 7 签")).toBeVisible();
  await expect(page.getByRole("link", { name: /我也求一签/ })).toBeVisible();

  await page.getByRole("link", { name: /我也求一签/ }).click();
  await page.waitForURL(/\/onboarding\?src=share/);
});

test("非法签号 404", async ({ page }) => {
  const resp = await page.goto("/s/999");
  expect(resp?.status()).toBe(404);
});
```

- [ ] **Step 2: 跑 e2e**

Run: `pnpm exec playwright test e2e/share-landing.spec.ts`
Expected: 2 passed（playwright.config 的 webServer 会拉起 dev server）

- [ ] **Step 3: 全量回归**

⚠️ 全量 `pnpm test` 会清空 `dev.db`（本地登录态没了，跑完联调需重登）。

Run: `pnpm typecheck && pnpm test`
Expected: typecheck 0 error；vitest 全绿（baseline 241+ passed，本计划净增 ~20 条）。若出现与本改动无关的 flaky fail（TODOS.md 已记录测试隔离脆弱），重跑确认。

- [ ] **Step 4: Commit**

```bash
git add e2e/share-landing.spec.ts
git commit -m "test(share): e2e 分享落地页 — 匿名可看 + CTA 到 onboarding + 非法签号 404"
```

---

### Task 9: 文档收口

**Files:**
- Modify: `CLAUDE.md`（§2 表格 + 验证命令 + §3 坑 #2）
- Modify: `.env.prod.example`

- [ ] **Step 1: CLAUDE.md 更新**

§2 表格「公网」行改为：

```
| 公网 | https://demo.aifuturex.com（49.233.35.220 中转反代 → 本机 :3100；IP 直连已 301 到域名，仅 /api/healthz 豁免） |
```

「验证 API（外部）」代码块改为：

```bash
curl -sS https://demo.aifuturex.com/api/healthz
# IP 兜底（应 301）：curl -sSI http://101.32.221.117:3100/ | head -2
```

§3 坑 #2 改为：

```
2. **Cookie secure flag** 走 `lib/auth/cookie-flags.ts` 的 `shouldSecureCookie()`。2026-07 域名收口后 `.env.prod` 已删 `COOKIE_SECURE=false`（prod 默认 secure=true）。**IP 直连 http 下 cookie 种不上是预期行为**，用户访问一律走 https://demo.aifuturex.com。
```

- [ ] **Step 2: .env.prod.example 更新**

`PUBLIC_BASE_URL` 行改为：

```bash
# 分享签图 QR / OG 卡片的回流基址 — 必须是用户可达的公网 https 域名
PUBLIC_BASE_URL=https://demo.aifuturex.com
```

若 example 里有 `COOKIE_SECURE=false`，删除该行并留注释：

```bash
# COOKIE_SECURE 已随域名收口移除 — prod 默认 secure=true；仅 http 联调环境才需要设 false
```

- [ ] **Step 3: Commit**

```bash
git add CLAUDE.md .env.prod.example
git commit -m "docs(deploy): 域名收口 — 公网入口切 demo.aifuturex.com，COOKIE_SECURE 妥协移除"
```

---

### Task 10: 部署 + 线上验证（spec「部署顺序与验证」）

**前提：** Task 1-9 全绿已 commit。本 task 动生产，按序执行不可跳步。

- [ ] **Step 1: rsync 推代码（本地 occult repo 根）**

```bash
rsync -az --delete \
  -e "ssh -i /Users/edy/Downloads/renliang.pem" \
  --exclude '.git' --exclude 'node_modules' --exclude '.next' --exclude 'data' \
  --exclude '.env.local' --exclude '.env.prod' --exclude '.turbo' --exclude '.claude' \
  ./ ubuntu@101.32.221.117:~/occult/
```

- [ ] **Step 2: 服务器改 `.env.prod`（A1 + A2）**

```bash
ssh -i /Users/edy/Downloads/renliang.pem ubuntu@101.32.221.117 \
  "cd ~/occult && sed -i 's|^PUBLIC_BASE_URL=.*|PUBLIC_BASE_URL=https://demo.aifuturex.com|' .env.prod && sed -i '/^COOKIE_SECURE=/d' .env.prod && grep -E 'PUBLIC_BASE_URL|COOKIE_SECURE' .env.prod"
```

Expected: 只输出 `PUBLIC_BASE_URL=https://demo.aifuturex.com`（COOKIE_SECURE 行已删）。

- [ ] **Step 3: 重建（必须 --no-cache，CLAUDE.md 约定）+ env 防御（坑 #8）**

```bash
ssh -i /Users/edy/Downloads/renliang.pem ubuntu@101.32.221.117 \
  "cd ~/occult && docker compose build --no-cache && docker compose up -d && sleep 5 && docker compose exec qingyun env | grep -c -E '^(WECHAT_|AI_GATEWAY_|SESSION_)' && docker compose exec qingyun env | grep PUBLIC_BASE_URL && curl -sS http://127.0.0.1:3000/api/healthz"
```

Expected: 计数 ≥9；`PUBLIC_BASE_URL=https://demo.aifuturex.com`；healthz `{"ok":true,...}`。

- [ ] **Step 4: 外部验证（本地跑）**

```bash
# 1. 域名 healthz
curl -sS https://demo.aifuturex.com/api/healthz
# 2. 落地页可开（关键：验证中转机反代放行 /s/ 路径 — spec 风险①）
curl -sS -o /dev/null -w "%{http_code}\n" "https://demo.aifuturex.com/s/7?d=career"   # 期望 200
# 3. 非法签号
curl -sS -o /dev/null -w "%{http_code}\n" "https://demo.aifuturex.com/s/999"          # 期望 404
# 4. go 分流（无 cookie）
curl -sS -o /dev/null -w "%{http_code} %{redirect_url}\n" "https://demo.aifuturex.com/s/7/go?d=career"
#    期望 302 …/onboarding?src=share
# 5. 新签图 QR 指向（下载 PNG 扫码，或 grep 埋点行确认有 landing 流量）
curl -sS -o /tmp/slip7.png "https://demo.aifuturex.com/api/divination/slip-image/7?category=事业学业" && open /tmp/slip7.png
# 6. 旧 IP 301
curl -sSI "http://101.32.221.117:3100/s/7" | head -3    # 期望 301 + location: https://demo.aifuturex.com/s/7
```

**若第 2 条非 200**（中转机反代路径白名单，spec 风险①）：登上 49.233.35.220 检查 nginx 配置，`/s/` 需与 `/` 同样转发到 101.32.221.117:3100。该机不在本仓库掌控内，届时单独处理。

- [ ] **Step 5: 真机走通闭环 + 登录回归**

- 手机扫 `/tmp/slip7.png` 的 QR → 落地页 → 点「我也求一签」→ onboarding → 完成建档。
- 服务器 `docker compose logs qingyun | grep slip-share` 应出现 `landing` / `cta` / `convert` 三段。
- **secure cookie 回归**：域名下走一遍 OTP 登录（MOCK bypass），确认能登录、刷新不掉登录态。

- [ ] **Step 6: 收尾 commit（若 QA 中有微调）+ 勾掉本计划 checkbox**

---

## Self-Review 记录

- **Spec 覆盖**：A1/A2（Task 10 Step 2）、A3（Task 6）、B1（Task 1）、B2/B3（Task 3）、B4（Task 4）、B5（Task 2/3/4/7）、B6（Task 5）、测试段（各 task + Task 8）、部署验证段（Task 10）、文档（Task 9）。无缺口。
- **类型一致性**：`slugOfDim(dim: DivinationDim): DimSlug` / `dimOfSlug(slug): DivinationDim` 在 Task 3/4/5 的调用一致；`logShareCta` 返回 boolean 在 Task 4 使用一致；`SlipFull.categoryReadings[dim]` 与 `lib/divination/slips.ts:95` 的 `Record<DivinationDim, string>` 一致。
- **已知取舍**：landing 埋点在 dev 模式下同一页面可能因 RSC 双渲染打两行 — console 级读数可接受，不为此加去重。
