# 公众号每日日运文章跑批 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 每天 00:30 自动生成公众号日运文章（干支/宜忌/幸运属性 + AI 解读 + 卡片配图），白名单 admin 页一键复制交付人工群发。

**Architecture:** 激活 `lib/cron` stub 为 node-cron 真调度（+启动补跑），新增 `lib/mp/` 四模块生成管线（内容→HTML→卡片图→落库 `mp_articles`），`/admin/mp-daily` RSC 页读表展示。AI 失败降级 fallback 文案不空窗。

**Tech Stack:** node-cron（新依赖）、lunar-javascript（已有，取宜忌）、@napi-rs/canvas + qrcode（已有，卡片图）、drizzle + better-sqlite3。

**Spec:** `docs/superpowers/specs/2026-07-06-mp-daily-article-design.md`

**背景事实（实现者必读）：**
- `chat()`（`lib/ai/client.ts`）**永不 throw**：任何错误返回 `{ text: FALLBACK_TEXT, tokensUsed: 0 }`。判定降级用 `tokensUsed === 0`。非流式签名：`chat({ messages, systemPrompt, stream: false }) → Promise<{ text, tokensUsed }>`。
- `getDayPillar(date?: Date)`（`lib/bazi/today.ts`）→ `{ date: "yyyy-mm-dd", gan: Stem, zhi: Branch }`，UTC+8 安全。
- `computeAttributes(day: DayPillar)`（`lib/fortune/attributes.ts`）→ `{ color: {name,hex}, direction, hour: {branch,range}, number, flower, item, accessory, food }`。
- 宜忌：`lunar-javascript` 的 `Solar.fromYmd(y,m,d).getLunar().getDayYi()` / `.getDayJi()` → `string[]`。
- `requireUserId()`（`lib/auth/session.ts`）无 cookie 时 throw `UnauthenticatedError`，API route 里 catch 后回 401（参照 `app/api/me/profiles/route.ts:32-38`）。
- canvas 字体注册手法照抄 `lib/canvas/slip-render.ts`（`GlobalFonts.registerFromPath` + fallback stack + 画点代替 `·` 字形）。
- 迁移流程（照 0003 经验）：`pnpm db:generate --name add_mp_articles` 后**手工裁剪** SQL 至只含新表，journal/snapshot 保留；`lib/db/client.ts` 启动时自动 apply。
- 服务器部署见 `CLAUDE.md §2`（新机 140.143.168.131，`renliangbj.pem`，build 必须 `--no-cache`）。

**分支：** 在 main 上先 `git checkout -b feat/mp-daily-article`。

---

### Task 1: `mp_articles` 表 + 迁移 0004

**Files:**
- Modify: `lib/db/schema.ts`（`rateLimitEvents` 表定义之后，type exports 之前）
- Create: `db/migrations-sqlite/0004_add_mp_articles.sql`（drizzle 生成后裁剪）
- Test: `lib/db/schema.test.ts`（追加）

- [ ] **Step 1: 写失败测试**（`lib/db/schema.test.ts` 追加，参照文件内既有表测试写法）

```ts
import { mpArticles } from "./schema";

describe("mp_articles", () => {
  it("date 为主键，degraded 默认 0", () => {
    const db = getDb();
    db.insert(mpArticles).values({
      date: "2026-07-07",
      content_html: "<section>hi</section>",
      ai_text: "解读",
      card_image_path: "data/mp/2026-07-07.png",
    }).run();
    const [row] = db.select().from(mpArticles).where(eq(mpArticles.date, "2026-07-07")).all();
    expect(row.degraded).toBe(false);
    // date PK：重复插入应冲突
    expect(() =>
      db.insert(mpArticles).values({
        date: "2026-07-07", content_html: "x", ai_text: "y", card_image_path: "",
      }).run(),
    ).toThrow();
    db.delete(mpArticles).where(eq(mpArticles.date, "2026-07-07")).run();
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `pnpm vitest run lib/db/schema.test.ts`
Expected: FAIL —— `mpArticles` 未导出。

- [ ] **Step 3: schema 加表**（`lib/db/schema.ts`，`rateLimitEvents` 后）

```ts
// ---------- 16. mp_articles（公众号每日日运文章，spec 2026-07-06-mp-daily-article）----------
export const mpArticles = sqliteTable("mp_articles", {
  /** "yyyy-mm-dd"，唯一键 = 幂等键 */
  date: text("date").primaryKey(),
  content_html: text("content_html").notNull(),
  ai_text: text("ai_text").notNull(),
  /** AI 失败用了确定性 fallback 文案 */
  degraded: integer("degraded", { mode: "boolean" }).notNull().default(false),
  /** 空串 = 卡片图生成失败（不阻塞文章） */
  card_image_path: text("card_image_path").notNull(),
  /** 小红书笔记文案（title+body+tags 拼好的纯文本）；空串 = 未生成/失败（spec §9） */
  xhs_text: text("xhs_text").notNull().default(""),
  /** 小红书竖图 data/mp/{date}-xhs.png；空串 = 未生成/失败 */
  xhs_image_path: text("xhs_image_path").notNull().default(""),
  created_at: tsNow("created_at"),
});
```

并在文件底部 type exports 区追加：

```ts
export type MpArticle = typeof mpArticles.$inferSelect;
export type MpArticleInsert = typeof mpArticles.$inferInsert;
```

- [ ] **Step 4: 生成迁移并裁剪**

Run: `pnpm db:generate --name add_mp_articles`
生成的 `db/migrations-sqlite/0004_add_mp_articles.sql` **手工裁剪**至只剩：

```sql
CREATE TABLE `mp_articles` (
	`date` text PRIMARY KEY NOT NULL,
	`content_html` text NOT NULL,
	`ai_text` text NOT NULL,
	`degraded` integer DEFAULT false NOT NULL,
	`card_image_path` text NOT NULL,
	`xhs_text` text DEFAULT '' NOT NULL,
	`xhs_image_path` text DEFAULT '' NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP
);
```

核对 `meta/_journal.json` 增加 idx 4 条目、`meta/0004_snapshot.json` 存在。若生成 SQL 含其他表的 DDL 一律删除（0003 已建立基线，正常应只有新表）。

- [ ] **Step 5: 跑测试通过 + commit**

Run: `pnpm vitest run lib/db/schema.test.ts` → PASS

```bash
git add lib/db/schema.ts lib/db/schema.test.ts db/migrations-sqlite/
git commit -m "feat(mp): mp_articles 表 + 迁移 0004 — 公众号日运文章存储"
```

---

### Task 2: env `ADMIN_PHONES` + admin 白名单判定

**Files:**
- Modify: `lib/env.ts`（App 区块内加一行）
- Create: `lib/auth/admin.ts`
- Test: `lib/auth/admin.test.ts`

- [ ] **Step 1: 写失败测试** `lib/auth/admin.test.ts`

```ts
import { describe, expect, it } from "vitest";
import { isAdminPhone } from "./admin";

describe("isAdminPhone", () => {
  it("白名单内 → true", () => {
    expect(isAdminPhone("+8613800000001", "+8613800000001,+8613900000002")).toBe(true);
  });
  it("白名单外 → false", () => {
    expect(isAdminPhone("+8613700000000", "+8613800000001")).toBe(false);
  });
  it("空白名单 / null phone → false（默认全拒）", () => {
    expect(isAdminPhone("+8613800000001", "")).toBe(false);
    expect(isAdminPhone(null, "+8613800000001")).toBe(false);
  });
  it("白名单项带空格容错", () => {
    expect(isAdminPhone("+8613800000001", " +8613800000001 , +86139 ")).toBe(true);
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `pnpm vitest run lib/auth/admin.test.ts` → FAIL（模块不存在）

- [ ] **Step 3: 实现** `lib/auth/admin.ts`

```ts
import { getDb } from "@/lib/db/client";
import { users } from "@/lib/db/schema";
import { eq } from "drizzle-orm";

/**
 * admin 白名单判定（spec §4）：ADMIN_PHONES 逗号分隔 E.164。
 * 空白名单 = 全拒（dev 不配则 admin 功能整体隐身，不影响其他功能）。
 * 纯函数便于测试；env 读取放调用方。
 */
export function isAdminPhone(phone: string | null, adminPhones: string): boolean {
  if (!phone || !adminPhones.trim()) return false;
  return adminPhones.split(",").map((p) => p.trim()).filter(Boolean).includes(phone);
}

/** userId → 是否 admin（查 users.phone 对白名单）。查库失败按非 admin 处理。 */
export function isAdminUser(userId: string): boolean {
  try {
    const [row] = getDb().select({ phone: users.phone }).from(users)
      .where(eq(users.id, userId)).limit(1).all();
    return isAdminPhone(row?.phone ?? null, process.env.ADMIN_PHONES ?? "");
  } catch (e) {
    console.error("[mp-daily] isAdminUser 查库失败", e);
    return false;
  }
}
```

- [ ] **Step 4: env schema 加字段**（`lib/env.ts` App 区块，`SESSION_SECRET` 行后）

```ts
  /** admin 白名单：逗号分隔 E.164 手机号；空 = admin 功能全拒（spec mp-daily §5） */
  ADMIN_PHONES: z.string().default(""),
```

- [ ] **Step 5: 跑测试通过 + commit**

Run: `pnpm vitest run lib/auth/admin.test.ts lib/env.test.ts` → PASS

```bash
git add lib/auth/admin.ts lib/auth/admin.test.ts lib/env.ts
git commit -m "feat(mp): ADMIN_PHONES 白名单 + isAdminPhone/isAdminUser 判定"
```

---

### Task 3: 文章内容组装 `lib/mp/article-content.ts`

**Files:**
- Create: `lib/mp/article-content.ts`
- Test: `lib/mp/article-content.test.ts`

- [ ] **Step 1: 写失败测试**

```ts
import { describe, expect, it } from "vitest";
import { buildArticleContent, buildAiPrompt, FALLBACK_SECTIONS } from "./article-content";

describe("buildArticleContent", () => {
  const fakeAi = async () => ({ text: "今日事业宜稳。财运平顺。感情顺其自然。", tokensUsed: 42 });

  it("组装确定性数据 + AI 文案", async () => {
    const c = await buildArticleContent("2026-07-07", fakeAi);
    expect(c.date).toBe("2026-07-07");
    expect(c.ganzhi).toMatch(/^[甲乙丙丁戊己庚辛壬癸][子丑寅卯辰巳午未申酉戌亥]$/);
    expect(c.yi.length).toBeGreaterThan(0);
    expect(c.yi.length).toBeLessThanOrEqual(4);
    expect(c.ji.length).toBeLessThanOrEqual(4);
    expect(c.attributes.color.name).toBeTruthy();
    expect(c.aiText).toContain("事业");
    expect(c.degraded).toBe(false);
  });

  it("AI 返回 tokensUsed=0（内部 fallback）→ 确定性文案 + degraded", async () => {
    const failAi = async () => ({ text: "抱歉，AI 卡了一下。", tokensUsed: 0 });
    const c = await buildArticleContent("2026-07-07", failAi);
    expect(c.degraded).toBe(true);
    expect(c.aiText).toBe(FALLBACK_SECTIONS("2026-07-07", c.ganzhi));
  });

  it("AI 抛错 → 同样降级不抛出", async () => {
    const throwAi = async () => { throw new Error("boom"); };
    const c = await buildArticleContent("2026-07-07", throwAi);
    expect(c.degraded).toBe(true);
  });

  it("buildAiPrompt 含干支与宜忌上下文", () => {
    const p = buildAiPrompt({ date: "2026-07-07", ganzhi: "甲子", yi: ["祭祀"], ji: ["动土"] });
    expect(p).toContain("甲子");
    expect(p).toContain("祭祀");
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `pnpm vitest run lib/mp/article-content.test.ts` → FAIL（模块不存在）

- [ ] **Step 3: 实现** `lib/mp/article-content.ts`

```ts
import "server-only";
import { Solar } from "lunar-javascript";
import { getDayPillar } from "@/lib/bazi/today";
import { computeAttributes, type Attributes } from "@/lib/fortune/attributes";

/**
 * 公众号日运文章内容组装（spec mp-daily §2 ①②）
 *
 * AI 调用通过参数注入（AiFn）便于测试；生产传 () => chat({...}) 包装。
 * chat() 永不 throw 但 tokensUsed=0 表示内部 fallback（见 lib/ai/client.ts），
 * 两种失败（tokensUsed=0 / 注入函数抛错）都降级到确定性文案 + degraded=true。
 */

export type AiFn = () => Promise<{ text: string; tokensUsed: number }>;

export interface ArticleContent {
  date: string;
  ganzhi: string;
  yi: string[];
  ji: string[];
  attributes: Attributes;
  aiText: string;
  degraded: boolean;
}

const MAX_ALMANAC_ITEMS = 4;

export function buildAiPrompt(args: { date: string; ganzhi: string; yi: string[]; ji: string[] }): string {
  return [
    `今天是 ${args.date}，${args.ganzhi}日。黄历宜：${args.yi.join("、") || "无"}；忌：${args.ji.join("、") || "无"}。`,
    "请为公众号读者写一段 300-500 字的今日通用运势解读，分「事业」「财运」「感情」三个小段，",
    "口吻温和克制、给可执行的小建议，不要保证吉凶、不要迷信断言、不要提「AI」或「模型」。",
    "直接输出正文，不要标题、不要开场白。",
  ].join("");
}

/** AI 失败时的确定性兜底文案（永不空窗，spec §6） */
export function FALLBACK_SECTIONS(date: string, ganzhi: string): string {
  return [
    `${ganzhi}日，宜以平常心处事。`,
    "事业：按既定节奏推进手头事项，重要决定多留一晚再定。",
    "财运：适合盘点与记录，大额支出缓一缓。",
    "感情：少猜多问，直接的沟通胜过反复揣摩。",
  ].join("\n");
}

export async function buildArticleContent(date: string, ai: AiFn): Promise<ArticleContent> {
  const day = getDayPillar(new Date(`${date}T12:00:00+08:00`));
  const ganzhi = `${day.gan}${day.zhi}`;
  const [y, m, d] = date.split("-").map(Number);
  const lunar = Solar.fromYmd(y, m, d).getLunar();
  const yi = (lunar.getDayYi() as string[]).slice(0, MAX_ALMANAC_ITEMS);
  const ji = (lunar.getDayJi() as string[]).slice(0, MAX_ALMANAC_ITEMS);
  const attributes = computeAttributes(day);

  let aiText: string;
  let degraded: boolean;
  try {
    const r = await ai();
    if (r.tokensUsed > 0 && r.text.trim()) {
      aiText = r.text.trim();
      degraded = false;
    } else {
      aiText = FALLBACK_SECTIONS(date, ganzhi);
      degraded = true;
    }
  } catch (e) {
    console.error("[mp-daily] AI 解读失败，降级 fallback", e);
    aiText = FALLBACK_SECTIONS(date, ganzhi);
    degraded = true;
  }

  return { date, ganzhi, yi, ji, attributes, aiText, degraded };
}
```

注意：若 `lunar-javascript` 无类型声明导致 typecheck 报错，参照仓库内既有 `Solar` 用法（`lib/bazi/today.ts` 顶部 import）处理，不要自造 d.ts。

- [ ] **Step 4: 跑测试通过 + typecheck + commit**

Run: `pnpm vitest run lib/mp/article-content.test.ts && pnpm typecheck` → PASS

```bash
git add lib/mp/article-content.ts lib/mp/article-content.test.ts
git commit -m "feat(mp): 文章内容组装 — 干支/宜忌/属性 + AI 注入与降级"
```

---

### Task 4: 微信编辑器 HTML 渲染 `lib/mp/article-html.ts`

**Files:**
- Create: `lib/mp/article-html.ts`
- Test: `lib/mp/article-html.test.ts`

- [ ] **Step 1: 写失败测试**

```ts
import { describe, expect, it } from "vitest";
import { renderArticleHtml } from "./article-html";
import type { ArticleContent } from "./article-content";

const content: ArticleContent = {
  date: "2026-07-07",
  ganzhi: "甲子",
  yi: ["祭祀", "出行"],
  ji: ["动土"],
  attributes: {
    color: { name: "雾烟蓝", hex: "#A4B8E8" }, direction: "正北",
    hour: { branch: "申", range: "15:00-17:00" }, number: 6,
    flower: "白茉莉", item: "钥匙扣", accessory: "银饰", food: "汤面",
  },
  aiText: "事业：稳。\n财运：顺。\n感情：和。",
  degraded: false,
};

describe("renderArticleHtml", () => {
  const html = renderArticleHtml(content);
  it("全 inline-style，无 class 无外链资源", () => {
    expect(html).not.toMatch(/class=/);
    expect(html).not.toMatch(/<img/);
    expect(html).not.toMatch(/<link|<script/);
    expect(html).toMatch(/^<section style=/);
  });
  it("包含全部数据段", () => {
    for (const s of ["2026-07-07", "甲子", "祭祀", "动土", "雾烟蓝", "正北", "15:00-17:00", "事业"]) {
      expect(html).toContain(s);
    }
  });
  it("AI 文案换行转 <p> 段落", () => {
    expect(html).toContain("<p");
    expect(html).not.toContain("\n财运");
  });
  it("HTML 转义：aiText 里的尖括号不注入", () => {
    const evil = renderArticleHtml({ ...content, aiText: "<script>alert(1)</script>" });
    expect(evil).not.toContain("<script>");
    expect(evil).toContain("&lt;script&gt;");
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `pnpm vitest run lib/mp/article-html.test.ts` → FAIL

- [ ] **Step 3: 实现** `lib/mp/article-html.ts`

```ts
import type { ArticleContent } from "./article-content";

/**
 * 微信公众号编辑器可粘贴的文章 HTML（spec mp-daily §2 ④）
 *
 * 约束：编辑器只认 inline style；外链图片粘贴不进来（卡片图由人工在编辑器上传，
 * 文中放一行占位提示）。所有动态文本过 esc() 防注入 —— aiText 来自 LLM 输出。
 */

const C_INK = "#3a2a4a";
const C_MUTE = "#8a7a9a";
const C_BG = "#F5EFE6";

function esc(s: string): string {
  return s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function p(text: string, extra = ""): string {
  return `<p style="margin:0 0 12px;font-size:15px;line-height:1.9;color:${C_INK};${extra}">${text}</p>`;
}

function label(text: string): string {
  return `<p style="margin:20px 0 8px;font-size:14px;letter-spacing:2px;color:${C_MUTE};">◈ ${esc(text)}</p>`;
}

export function renderArticleHtml(c: ArticleContent): string {
  const a = c.attributes;
  const aiParas = c.aiText.split("\n").map((l) => l.trim()).filter(Boolean)
    .map((l) => p(esc(l))).join("");
  return [
    `<section style="padding:16px;background:${C_BG};">`,
    `<p style="margin:0 0 4px;text-align:center;font-size:22px;color:${C_INK};">${esc(c.date)} · ${esc(c.ganzhi)}日</p>`,
    `<p style="margin:0 0 16px;text-align:center;font-size:13px;color:${C_MUTE};">轻运 · 今日运势</p>`,
    label("今日宜忌"),
    p(`宜：${esc(c.yi.join("、") || "无")}`),
    p(`忌：${esc(c.ji.join("、") || "无")}`),
    label("今日幸运"),
    p(`幸运色 ${esc(a.color.name)} ｜ 幸运数字 ${a.number} ｜ 吉方 ${esc(a.direction)}`),
    p(`吉时 ${esc(a.hour.branch)}时（${esc(a.hour.range)}）｜ 开运物 ${esc(a.item)} ｜ 饰品 ${esc(a.accessory)}`),
    p(`幸运花 ${esc(a.flower)} ｜ 开运食 ${esc(a.food)}`),
    label("今日解读"),
    aiParas,
    `<p style="margin:24px 0 0;text-align:center;font-size:13px;color:${C_MUTE};">👇 点「阅读原文」测你的今日专属运势</p>`,
    `<p style="margin:8px 0 0;text-align:center;font-size:12px;color:${C_MUTE};">［此处上传今日运势卡片图］</p>`,
    `</section>`,
  ].join("");
}
```

- [ ] **Step 4: 跑测试通过 + commit**

Run: `pnpm vitest run lib/mp/article-html.test.ts` → PASS

```bash
git add lib/mp/article-html.ts lib/mp/article-html.test.ts
git commit -m "feat(mp): 微信编辑器友好的文章 HTML 渲染（inline-style + 转义）"
```

---

### Task 5: 日运卡片图 `lib/mp/card-image.ts`

**Files:**
- Create: `lib/mp/card-image.ts`
- Test: `lib/mp/card-image.test.ts`

- [ ] **Step 1: 写失败测试**

```ts
import { describe, expect, it } from "vitest";
import { renderMpCardToBuffer } from "./card-image";

describe("renderMpCardToBuffer", () => {
  it("产出 >30KB PNG（字形真的画进去了，防御 M0.8 同标准）", async () => {
    const buf = await renderMpCardToBuffer({
      date: "2026-07-07",
      ganzhi: "甲子",
      colorName: "雾烟蓝", colorHex: "#A4B8E8",
      direction: "正北", luckyNumber: 6,
      hourLabel: "申时 15:00-17:00",
      shareUrl: "https://demo.aifuturex.com?src=mp",
    });
    expect(buf.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a"); // PNG magic
    expect(buf.length).toBeGreaterThan(30_000);
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `pnpm vitest run lib/mp/card-image.test.ts` → FAIL

- [ ] **Step 3: 实现** `lib/mp/card-image.ts`

字体注册（`ensureFont`/`FONT_FALLBACK_STACK`）与 QR 手法**照抄** `lib/canvas/slip-render.ts`（该文件未导出这些内部函数，复制实现，勿改动原文件——两图风格独立演化）。

```ts
import "server-only";
import path from "node:path";
import fs from "node:fs";
import { createCanvas, loadImage, GlobalFonts } from "@napi-rs/canvas";
import QRCode from "qrcode";

export interface MpCardInput {
  date: string;
  ganzhi: string;
  colorName: string;
  colorHex: string;
  direction: string;
  luckyNumber: number;
  hourLabel: string;
  shareUrl: string;
}

const FONT_FAMILY = "Ma Shan Zheng";
const FONT_FALLBACK_STACK = `"${FONT_FAMILY}", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "WenQuanYi Zen Hei", "Noto Sans CJK SC", serif`;
let fontRegistered = false;
function ensureFont(): void {
  if (fontRegistered) return;
  const fontPath = path.join(process.cwd(), "public/fonts/MaShanZheng-Regular.ttf");
  if (fs.existsSync(fontPath)) {
    try { GlobalFonts.registerFromPath(fontPath, FONT_FAMILY); }
    catch (e) { console.warn("[mp-daily] 字体注册失败，回退 fallback stack", e); }
  } else {
    console.warn(`[mp-daily] 字体文件不存在 ${fontPath}，回退 fallback stack`);
  }
  fontRegistered = true;
}

/** 900×500 横版日运卡：日期干支 / 幸运三属性 / 右侧 QR + CTA（spec §2 ③） */
export async function renderMpCardToBuffer(input: MpCardInput): Promise<Buffer> {
  ensureFont();
  const W = 900, H = 500;
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext("2d");

  ctx.fillStyle = "#F5EFE6";
  ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = "rgba(160, 130, 195, 0.5)";
  ctx.lineWidth = 2;
  ctx.strokeRect(24, 24, W - 48, H - 48);

  ctx.fillStyle = "#3a2a4a";
  ctx.textAlign = "left";
  ctx.font = `52px ${FONT_FALLBACK_STACK}`;
  ctx.fillText(`${input.ganzhi}日`, 64, 120);
  ctx.font = `26px ${FONT_FALLBACK_STACK}`;
  ctx.fillStyle = "rgba(160, 130, 195, 0.95)";
  ctx.fillText(input.date, 64, 165);

  // 幸运色块 + 三行属性
  ctx.fillStyle = input.colorHex;
  ctx.beginPath();
  ctx.arc(80, 240, 14, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#3a2a4a";
  ctx.font = `30px ${FONT_FALLBACK_STACK}`;
  ctx.fillText(`幸运色  ${input.colorName}`, 110, 251);
  ctx.fillText(`幸运数字  ${input.luckyNumber}    吉方  ${input.direction}`, 64, 320);
  ctx.fillText(`吉时  ${input.hourLabel}`, 64, 385);

  // 右侧 QR + CTA
  const qrDataUrl = await QRCode.toDataURL(input.shareUrl, { width: 180, margin: 1 });
  const qrImg = await loadImage(qrDataUrl);
  ctx.drawImage(qrImg, W - 250, H - 280, 180, 180);
  ctx.font = `22px ${FONT_FALLBACK_STACK}`;
  ctx.fillStyle = "rgba(160, 130, 195, 0.95)";
  ctx.textAlign = "center";
  ctx.fillText("扫码测你的轻运", W - 160, H - 70);

  return canvas.toBuffer("image/png");
}
```

- [ ] **Step 4: 跑测试通过 + commit**

Run: `pnpm vitest run lib/mp/card-image.test.ts` → PASS

```bash
git add lib/mp/card-image.ts lib/mp/card-image.test.ts
git commit -m "feat(mp): 日运卡片图 canvas 渲染 — 横版 900x500 + QR 回流"
```

---

### Task 6: 生成编排 `lib/mp/generate.ts`

**Files:**
- Create: `lib/mp/generate.ts`
- Test: `lib/mp/generate.test.ts`

- [ ] **Step 1: 写失败测试**

DB 测试遵守仓库惯例：共享 dev.db、按自身 date 键精确清理（参照 `lib/ai/rate-limit-events` 测试的隔离方式）。

```ts
import { afterEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { mpArticles } from "@/lib/db/schema";
import { generateDailyArticle, ensureTodayArticle } from "./generate";

const TEST_DATE = "2031-01-15"; // 用遥远日期避免与真实跑批数据冲突

afterEach(() => {
  getDb().delete(mpArticles).where(eq(mpArticles.date, TEST_DATE)).run();
  vi.restoreAllMocks();
});

const okAi = async () => ({ text: "事业稳。财运顺。感情和。", tokensUsed: 10 });

describe("generateDailyArticle", () => {
  it("生成落库：content_html / ai_text / card_image_path 齐备", async () => {
    const r = await generateDailyArticle(TEST_DATE, { ai: okAi });
    expect(r.created).toBe(true);
    const [row] = getDb().select().from(mpArticles).where(eq(mpArticles.date, TEST_DATE)).all();
    expect(row.content_html).toContain("<section");
    expect(row.degraded).toBe(false);
    expect(row.card_image_path).toBe(`data/mp/${TEST_DATE}.png`);
  });

  it("幂等：已存在且非 force → 不重新生成（AI 不被调用）", async () => {
    await generateDailyArticle(TEST_DATE, { ai: okAi });
    const spy = vi.fn(okAi);
    const r = await generateDailyArticle(TEST_DATE, { ai: spy });
    expect(r.created).toBe(false);
    expect(spy).not.toHaveBeenCalled();
  });

  it("force=true → 覆盖重生成", async () => {
    await generateDailyArticle(TEST_DATE, { ai: okAi });
    const r = await generateDailyArticle(TEST_DATE, {
      ai: async () => ({ text: "新解读。", tokensUsed: 5 }), force: true,
    });
    expect(r.created).toBe(true);
    const [row] = getDb().select().from(mpArticles).where(eq(mpArticles.date, TEST_DATE)).all();
    expect(row.ai_text).toBe("新解读。");
  });

  it("卡片渲染失败 → 文章照常落库，card_image_path 空串", async () => {
    const r = await generateDailyArticle(TEST_DATE, {
      ai: okAi,
      renderCard: async () => { throw new Error("canvas boom"); },
    });
    expect(r.created).toBe(true);
    const [row] = getDb().select().from(mpArticles).where(eq(mpArticles.date, TEST_DATE)).all();
    expect(row.card_image_path).toBe("");
  });
});

describe("ensureTodayArticle", () => {
  it("缺行才生成（幂等复用 generateDailyArticle）", async () => {
    const spy = vi.fn(okAi);
    await ensureTodayArticle({ ai: spy, date: TEST_DATE });
    expect(spy).toHaveBeenCalledTimes(1);
    await ensureTodayArticle({ ai: spy, date: TEST_DATE });
    expect(spy).toHaveBeenCalledTimes(1);
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `pnpm vitest run lib/mp/generate.test.ts` → FAIL

- [ ] **Step 3: 实现** `lib/mp/generate.ts`

```ts
import "server-only";
import path from "node:path";
import fs from "node:fs/promises";
import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { mpArticles } from "@/lib/db/schema";
import { chat } from "@/lib/ai/client";
import { getDayPillar } from "@/lib/bazi/today";
import { buildArticleContent, buildAiPrompt, type AiFn } from "./article-content";
import { renderArticleHtml } from "./article-html";
import { renderMpCardToBuffer } from "./card-image";

/**
 * 公众号日运文章生成编排（spec mp-daily §2）
 *
 * 幂等：date 行已存在且非 force 直接短路（cron 与启动补跑撞车安全）。
 * 卡片图失败不阻塞文章（card_image_path=""，admin 页隐藏图片区）。
 * 系统级 LLM 调用，不记 rate_limit_events（那是用户配额表）。
 */

export interface GenerateOpts {
  force?: boolean;
  /** 测试注入；生产缺省用 chat() */
  ai?: AiFn;
  /** 测试注入；生产缺省用 renderMpCardToBuffer */
  renderCard?: typeof renderMpCardToBuffer;
}

export interface GenerateResult {
  created: boolean;
  degraded: boolean;
}

export async function generateDailyArticle(date: string, opts: GenerateOpts = {}): Promise<GenerateResult> {
  const t0 = Date.now();
  const db = getDb();

  const [existing] = db.select({ date: mpArticles.date, degraded: mpArticles.degraded })
    .from(mpArticles).where(eq(mpArticles.date, date)).limit(1).all();
  if (existing && !opts.force) return { created: false, degraded: existing.degraded };

  // AI 函数：注入优先；否则用带当日上下文的 prompt 包 chat()。
  // buildArticleContent 需要 AiFn，而 prompt 依赖宜忌 —— 让 content 模块自己
  // 暴露的 buildAiPrompt 在这里用轻量方式先取一次干支（getDayPillar 纯计算无 IO）。
  const day = getDayPillar(new Date(`${date}T12:00:00+08:00`));
  const ai: AiFn = opts.ai ?? (() => {
    // 宜忌在 buildArticleContent 里会再算一次（纯计算，成本可忽略），
    // 这里只需给 prompt 拼干支即可满足解读质量要求。
    const prompt = buildAiPrompt({ date, ganzhi: `${day.gan}${day.zhi}`, yi: [], ji: [] });
    return chat({ messages: [{ role: "user", content: prompt }], stream: false });
  });

  const content = await buildArticleContent(date, ai);
  const html = renderArticleHtml(content);

  let cardPath = "";
  try {
    const render = opts.renderCard ?? renderMpCardToBuffer;
    const buf = await render({
      date, ganzhi: content.ganzhi,
      colorName: content.attributes.color.name, colorHex: content.attributes.color.hex,
      direction: content.attributes.direction, luckyNumber: content.attributes.number,
      hourLabel: `${content.attributes.hour.branch}时 ${content.attributes.hour.range}`,
      shareUrl: `${process.env.PUBLIC_BASE_URL ?? "https://demo.aifuturex.com"}?src=mp`,
    });
    const rel = `data/mp/${date}.png`;
    const abs = path.join(process.cwd(), rel);
    await fs.mkdir(path.dirname(abs), { recursive: true });
    await fs.writeFile(abs, buf);
    cardPath = rel;
  } catch (e) {
    console.error("[mp-daily] 卡片图生成失败，文章照常落库", e);
  }

  db.insert(mpArticles).values({
    date, content_html: html, ai_text: content.aiText,
    degraded: content.degraded, card_image_path: cardPath,
  }).onConflictDoUpdate({
    target: mpArticles.date,
    set: {
      content_html: html, ai_text: content.aiText,
      degraded: content.degraded, card_image_path: cardPath,
    },
  }).run();

  console.info(`[mp-daily] generate date=${date} degraded=${content.degraded} force=${!!opts.force} ms=${Date.now() - t0}`);
  return { created: true, degraded: content.degraded };
}

/** 启动补跑（spec §2）：今日行缺失才生成。date 参数仅测试用。 */
export async function ensureTodayArticle(opts: GenerateOpts & { date?: string } = {}): Promise<void> {
  const date = opts.date ?? getDayPillar().date;
  const [row] = getDb().select({ date: mpArticles.date }).from(mpArticles)
    .where(eq(mpArticles.date, date)).limit(1).all();
  if (row) return;
  try {
    await generateDailyArticle(date, opts);
  } catch (e) {
    console.error("[mp-daily] 启动补跑失败（admin 页可手动重新生成）", e);
  }
}
```

（文件顶部 imports、`GenerateOpts`/`GenerateResult` 定义见本 Step 开头的代码块。）

- [ ] **Step 4: 跑测试通过 + commit**

Run: `pnpm vitest run lib/mp/generate.test.ts && pnpm typecheck` → PASS

```bash
git add lib/mp/generate.ts lib/mp/generate.test.ts
git commit -m "feat(mp): 生成编排 — 幂等/force/卡片失败不阻塞/启动补跑"
```

---

### Task 7: cron 激活（node-cron + cron_runs 记录 + instrumentation 注册）

**Files:**
- Modify: `lib/cron/index.ts`（M0 stub → 真调度）
- Create: `lib/cron/run-logger.ts`
- Modify: `instrumentation.ts`
- Test: `lib/cron/index.test.ts`（改造既有）、`lib/cron/run-logger.test.ts`

- [ ] **Step 1: 装依赖**

Run: `pnpm add node-cron && pnpm add -D @types/node-cron`

- [ ] **Step 2: 写失败测试** `lib/cron/run-logger.test.ts`

```ts
import { afterEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { cronRuns } from "@/lib/db/schema";
import { logCronRun } from "./run-logger";

const NAME = "test-job-run-logger";
afterEach(() => { getDb().delete(cronRuns).where(eq(cronRuns.task_name, NAME)).run(); });

describe("logCronRun", () => {
  it("成功任务记 success", async () => {
    await logCronRun(NAME, async () => {});
    const rows = getDb().select().from(cronRuns).where(eq(cronRuns.task_name, NAME)).all();
    expect(rows).toHaveLength(1);
    expect(rows[0].status).toBe("success");
    expect(rows[0].finished_at).toBeTruthy();
  });
  it("抛错任务记 failed + error，且不向外抛", async () => {
    await expect(logCronRun(NAME, async () => { throw new Error("boom"); })).resolves.toBeUndefined();
    const rows = getDb().select().from(cronRuns).where(eq(cronRuns.task_name, NAME)).all();
    expect(rows[0].status).toBe("failed");
    expect(rows[0].error).toContain("boom");
  });
});
```

`lib/cron/index.test.ts` 追加（保留既有 registerJob 重名 throw 等测试；startCron 的 M0 stub 断言改成下面的）：

```ts
import cron from "node-cron";
// ...既有 imports

it("startCron 按 expr 注册 node-cron 任务", () => {
  resetCron();
  const spy = vi.spyOn(cron, "schedule").mockReturnValue({ stop: vi.fn() } as never);
  registerJob({ name: "j1", expr: "30 0 * * *", task: async () => {} });
  startCron();
  expect(spy).toHaveBeenCalledTimes(1);
  expect(spy.mock.calls[0][0]).toBe("30 0 * * *");
  expect(spy.mock.calls[0][2]).toMatchObject({ timezone: "Asia/Shanghai" });
  spy.mockRestore();
});

it("startCron 幂等：二次调用不重复 schedule", () => {
  resetCron();
  const spy = vi.spyOn(cron, "schedule").mockReturnValue({ stop: vi.fn() } as never);
  registerJob({ name: "j1", expr: "* * * * *", task: async () => {} });
  startCron();
  startCron();
  expect(spy).toHaveBeenCalledTimes(1);
  spy.mockRestore();
});
```

- [ ] **Step 3: 跑测试确认失败**

Run: `pnpm vitest run lib/cron/` → FAIL（run-logger 不存在；schedule 未被调用）

- [ ] **Step 4: 实现** `lib/cron/run-logger.ts`

```ts
import { sql } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { cronRuns } from "@/lib/db/schema";

/**
 * cron 任务执行包装：cron_runs 表记 running→success/failed（spec §2，表 12 既有）。
 * 永不向外抛 —— cron 单次失败等下一窗口或人工介入，不崩进程。
 */
export async function logCronRun(name: string, task: () => Promise<void>): Promise<void> {
  const db = getDb();
  const id = crypto.randomUUID();
  try {
    db.insert(cronRuns).values({ id, task_name: name, status: "running" }).run();
  } catch (e) {
    console.error(`[cron] ${name} 写 running 记录失败`, e);
  }
  try {
    await task();
    db.update(cronRuns)
      .set({ status: "success", finished_at: sql`CURRENT_TIMESTAMP` })
      .where(sql`${cronRuns.id} = ${id}`).run();
  } catch (e) {
    console.error(`[cron] ${name} 执行失败`, e);
    try {
      db.update(cronRuns)
        .set({ status: "failed", finished_at: sql`CURRENT_TIMESTAMP`, error: e instanceof Error ? e.message : String(e) })
        .where(sql`${cronRuns.id} = ${id}`).run();
    } catch (e2) {
      console.error(`[cron] ${name} 写 failed 记录失败`, e2);
    }
  }
}
```

- [ ] **Step 5: 改造** `lib/cron/index.ts` 的 `startCron()`（registry/registerJob/listRegistered/resetCron 保持不变；文件头注释同步更新为已激活状态）

```ts
import cron from "node-cron";
import { logCronRun } from "./run-logger";

// ...registry 等既有代码不动...

/** 启动调度：node-cron 按 expr 触发，任务过 logCronRun 包装（cron_runs 落账 + 吞错）。 */
export function startCron(): void {
  if (started) return;
  started = true;
  if (registry.length === 0) return;
  const timezone = process.env.CRON_TZ ?? "Asia/Shanghai";
  for (const job of registry) {
    cron.schedule(job.expr, () => { void logCronRun(job.name, job.task); }, { timezone });
    console.info(`[cron] scheduled ${job.name} @ ${job.expr} (${timezone})`);
  }
}
```

注意 `resetCron()` 只重置 registry/started 标志，不 stop 已 schedule 的任务——测试里 schedule 被 mock，生产里 startCron 只会真跑一次，可接受；不要为此引入 task 句柄管理（YAGNI）。

- [ ] **Step 6: instrumentation 注册任务**（`instrumentation.ts` register() 内，startCron 调用前后）

```ts
  // mp-daily：公众号日运文章跑批（spec 2026-07-06-mp-daily-article）
  const { registerJob, startCron } = await import("@/lib/cron");
  const { generateDailyArticle, ensureTodayArticle } = await import("@/lib/mp/generate");
  const { getDayPillar } = await import("@/lib/bazi/today");
  registerJob({
    name: "mp-daily-article",
    expr: process.env.CRON_DAILY_FORTUNE ?? "30 0 * * *",
    task: async () => { await generateDailyArticle(getDayPillar().date); },
  });
  startCron();
  // 启动补跑：不 await，不阻塞启动（spec §2/§6）
  void ensureTodayArticle();
```

（替换原有的 `const { startCron } = await import("@/lib/cron"); startCron();` 两行。）

- [ ] **Step 7: 跑测试通过 + commit**

Run: `pnpm vitest run lib/cron/ && pnpm typecheck` → PASS

```bash
git add lib/cron/ instrumentation.ts package.json pnpm-lock.yaml
git commit -m "feat(cron): 激活 node-cron 调度 + cron_runs 落账 + mp-daily-article 注册与启动补跑"
```

---

### Task 8: admin API — regenerate + 卡片图读取

**Files:**
- Create: `app/api/admin/mp-daily/regenerate/route.ts`
- Create: `app/api/admin/mp-daily/card/[date]/route.ts`
- Test: `app/api/admin/mp-daily/regenerate/route.test.ts`、`app/api/admin/mp-daily/card/[date]/route.test.ts`

- [ ] **Step 1: 写失败测试** `regenerate/route.test.ts`

测试手法参照仓库既有 route 测试（mock `requireUserId` / `isAdminUser`）：

```ts
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/auth/session", () => ({
  requireUserId: vi.fn(),
  UnauthenticatedError: class extends Error {},
}));
vi.mock("@/lib/auth/admin", () => ({ isAdminUser: vi.fn() }));
vi.mock("@/lib/mp/generate", () => ({ generateDailyArticle: vi.fn() }));

import { POST } from "./route";
import { requireUserId, UnauthenticatedError } from "@/lib/auth/session";
import { isAdminUser } from "@/lib/auth/admin";
import { generateDailyArticle } from "@/lib/mp/generate";

afterEach(() => vi.clearAllMocks());

function req(body: unknown = {}): Request {
  return new Request("http://x/api/admin/mp-daily/regenerate", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("POST /api/admin/mp-daily/regenerate", () => {
  it("未登录 → 401", async () => {
    vi.mocked(requireUserId).mockRejectedValue(new UnauthenticatedError());
    expect((await POST(req())).status).toBe(401);
  });
  it("非白名单 → 404（掩护）", async () => {
    vi.mocked(requireUserId).mockResolvedValue("u1");
    vi.mocked(isAdminUser).mockReturnValue(false);
    expect((await POST(req())).status).toBe(404);
  });
  it("白名单 → force 重生成，回 degraded", async () => {
    vi.mocked(requireUserId).mockResolvedValue("u1");
    vi.mocked(isAdminUser).mockReturnValue(true);
    vi.mocked(generateDailyArticle).mockResolvedValue({ created: true, degraded: false });
    const r = await POST(req({ date: "2026-07-07" }));
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ ok: true, degraded: false });
    expect(generateDailyArticle).toHaveBeenCalledWith("2026-07-07", { force: true });
  });
  it("非法 date → 400", async () => {
    vi.mocked(requireUserId).mockResolvedValue("u1");
    vi.mocked(isAdminUser).mockReturnValue(true);
    expect((await POST(req({ date: "07/07" }))).status).toBe(400);
  });
});
```

`card/[date]/route.test.ts`：

```ts
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/auth/session", () => ({
  requireUserId: vi.fn(), UnauthenticatedError: class extends Error {},
}));
vi.mock("@/lib/auth/admin", () => ({ isAdminUser: vi.fn() }));

import { GET } from "./route";
import { requireUserId } from "@/lib/auth/session";
import { isAdminUser } from "@/lib/auth/admin";

afterEach(() => vi.clearAllMocks());

const ctx = (date: string) => ({ params: Promise.resolve({ date }) });
const req = new Request("http://x/api/admin/mp-daily/card/2026-07-07");

describe("GET /api/admin/mp-daily/card/[date]", () => {
  it("非白名单 → 404", async () => {
    vi.mocked(requireUserId).mockResolvedValue("u1");
    vi.mocked(isAdminUser).mockReturnValue(false);
    expect((await GET(req, ctx("2026-07-07"))).status).toBe(404);
  });
  it("路径穿越样式的 date → 400", async () => {
    vi.mocked(requireUserId).mockResolvedValue("u1");
    vi.mocked(isAdminUser).mockReturnValue(true);
    expect((await GET(req, ctx("../etc/passwd"))).status).toBe(400);
  });
  it("文件不存在 → 404", async () => {
    vi.mocked(requireUserId).mockResolvedValue("u1");
    vi.mocked(isAdminUser).mockReturnValue(true);
    expect((await GET(req, ctx("2031-12-31"))).status).toBe(404);
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `pnpm vitest run app/api/admin/` → FAIL

- [ ] **Step 3: 实现** `regenerate/route.ts`

```ts
import { NextResponse } from "next/server";
import { requireUserId, UnauthenticatedError } from "@/lib/auth/session";
import { isAdminUser } from "@/lib/auth/admin";
import { generateDailyArticle } from "@/lib/mp/generate";
import { getDayPillar } from "@/lib/bazi/today";

export const runtime = "nodejs";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** admin 手动重新生成当日/指定日文章（spec mp-daily §4）。非白名单 404 掩护。 */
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

  const r = await generateDailyArticle(date, { force: true });
  console.info(`[mp-daily] regenerate date=${date} degraded=${r.degraded}`);
  return NextResponse.json({ ok: true, degraded: r.degraded });
}
```

`card/[date]/route.ts`：

```ts
import path from "node:path";
import fs from "node:fs/promises";
import { NextResponse } from "next/server";
import { requireUserId, UnauthenticatedError } from "@/lib/auth/session";
import { isAdminUser } from "@/lib/auth/admin";

export const runtime = "nodejs";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** admin 读卡片图（spec §4）：不走 public 静态目录，白名单校验后读 data/mp/。 */
export async function GET(
  _req: Request,
  ctx: { params: Promise<{ date: string }> },
): Promise<Response> {
  let userId: string;
  try {
    userId = await requireUserId();
  } catch (e) {
    if (e instanceof UnauthenticatedError) return new NextResponse("unauthorized", { status: 401 });
    throw e;
  }
  if (!isAdminUser(userId)) return new NextResponse(null, { status: 404 });

  const { date } = await ctx.params;
  if (!DATE_RE.test(date)) return NextResponse.json({ error: "invalid date" }, { status: 400 });

  try {
    const buf = await fs.readFile(path.join(process.cwd(), "data/mp", `${date}.png`));
    return new NextResponse(new Uint8Array(buf), {
      headers: { "content-type": "image/png", "cache-control": "private, max-age=3600" },
    });
  } catch {
    return new NextResponse(null, { status: 404 });
  }
}
```

- [ ] **Step 4: 跑测试通过 + commit**

Run: `pnpm vitest run app/api/admin/ && pnpm typecheck` → PASS

```bash
git add app/api/admin/
git commit -m "feat(mp): admin API — regenerate(force) + 卡片图白名单读取"
```

---

### Task 9: admin 页 `/admin/mp-daily`

**Files:**
- Create: `app/admin/mp-daily/page.tsx`（RSC）
- Create: `app/admin/mp-daily/_components/CopyArticleButton.tsx`（client）
- Create: `app/admin/mp-daily/_components/RegenerateButton.tsx`（client）
- Test: `app/admin/mp-daily/page.test.tsx`

- [ ] **Step 1: 写失败测试** `page.test.tsx`（RSC 测试手法参照 `app/s/[n]/page` 的既有测试：直接 await 调用组件函数）

```ts
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/auth/session", () => ({ getCurrentUserId: vi.fn() }));
vi.mock("@/lib/auth/admin", () => ({ isAdminUser: vi.fn() }));
vi.mock("next/navigation", () => ({
  notFound: vi.fn(() => { throw new Error("NEXT_NOT_FOUND"); }),
  redirect: vi.fn((url: string) => { throw new Error(`NEXT_REDIRECT:${url}`); }),
}));

import Page from "./page";
import { getCurrentUserId } from "@/lib/auth/session";
import { isAdminUser } from "@/lib/auth/admin";

afterEach(() => vi.clearAllMocks());

describe("/admin/mp-daily", () => {
  it("未登录 → redirect 首页", async () => {
    vi.mocked(getCurrentUserId).mockResolvedValue(null);
    await expect(Page()).rejects.toThrow("NEXT_REDIRECT:/");
  });
  it("登录但非白名单 → notFound", async () => {
    vi.mocked(getCurrentUserId).mockResolvedValue("u1");
    vi.mocked(isAdminUser).mockReturnValue(false);
    await expect(Page()).rejects.toThrow("NEXT_NOT_FOUND");
  });
});
```

（白名单正向路径依赖 DB 行渲染，由 Task 6 的 generate 测试 + 手工 e2e 覆盖，页面测试只锁权限分支——这是权限最关键的回归面。）

- [ ] **Step 2: 跑测试确认失败**

Run: `pnpm vitest run app/admin/` → FAIL

- [ ] **Step 3: 实现** `page.tsx`

```tsx
import { desc } from "drizzle-orm";
import { notFound, redirect } from "next/navigation";
import { getCurrentUserId } from "@/lib/auth/session";
import { isAdminUser } from "@/lib/auth/admin";
import { getDb } from "@/lib/db/client";
import { mpArticles } from "@/lib/db/schema";
import { CopyArticleButton } from "./_components/CopyArticleButton";
import { RegenerateButton } from "./_components/RegenerateButton";

export const dynamic = "force-dynamic";

/**
 * 公众号日运文章交付页（spec mp-daily §4）
 * 权限：登录 + ADMIN_PHONES 白名单；非白名单 notFound() 掩护。
 */
export default async function MpDailyPage() {
  const userId = await getCurrentUserId();
  if (!userId) redirect("/");
  if (!isAdminUser(userId)) notFound();

  const rows = getDb().select().from(mpArticles)
    .orderBy(desc(mpArticles.date)).limit(7).all();
  const today = rows[0];

  return (
    <main style={{ maxWidth: 720, margin: "0 auto", padding: 16 }}>
      <h1 style={{ fontSize: 20, margin: "8px 0 4px" }}>公众号 · 每日文章</h1>
      <ol style={{ fontSize: 13, color: "#8a7a9a", paddingLeft: 18, margin: "4px 0 16px" }}>
        <li>点「复制全文」→ 公众号后台新建图文 → 粘贴</li>
        <li>下载卡片图，编辑器里上传为首图/封面</li>
        <li>「阅读原文」填 https://demo.aifuturex.com?src=mp → 群发</li>
      </ol>

      {!today ? (
        <p>今日文章尚未生成。<RegenerateButton /></p>
      ) : (
        <section>
          <div style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 8 }}>
            <strong>{today.date}</strong>
            {today.degraded ? (
              <span style={{ background: "#fef3cd", padding: "2px 8px", borderRadius: 4, fontSize: 12 }}>
                AI 解读降级为兜底文案，建议重新生成
              </span>
            ) : null}
            <CopyArticleButton html={today.content_html} />
            <RegenerateButton date={today.date} />
          </div>
          {today.card_image_path ? (
            <p>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={`/api/admin/mp-daily/card/${today.date}`} alt="日运卡片" style={{ maxWidth: "100%" }} />
              <a href={`/api/admin/mp-daily/card/${today.date}`} download={`${today.date}.png`}>下载卡片图</a>
            </p>
          ) : (
            <p style={{ color: "#8a7a9a", fontSize: 13 }}>卡片图生成失败，可点重新生成重试。</p>
          )}
          <div style={{ border: "1px solid #eee", borderRadius: 8, padding: 8 }}
            dangerouslySetInnerHTML={{ __html: today.content_html }} />
        </section>
      )}

      {rows.length > 1 ? (
        <section style={{ marginTop: 24 }}>
          <h2 style={{ fontSize: 15 }}>最近 7 天</h2>
          <ul>{rows.slice(1).map((r) => (
            <li key={r.date}>{r.date}{r.degraded ? " ⚠️" : ""}</li>
          ))}</ul>
        </section>
      ) : null}
    </main>
  );
}
```

（`dangerouslySetInnerHTML` 安全性：content_html 由 `renderArticleHtml` 生成，动态内容已全部 `esc()` 转义——Task 4 有注入测试锁。）

`_components/CopyArticleButton.tsx`：

```tsx
"use client";

import { useState } from "react";

/** 富文本复制：微信编辑器认 text/html 剪贴板（spec §4）。降级 execCommand。 */
export function CopyArticleButton({ html }: { html: string }) {
  const [copied, setCopied] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.write([
        new ClipboardItem({
          "text/html": new Blob([html], { type: "text/html" }),
          "text/plain": new Blob([html.replace(/<[^>]+>/g, "")], { type: "text/plain" }),
        }),
      ]);
    } catch {
      // 降级：临时节点 + execCommand（旧 Safari / 非安全上下文）
      const el = document.createElement("div");
      el.innerHTML = html;
      el.style.position = "fixed";
      el.style.left = "-9999px";
      document.body.appendChild(el);
      const range = document.createRange();
      range.selectNodeContents(el);
      const sel = window.getSelection();
      sel?.removeAllRanges();
      sel?.addRange(range);
      document.execCommand("copy");
      sel?.removeAllRanges();
      el.remove();
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }
  return <button onClick={copy} style={{ padding: "4px 12px" }}>{copied ? "已复制 ✓" : "复制全文"}</button>;
}
```

`_components/RegenerateButton.tsx`：

```tsx
"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

export function RegenerateButton({ date }: { date?: string }) {
  const [busy, setBusy] = useState(false);
  const router = useRouter();
  async function regen() {
    setBusy(true);
    try {
      const r = await fetch("/api/admin/mp-daily/regenerate", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(date ? { date } : {}),
      });
      if (!r.ok) alert(`重新生成失败：HTTP ${r.status}`);
      router.refresh();
    } catch {
      alert("重新生成失败：网络错误");
    } finally {
      setBusy(false);
    }
  }
  return <button onClick={regen} disabled={busy} style={{ padding: "4px 12px" }}>{busy ? "生成中…" : "重新生成"}</button>;
}
```

- [ ] **Step 4: 跑测试通过 + commit**

Run: `pnpm vitest run app/admin/ && pnpm typecheck` → PASS

```bash
git add app/admin/
git commit -m "feat(mp): /admin/mp-daily 交付页 — 白名单/复制全文/卡片下载/重新生成/7天历史"
```

---

### Task 10: `src=mp` convert 埋点放宽

**Files:**
- Modify: `lib/observability/share-metrics.ts:93`（`logShareConvert` 加 src 参数）
- Modify: `app/api/me/profiles/route.ts:61-62`、`app/api/me/profiles/[id]/route.ts:65-66`
- Modify: `app/onboarding/_components/Step3Confirm.tsx:63-66`（share 写死 → 白名单透传）
- Test: `lib/observability/share-metrics.test.ts`（追加）、`app/onboarding/_components/Step3Confirm.share-src.test.tsx`（既有 src 透传测试改造/追加）

- [ ] **Step 1: 写失败测试**（share-metrics.test.ts 追加）

```ts
it("logShareConvert 日志行带 src 渠道", () => {
  const spy = vi.spyOn(console, "info").mockImplementation(() => {});
  logShareConvert("create", "mp");
  expect(spy.mock.calls[0][0]).toContain("[slip-share] convert");
  expect(spy.mock.calls[0][0]).toContain("src=mp");
  expect(spy.mock.calls[0][0]).toContain("action=create");
  spy.mockRestore();
});
```

（先读 `lib/observability/share-metrics.ts` 现有 `logShareConvert` 的日志格式，断言格式与现状对齐，只新增 `src=` 字段。）

- [ ] **Step 2: 跑测试确认失败**

Run: `pnpm vitest run lib/observability/share-metrics.test.ts` → FAIL（参数不存在）

- [ ] **Step 3: 实现**

`share-metrics.ts`——`logShareConvert` 签名改为：

```ts
export function logShareConvert(action: "create" | "update", src: "share" | "mp" = "share"): void {
  // 现有实现的日志行追加 ` src=${src}`，其余不动
}
```

`app/api/me/profiles/route.ts` 61-62 行改为：

```ts
    const src = new URL(req.url).searchParams.get("src");
    if (src === "share" || src === "mp") {
      logShareConvert("create", src);
    }
```

`app/api/me/profiles/[id]/route.ts` 65-66 行同样处理（action 为 `"update"`）。

`Step3Confirm.tsx` 63-66 行的 share 写死判断改为白名单透传：

```ts
      const rawSrc = new URLSearchParams(window.location.search).get("src");
      const shareSrc = rawSrc === "share" || rawSrc === "mp" ? `?src=${rawSrc}` : "";
```

- [ ] **Step 4: 追加 Step3Confirm src=mp 用例**

打开既有的 Step3Confirm src 透传测试（分享回流 review 修复时加的），照 `src=share` 用例复制一个 `src=mp` 断言（POST URL 含 `?src=mp`）。

- [ ] **Step 5: 跑相关测试 + commit**

Run: `pnpm vitest run lib/observability/ app/onboarding/ app/api/me/` → PASS

```bash
git add lib/observability/ app/api/me/ app/onboarding/
git commit -m "feat(mp): convert 埋点放宽 src∈{share,mp} — 公众号导流分渠道归因"
```

---

### Task 11: 小红书笔记素材（拉新线，spec §9）

**Files:**
- Create: `lib/mp/xhs-content.ts`
- Modify: `lib/mp/card-image.ts`（追加竖版渲染函数）
- Modify: `lib/mp/generate.ts`（同批产出小红书素材）
- Modify: `app/api/admin/mp-daily/card/[date]/route.ts`（`?v=xhs` 变体）
- Modify: `app/admin/mp-daily/page.tsx`（小红书区块）
- Test: `lib/mp/xhs-content.test.ts`、`lib/mp/card-image.test.ts`（追加）、`lib/mp/generate.test.ts`（追加）

- [ ] **Step 1: 写失败测试** `lib/mp/xhs-content.test.ts`

```ts
import { describe, expect, it } from "vitest";
import { buildXhsNote } from "./xhs-content";
import type { ArticleContent } from "./article-content";

const content: ArticleContent = {
  date: "2026-07-07",
  ganzhi: "甲子",
  yi: ["祭祀"], ji: ["动土"],
  attributes: {
    color: { name: "雾烟蓝", hex: "#A4B8E8" }, direction: "正北",
    hour: { branch: "申", range: "15:00-17:00" }, number: 6,
    flower: "白茉莉", item: "钥匙扣", accessory: "银饰", food: "汤面",
  },
  aiText: "事业：稳步推进手头事项即可。\n财运：适合盘点与记录。\n感情：直接沟通胜过揣摩。",
  degraded: false,
};

describe("buildXhsNote", () => {
  const note = buildXhsNote(content);
  it("标题 ≤20 字且含日期要素", () => {
    expect(note.title.length).toBeLessThanOrEqual(20);
    expect(note.title).toContain("7.7");
  });
  it("正文含幸运属性与 AI 要点，无 HTML", () => {
    expect(note.body).toContain("雾烟蓝");
    expect(note.body).toContain("事业");
    expect(note.body).not.toMatch(/<[a-z]/);
  });
  it("话题标签固定组", () => {
    expect(note.tags).toContain("#今日运势");
    expect(note.tags).toContain("#每日黄历");
  });
  it("toPlainText 拼成一段可直接粘贴的文本（标题+正文+标签）", () => {
    const t = buildXhsNote(content).toPlainText();
    expect(t.startsWith(note.title)).toBe(true);
    expect(t).toContain("#今日运势");
  });
});
```

`card-image.test.ts` 追加：

```ts
it("小红书竖图 1242×1656 PNG > 30KB", async () => {
  const buf = await renderXhsCardToBuffer({
    date: "2026-07-07", ganzhi: "甲子",
    colorName: "雾烟蓝", colorHex: "#A4B8E8",
    direction: "正北", luckyNumber: 6,
    hourLabel: "申时 15:00-17:00",
  });
  expect(buf.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
  expect(buf.length).toBeGreaterThan(30_000);
});
```

`generate.test.ts` 追加：

```ts
it("同批产出小红书素材：xhs_text 与竖图路径落库", async () => {
  const r = await generateDailyArticle(TEST_DATE, { ai: okAi });
  expect(r.created).toBe(true);
  const [row] = getDb().select().from(mpArticles).where(eq(mpArticles.date, TEST_DATE)).all();
  expect(row.xhs_text).toContain("#今日运势");
  expect(row.xhs_image_path).toBe(`data/mp/${TEST_DATE}-xhs.png`);
});

it("小红书素材生成失败 → 不阻塞文章，字段空串", async () => {
  const r = await generateDailyArticle(TEST_DATE, {
    ai: okAi,
    renderXhsCard: async () => { throw new Error("boom"); },
  });
  expect(r.created).toBe(true);
  const [row] = getDb().select().from(mpArticles).where(eq(mpArticles.date, TEST_DATE)).all();
  expect(row.xhs_image_path).toBe("");
  expect(row.xhs_text).not.toBe(""); // 文案是纯函数不会失败，只有图会
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `pnpm vitest run lib/mp/` → FAIL（xhs-content 不存在等）

- [ ] **Step 3: 实现** `lib/mp/xhs-content.ts`

```ts
import type { ArticleContent } from "./article-content";

/**
 * 小红书日更笔记文案（spec §9，拉新线）
 * 纯函数、无 IO、永不失败。不放站外链接/QR —— 小红书审核严，
 * 导流靠主页简介与图上「轻运 · demo.aifuturex.com」文字水印。
 */

export interface XhsNote {
  title: string;
  body: string;
  tags: string;
  /** 标题+正文+标签拼成一段，admin 页一键复制直接粘贴 */
  toPlainText(): string;
}

const TAGS = "#今日运势 #每日黄历 #玄学日常 #幸运色";

export function buildXhsNote(c: ArticleContent): XhsNote {
  const [, m, d] = c.date.split("-").map(Number);
  const title = `${m}.${d}运势 | ${c.ganzhi}日🔮`;
  const a = c.attributes;
  // AI 文案去掉「事业：」式前缀里的换行冗余，保留每行要点
  const aiLines = c.aiText.split("\n").map((l) => l.trim()).filter(Boolean);
  const body = [
    `今日${c.ganzhi}，宜${c.yi.join("、") || "静养"}，忌${c.ji.join("、") || "冒进"}`,
    ``,
    `🎨 幸运色 ${a.color.name}`,
    `🔢 幸运数字 ${a.number} ｜ 🧭 吉方 ${a.direction}`,
    `⏰ 吉时 ${a.hour.branch}时（${a.hour.range}）`,
    ``,
    ...aiLines,
    ``,
    `你今天的幸运色对了吗？评论区聊聊👇`,
  ].join("\n");
  return {
    title, body, tags: TAGS,
    toPlainText() { return `${title}\n\n${body}\n\n${TAGS}`; },
  };
}
```

- [ ] **Step 4: 竖版渲染**（`lib/mp/card-image.ts` 追加，`MpCardInput` 去掉 shareUrl 的子集复用——新增独立 interface 避免破坏既有签名）

```ts
export type XhsCardInput = Omit<MpCardInput, "shareUrl">;

/** 1242×1656（3:4）小红书竖图：同风格放大排版，无 QR，底部文字水印（spec §9） */
export async function renderXhsCardToBuffer(input: XhsCardInput): Promise<Buffer> {
  ensureFont();
  const W = 1242, H = 1656;
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext("2d");

  ctx.fillStyle = "#F5EFE6";
  ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = "rgba(160, 130, 195, 0.5)";
  ctx.lineWidth = 3;
  ctx.strokeRect(48, 48, W - 96, H - 96);

  ctx.textAlign = "center";
  ctx.fillStyle = "rgba(160, 130, 195, 0.95)";
  ctx.font = `44px ${FONT_FALLBACK_STACK}`;
  ctx.fillText(input.date, W / 2, 220);
  ctx.fillStyle = "#3a2a4a";
  ctx.font = `120px ${FONT_FALLBACK_STACK}`;
  ctx.fillText(`${input.ganzhi}日`, W / 2, 420);

  // 幸运色大圆 + 属性三行
  ctx.fillStyle = input.colorHex;
  ctx.beginPath();
  ctx.arc(W / 2, 640, 56, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#3a2a4a";
  ctx.font = `56px ${FONT_FALLBACK_STACK}`;
  ctx.fillText(`幸运色 ${input.colorName}`, W / 2, 800);
  ctx.fillText(`幸运数字 ${input.luckyNumber} · 吉方 ${input.direction}`, W / 2, 900);
  ctx.fillText(`吉时 ${input.hourLabel}`, W / 2, 1000);

  ctx.font = `40px ${FONT_FALLBACK_STACK}`;
  ctx.fillStyle = "rgba(160, 130, 195, 0.95)";
  ctx.fillText("每日一签，测你的今日轻运", W / 2, 1440);
  ctx.font = `34px ${FONT_FALLBACK_STACK}`;
  ctx.fillText("轻运 · demo.aifuturex.com", W / 2, 1540);

  return canvas.toBuffer("image/png");
}
```

（分隔点 `·` 在 fallback stack 下由系统字体兜底，容器内若无兜底字体会成方块——与横版卡同款风险；实现时若测试环境可见方块，改用 Task 5 参考的 `drawDot` 画点手法。）

- [ ] **Step 5: generate 编排接入**（`lib/mp/generate.ts`）

`GenerateOpts` 加 `renderXhsCard?: typeof renderXhsCardToBuffer;`。在卡片图 try/catch 块之后追加：

```ts
  // 小红书素材（spec §9）：文案纯函数必成；竖图失败不阻塞
  const xhsText = buildXhsNote(content).toPlainText();
  let xhsPath = "";
  try {
    const renderXhs = opts.renderXhsCard ?? renderXhsCardToBuffer;
    const xbuf = await renderXhs({
      date, ganzhi: content.ganzhi,
      colorName: content.attributes.color.name, colorHex: content.attributes.color.hex,
      direction: content.attributes.direction, luckyNumber: content.attributes.number,
      hourLabel: `${content.attributes.hour.branch}时 ${content.attributes.hour.range}`,
    });
    const xrel = `data/mp/${date}-xhs.png`;
    await fs.writeFile(path.join(process.cwd(), xrel), xbuf);
    xhsPath = xrel;
  } catch (e) {
    console.error("[mp-daily] 小红书竖图生成失败，不阻塞", e);
  }
```

insert values / onConflict set 两处补 `xhs_text: xhsText, xhs_image_path: xhsPath`。注意 `fs.mkdir(recursive)` 在横版卡失败的分支里可能没执行过——把 mkdir 提到两个渲染块之前共用。

- [ ] **Step 6: card route 变体**（`card/[date]/route.ts`）

date 校验后：

```ts
  const variant = new URL(req.url).searchParams.get("v");
  const file = variant === "xhs" ? `${date}-xhs.png` : `${date}.png`;
```

`fs.readFile(path.join(process.cwd(), "data/mp", file))`。route 第一个参数从 `_req` 改名 `req`。测试追加一条：`?v=xhs` 且文件不存在 → 404（校验分支走通）。

- [ ] **Step 7: admin 页小红书区块**（`page.tsx` 文章 section 之后）

```tsx
      {today?.xhs_text ? (
        <section style={{ marginTop: 24 }}>
          <h2 style={{ fontSize: 15 }}>小红书素材</h2>
          <ol style={{ fontSize: 13, color: "#8a7a9a", paddingLeft: 18 }}>
            <li>复制文案 → 小红书发图文笔记粘贴（首行是标题）</li>
            <li>下载竖图作为笔记首图</li>
          </ol>
          <CopyTextButton text={today.xhs_text} />
          {today.xhs_image_path ? (
            <p>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={`/api/admin/mp-daily/card/${today.date}?v=xhs`} alt="小红书竖图" style={{ maxWidth: 320 }} />
              <a href={`/api/admin/mp-daily/card/${today.date}?v=xhs`} download={`${today.date}-xhs.png`}>下载竖图</a>
            </p>
          ) : (
            <p style={{ color: "#8a7a9a", fontSize: 13 }}>竖图生成失败，可点重新生成重试。</p>
          )}
          <pre style={{ whiteSpace: "pre-wrap", border: "1px solid #eee", borderRadius: 8, padding: 8, fontSize: 13 }}>{today.xhs_text}</pre>
        </section>
      ) : null}
```

新建 `_components/CopyTextButton.tsx`（纯文本复制，比富文本版简单）：

```tsx
"use client";

import { useState } from "react";

export function CopyTextButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  async function copy() {
    try { await navigator.clipboard.writeText(text); }
    catch {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.left = "-9999px";
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }
  return <button onClick={copy} style={{ padding: "4px 12px" }}>{copied ? "已复制 ✓" : "复制文案"}</button>;
}
```

- [ ] **Step 8: 跑测试通过 + commit**

Run: `pnpm vitest run lib/mp/ app/api/admin/ app/admin/ && pnpm typecheck` → PASS

```bash
git add lib/mp/ app/api/admin/ app/admin/
git commit -m "feat(mp): 小红书日更素材 — 笔记文案 + 3:4 竖图 + admin 交付区块"
```

---

### Task 12: env 模板 + 全量回归

**Files:**
- Modify: `.env.prod.example`

- [ ] **Step 1: env 模板追加**

```bash
# admin 白名单（公众号日运交付页 /admin/mp-daily）：逗号分隔 E.164
ADMIN_PHONES=+8613800000000
```

- [ ] **Step 2: 全量回归**

Run: `pnpm typecheck && pnpm test`
Expected: 0 type errors；全量 PASS（基线 1375+，新增 ~25）。若遇 flaky（TODOS.md 已知：dev.db 共享），重跑一次确认非本次引入。

- [ ] **Step 3: commit**

```bash
git add .env.prod.example
git commit -m "chore(mp): .env.prod.example 补 ADMIN_PHONES"
```

---

### Task 13（部署，人工/主会话执行）

不属于 subagent 任务，由主会话按 CLAUDE.md §2 执行：

1. merge `feat/mp-daily-article` → main
2. `.env.prod` 加 `ADMIN_PHONES=<用户真实手机号>`（先 ssh 确认 users 表里该账号 phone 的存储格式一致）
3. rsync + `docker compose build --no-cache && up -d`（新依赖 node-cron，必须全量构建）
4. 验证：容器日志 `[cron] scheduled mp-daily-article`；`[mp-daily] generate`（启动补跑）；白名单账号开 `/admin/mp-daily` 看到当日文章；非白名单账号 404；`docker compose exec qingyun env | grep ADMIN_PHONES` 非空
5. 次日复查：00:30 后 cron_runs 表有 `mp-daily-article` success 行
