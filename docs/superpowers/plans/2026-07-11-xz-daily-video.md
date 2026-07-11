# 明日星座运势榜视频线（xz-daily）Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 每晚 18:30-19:30 自动发布一条约 2 分钟的「明日十二星座运势榜」合集视频（快手+小红书），全链路自产：确定性排榜 → LLM 口播稿 → 豆包 TTS → MPT 合成 → 榜单封面 → SAU 分发。

**Architecture:** 作为第二内容线并行挂在现有 mp-daily 管线旁：新 `lib/xz/` 模块（attributes/script/cover-image/generate/publish）+ 两个新 cron（17:00 生成、18:30 发布）。MPT/SAU/钉钉/素材直链全部复用；MPT 侧打 volcano TTS 补丁（bind-mount，不重建镜像）。失败语义沿用「确定性兜底、任何环节失败不断更不阻塞」。

**Tech Stack:** Next.js 16 / drizzle+better-sqlite3 / node-cron / @napi-rs/canvas / MoneyPrinterTurbo(python 补丁) / 火山 openspeech TTS / ARK doubao-seedream（素材）

**Spec:** `docs/superpowers/specs/2026-07-11-xz-daily-video-design.md`

**执行约定**：每个 Task 内 TDD（先测后码），完成即 commit。运维类 Task（7/8/12/14）无单测，以命令输出为验收。服务器操作一律走 CLAUDE.md §2 的 SSH/rsync/nohup 口径。

---

### Task 1: DB — xz_daily 表 + mp_publishes.content 列

**Files:**
- Modify: `lib/db/schema.ts`（mpPublishes 定义处 + 文件尾类型导出）
- Create: `scripts/migrate-xz.mjs`（**T1 实施纠偏**：仓库实际有 drizzle 增量迁移链且 `lib/db/client.ts` 启动自动应用——主路径是生成 0008 迁移，脚本仅作已部署后的兜底，且**绝不可在部署前跑生产库**）

- [ ] **Step 1: schema.ts 加 xz_daily 表与 content 列**

在 `mpPublishes` 定义中加列，并把唯一索引改为三元（⚠️ 不改索引，今晚 xz 写 (明日, kuaishou) 会和明早日运线的同键行撞唯一约束）：

```ts
// mpPublishes 内新增列（status 行后）：
    /** 内容线：daily=日运视频线 / xz=星座榜线（spec 2026-07-11-xz-daily §5.1） */
    content: text("content").notNull().default("daily"),
// 索引改为：
  (t) => [uniqueIndex("idx_mp_publishes_date_platform_content").on(t.date, t.platform, t.content)],
```

在 mpPublishes 后新增表：

```ts
// ---------- 18. xz_daily（明日星座运势榜，spec 2026-07-11-xz-daily）----------
export const xzDaily = sqliteTable("xz_daily", {
  /** 目标日（=明天）yyyy-mm-dd */
  date: text("date").primaryKey(),
  /** 12 星座确定性参数 JSON（XzBoard 序列化） */
  indices_json: text("indices_json").notNull(),
  /** TOP3 星座名 JSON array */
  top3: text("top3").notNull(),
  script: text("script").notNull().default(""),
  degraded: integer("degraded", { mode: "boolean" }).notNull().default(false),
  video_path: text("video_path").notNull().default(""),
  created_at: tsNow("created_at"),
});
```

文件尾加类型导出：`export type XzDaily = typeof xzDaily.$inferSelect;`

- [ ] **Step 2: 写迁移脚本 scripts/migrate-xz.mjs**

```js
// 用法：node scripts/migrate-xz.mjs <db-path>；幂等（重复执行安全）
import Database from "better-sqlite3";
const db = new Database(process.argv[2] ?? "data/qingyun.db");
const cols = db.prepare("SELECT name FROM pragma_table_info('mp_publishes')").all().map((r) => r.name);
if (!cols.includes("content")) {
  db.exec("ALTER TABLE mp_publishes ADD COLUMN content TEXT NOT NULL DEFAULT 'daily'");
}
db.exec("DROP INDEX IF EXISTS idx_mp_publishes_date_platform");
db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_mp_publishes_date_platform_content ON mp_publishes(date, platform, content)");
db.exec(`CREATE TABLE IF NOT EXISTS xz_daily (
  date TEXT PRIMARY KEY, indices_json TEXT NOT NULL, top3 TEXT NOT NULL,
  script TEXT NOT NULL DEFAULT '', degraded INTEGER NOT NULL DEFAULT 0,
  video_path TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
)`);
console.log("migrate-xz done");
```

- [ ] **Step 3: 本地验证**

Run: `node scripts/migrate-xz.mjs data/qingyun.db && node scripts/migrate-xz.mjs data/qingyun.db`（跑两遍验幂等）
Expected: 两次都输出 `migrate-xz done`，无异常

- [ ] **Step 4: typecheck + 既有测试**

Run: `pnpm typecheck && pnpm vitest run lib/publish --reporter=dot`
Expected: 通过（content 列有 default，publish-daily 现有 insert 不受影响）

- [ ] **Step 5: Commit** `git add -A && git commit -m "feat(xz): xz_daily 表 + mp_publishes.content 列与三元唯一索引"`

---

### Task 2: lib/xz/attributes.ts — 确定性参数与排榜

**Files:**
- Create: `lib/xz/attributes.ts`
- Test: `lib/xz/attributes.test.ts`

轮转机制（自身即满足 spec 两条不变量）：epoch 日序 d，`TOP3 窗口 = {(d*3)%12, (d*3+1)%12, (d*3+2)%12}` 对应的星座——相邻两天窗口不相交（连续两天不重复进榜），每星座恰好每 4 天进榜一次（≤7 天必进）。窗口内 3 个按日期种子 PRNG 排名次，窗口外 9 个按 PRNG 排 4-12 名。

- [ ] **Step 1: 写失败测试**

```ts
import { describe, expect, it } from "vitest";
import { xzDailyBoard, SIGNS } from "./attributes";

describe("xzDailyBoard", () => {
  it("同日同结果，12 星座全覆盖且名次 1-12", () => {
    const a = xzDailyBoard("2026-07-12");
    expect(a).toEqual(xzDailyBoard("2026-07-12"));
    expect(a.signs.map((s) => s.sign).sort()).toEqual([...SIGNS].sort());
    expect(a.signs.map((s) => s.rank)).toEqual(Array.from({ length: 12 }, (_, i) => i + 1));
    expect(a.top3).toEqual(a.signs.slice(0, 3).map((s) => s.sign));
  });
  it("指数区间：TOP3 90-99，其余 60-89，降序", () => {
    const b = xzDailyBoard("2026-07-12");
    for (const s of b.signs) {
      if (s.rank <= 3) expect(s.index).toBeGreaterThanOrEqual(90);
      else { expect(s.index).toBeGreaterThanOrEqual(60); expect(s.index).toBeLessThan(90); }
    }
    const idx = b.signs.map((s) => s.index);
    expect([...idx].sort((x, y) => y - x)).toEqual(idx);
  });
  it("轮转不变量：连续两天 TOP3 不相交；任一星座 4 天内必进 TOP3", () => {
    const days = Array.from({ length: 30 }, (_, i) =>
      new Date(Date.UTC(2026, 6, 1 + i)).toISOString().slice(0, 10));
    for (let i = 1; i < days.length; i++) {
      const prev = new Set(xzDailyBoard(days[i - 1]).top3);
      for (const s of xzDailyBoard(days[i]).top3) expect(prev.has(s)).toBe(false);
    }
    for (const sign of SIGNS) {
      for (let i = 0; i + 4 <= days.length; i += 4) {
        const window = days.slice(i, i + 4).flatMap((d) => xzDailyBoard(d).top3);
        expect(window).toContain(sign);
      }
    }
  });
});
```

- [ ] **Step 2: 跑测试确认失败** — `pnpm vitest run lib/xz --reporter=dot` → FAIL（模块不存在）

- [ ] **Step 3: 实现**

```ts
import "server-only";

/** 明日星座运势榜确定性参数（spec 2026-07-11-xz-daily §2.1）。无外部数据源，date 种子可复现。 */

export const SIGNS = ["白羊座","金牛座","双子座","巨蟹座","狮子座","处女座","天秤座","天蝎座","射手座","摩羯座","水瓶座","双鱼座"] as const;
export type Sign = (typeof SIGNS)[number];

/** 幸运色复用日运五行色板的名称/色值（视觉一致），按 PRNG 取 */
const COLORS = [
  { name: "象牙白", hex: "#E8D4E8" }, { name: "新柳绿", hex: "#BFD9C2" },
  { name: "雾烟蓝", hex: "#A4B8E8" }, { name: "胭脂粉", hex: "#F0B8C8" }, { name: "杏沙黄", hex: "#E8C9A4" },
] as const;

export interface XzSignDay {
  sign: Sign; rank: number; index: number;
  color: { name: string; hex: string }; number: number;
}
export interface XzBoard { date: string; top3: Sign[]; signs: XzSignDay[] }

/** FNV-1a → mulberry32：字符串种子伪随机（同仓库无现成 util，自包含） */
function prng(seed: string): () => number {
  let h = 0x811c9dc5;
  for (let i = 0; i < seed.length; i++) { h ^= seed.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  let a = h >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function epochDay(date: string): number {
  return Math.floor(Date.parse(`${date}T12:00:00+08:00`) / 86_400_000);
}

export function xzDailyBoard(date: string): XzBoard {
  const d = epochDay(date);
  const windowIdx = [0, 1, 2].map((k) => (d * 3 + k) % 12);
  const inWindow = new Set(windowIdx);
  const rand = prng(`xz:${date}`);
  const scored = SIGNS.map((sign, i) => ({ sign, i, score: rand() }));
  const top = scored.filter((s) => inWindow.has(s.i)).sort((a, b) => b.score - a.score);
  const rest = scored.filter((s) => !inWindow.has(s.i)).sort((a, b) => b.score - a.score);
  const ordered = [...top, ...rest];
  const signs: XzSignDay[] = ordered.map((s, pos) => {
    const r = prng(`xz:${date}:${s.sign}`);
    return {
      sign: s.sign, rank: pos + 1,
      // TOP3: 99/94/90 起底减扰动；4-12 名 89→60 线性递减，保证严格降序
      index: pos < 3 ? 99 - pos * 4 - Math.floor(r() * 2) : 89 - (pos - 3) * 3 - Math.floor(r() * 2),
      color: COLORS[Math.floor(r() * COLORS.length)],
      number: Math.floor(r() * 10),
    };
  });
  return { date, top3: signs.slice(0, 3).map((s) => s.sign), signs };
}
```

- [ ] **Step 4: 跑测试通过** — `pnpm vitest run lib/xz --reporter=dot` → PASS
- [ ] **Step 5: Commit** `git add lib/xz && git commit -m "feat(xz): 日期种子确定性排榜（窗口轮转保证公平不变量）"`

---

### Task 3: lib/xz/script.ts — 口播稿 prompt 与模板稿

**Files:**
- Create: `lib/xz/script.ts`
- Test: `lib/xz/script.test.ts`

- [ ] **Step 1: 写失败测试**

```ts
import { describe, expect, it } from "vitest";
import { buildXzScriptPrompt, fallbackXzScript, buildXzScript } from "./script";
import { xzDailyBoard } from "./attributes";
import { __TEST__ } from "@/lib/ai/client";

const board = xzDailyBoard("2026-07-12");

describe("buildXzScriptPrompt", () => {
  it("含 12 星座全量、TOP3、结构与禁词要求、固定结尾", () => {
    const p = buildXzScriptPrompt(board);
    for (const s of board.signs) expect(p).toContain(s.sign);
    for (const kw of ["明天", "TOP3", "点个赞", "评论区", "关注问山，每晚", "380", "430", "禁止"]) {
      expect(p).toContain(kw);
    }
    expect(p).toContain("测算"); // 禁词清单出现在 prompt 里
  });
});

describe("fallbackXzScript", () => {
  it("模板稿 12 星座全覆盖、含固定结尾，长度 300-500", () => {
    const s = fallbackXzScript(board);
    for (const x of board.signs) expect(s).toContain(x.sign);
    expect(s).toContain("关注问山，每晚");
    expect(s.length).toBeGreaterThan(300);
    expect(s.length).toBeLessThan(500);
  });
});

describe("buildXzScript", () => {
  it("AI 正常用 AI 稿；fallback 文案/异常/空文本 → 模板稿 degraded", async () => {
    const ok = await buildXzScript(board, async () => ({ text: " 稿子 ", tokensUsed: 0 }));
    expect(ok).toEqual({ script: "稿子", degraded: false });
    const bad = await buildXzScript(board, async () => ({ text: __TEST__.FALLBACK_TEXT, tokensUsed: 9 }));
    expect(bad.degraded).toBe(true);
    expect(bad.script).toBe(fallbackXzScript(board));
  });
});
```

- [ ] **Step 2: 确认失败** — `pnpm vitest run lib/xz/script --reporter=dot` → FAIL

- [ ] **Step 3: 实现**

```ts
import "server-only";
import { isAiFallback } from "@/lib/ai/client";
import type { AiFn } from "@/lib/mp/article-content";
import type { XzBoard } from "./attributes";

/** 星座榜口播稿（spec 2026-07-11-xz-daily §2.2）。模式沿 lib/video/script.ts。 */

const ENDING = "关注问山，每晚这个点，提前看好你的明天。我们明晚见。";

function dateSpoken(date: string): string {
  const [, m, d] = date.split("-").map(Number);
  return `${m}月${d}号`;
}

export function buildXzScriptPrompt(board: XzBoard): string {
  const lines = board.signs.map((s) =>
    `第${s.rank}名 ${s.sign}：指数${s.index}，幸运色${s.color.name}，幸运数字${s.number}`);
  return [
    `根据下面的明日十二星座榜单，写一段 380-430 字的短视频口播稿，讲「明天（${dateSpoken(board.date)}）」的运势。`,
    `\n【榜单】\n${lines.join("\n")}\n`,
    `\n结构：悬念开场（"明天谁最旺？TOP3 里有没有你"，不超过 2 句）→ 点赞钩子 1 句（句式如「先点个赞，把明天的好运提前接住」）`,
    `→ 第 1-3 名各 2-3 句（报名次+指数+幸运色或数字+一条可执行建议）→ 第 4-12 名各 1 句短评（顺名次讲，禁止跳过任何星座）`,
    `→ 互动句 1 句（"你是什么座，评论区报到，看看你排第几"）→ 固定结尾「${ENDING}」。`,
    `\n要求：口语短句、温和克制、建议可执行；不保证吉凶、不迷信断言、不提「AI」或「模型」；`,
    `禁止「测算」「付费」「加微信」「私聊」「回签」等任何导流或一对一解读承诺；不要标题，直接输出正文。`,
  ].join("");
}

export function fallbackXzScript(board: XzBoard): string {
  const [a, b, c] = board.signs;
  const rest = board.signs.slice(3).map((s) => `第${s.rank}名，${s.sign}，指数${s.index}，平稳向前。`);
  return [
    `明天谁最旺？${dateSpoken(board.date)}星座榜来了，先点个赞，把明天的好运提前接住。`,
    `第一名，${a.sign}，指数${a.index}，幸运色${a.color.name}，大胆推进最重要的事。`,
    `第二名，${b.sign}，指数${b.index}，幸运数字${b.number}，贵人就在身边，多开口。`,
    `第三名，${c.sign}，指数${c.index}，顺势而为，别和好运对着干。`,
    ...rest,
    `你是什么座？评论区报到，看看你排第几。`,
    ENDING,
  ].join("");
}

export async function buildXzScript(
  board: XzBoard, ai: AiFn,
): Promise<{ script: string; degraded: boolean }> {
  try {
    const r = await ai();
    const text = r.text.trim();
    if (text && !isAiFallback(r.text)) return { script: text, degraded: false };
  } catch (e) {
    console.error("[xz] 口播稿 AI 失败，降级模板稿", e);
  }
  return { script: fallbackXzScript(board), degraded: true };
}
```

- [ ] **Step 4: 跑测试通过**；若模板稿长度断言失败按实际字数微调短评句式（不放宽断言区间）
- [ ] **Step 5: Commit** `git commit -am "feat(xz): 星座榜口播稿 prompt 与确定性模板稿"`

---

### Task 4: mpt-client 扩展 voice/bgm 参数

**Files:**
- Modify: `lib/video/mpt-client.ts`（submit 签名与 payload）
- Test: `lib/video/mpt-client.test.ts`

- [ ] **Step 1: 加失败测试（现有 describe 内新增）**

```ts
it("opts 覆盖 voice/bgm；缺省行为与日运线完全一致", async () => {
  const fetchFn = vi.fn().mockResolvedValue(jsonResp({ status: 200, data: { task_id: "t2" } }));
  const c = createMptClient(BASE, { fetchFn });
  await c.submit("稿", "明日星座榜", ["/MoneyPrinterTurbo/storage/local_videos/xingzuo-01.jpg"], {
    voiceName: "volcano:zh_male_wennuanahu_uranus_bigtts",
    bgmFile: "/MoneyPrinterTurbo/resource/songs/xingzuo/star-01.mp3",
    bgmVolume: 0.25,
  });
  const p = JSON.parse(vi.mocked(fetchFn).mock.calls[0][1]!.body as string);
  expect(p.voice_name).toBe("volcano:zh_male_wennuanahu_uranus_bigtts");
  expect(p.bgm_type).toBe("custom");
  expect(p.bgm_file).toBe("/MoneyPrinterTurbo/resource/songs/xingzuo/star-01.mp3");
  expect(p.bgm_volume).toBe(0.25);
});
```

- [ ] **Step 2: 确认失败**（submit 不接受第 4 参）

- [ ] **Step 3: 实现** — submit 加可选 opts，payload 相应改：

```ts
export interface MptSubmitOpts { voiceName?: string; bgmFile?: string; bgmVolume?: number }
// submit(script, subject, materials, opts: MptSubmitOpts = {})
        voice_name: opts.voiceName ?? "zh-CN-YunxiNeural-Male",
        bgm_type: opts.bgmFile ? "custom" : "random",
        ...(opts.bgmFile ? { bgm_file: opts.bgmFile } : {}),
        bgm_volume: opts.bgmVolume ?? 0.2,
```

⚠️ 实现时在服务器容器里核对一次 MPT 对 `bgm_type:"custom"` 的取值分支：
`docker exec moneyprinterturbo-api grep -n "bgm_type" /MoneyPrinterTurbo/app/services/*.py /MoneyPrinterTurbo/app/utils/*.py` — 若上游用的是别的枚举（如空串+bgm_file），按上游改这里的映射并同步测试断言。

- [ ] **Step 4: 全模块测试通过** — `pnpm vitest run lib/video --reporter=dot`（既有断言不许动：缺省 payload 必须原样）
- [ ] **Step 5: Commit** `git commit -am "feat(video): mpt-client 支持 voice/bgm 覆盖（星座线用，日运缺省不变）"`

---

### Task 5: 豆包 TTS 冒烟验证（阻塞探路，先于 MPT 补丁）

**Files:**
- Create: `scripts/smoke-volc-tts.mjs`

- [ ] **Step 1: 写冒烟脚本**

```js
// 用法：VOLC_TTS_APPID=xxx VOLC_TTS_TOKEN=xxx node scripts/smoke-volc-tts.mjs
// 验证：鉴权是否可用、音色是否开通、是否返回字级时间戳
import { randomUUID } from "node:crypto";
import fs from "node:fs";
const body = {
  app: { appid: process.env.VOLC_TTS_APPID ?? "", token: process.env.VOLC_TTS_TOKEN ?? "", cluster: "volcano_tts" },
  user: { uid: "wenshan-smoke" },
  audio: { voice_type: "zh_male_wennuanahu_uranus_bigtts", encoding: "mp3", speed_ratio: 1.0 },
  request: { reqid: randomUUID(), text: "明天谁最旺，星座榜马上揭晓。", text_type: "plain", operation: "query", with_timestamp: 1 },
};
const r = await fetch("https://openspeech.bytedance.com/api/v1/tts", {
  method: "POST",
  headers: { "content-type": "application/json", Authorization: `Bearer;${process.env.VOLC_TTS_TOKEN}` },
  body: JSON.stringify(body),
});
const j = await r.json();
console.log("code:", j.code, "message:", j.message ?? j.Message);
if (j.data) {
  fs.writeFileSync("/tmp/volc-smoke.mp3", Buffer.from(j.data, "base64"));
  console.log("audio bytes:", Buffer.from(j.data, "base64").length, "→ /tmp/volc-smoke.mp3");
  console.log("timestamp frontend:", JSON.stringify(j.addition ?? {}).slice(0, 300));
}
```

- [ ] **Step 2: 用用户提供的 key 跑**

Run: `VOLC_TTS_TOKEN=<用户 key> VOLC_TTS_APPID= node scripts/smoke-volc-tts.mjs`
Expected 三种结局，据实走分支：
1. `code: 3000` + 音频 → key 直接可用，记录 appid 留空可行
2. 报 appid 无效/鉴权失败 → **停下来问用户**去火山「语音技术」控制台拿 appid+access token（spec §8 待办 1）
3. 报音色未开通 → **停下来问用户**开通音色（spec §8 待办 2）

- [ ] **Step 3: 听一遍产物**（`open /tmp/volc-smoke.mp3`）确认是"温暖阿虎"音色
- [ ] **Step 4: Commit** `git add scripts/smoke-volc-tts.mjs && git commit -m "chore(xz): 豆包 TTS 冒烟脚本"`

---

### Task 6: MPT volcano TTS 补丁（bind-mount）

**Files:**
- Create: 本地 `~/Desktop/workspace/MoneyPrinterTurbo-patches/voice.py`（从容器原版复制后修改；服务器同步到 `~/MoneyPrinterTurbo/patches/voice.py`）
- Modify: 服务器 `~/MoneyPrinterTurbo/docker-compose.prod.yml`（volumes 加挂载）

- [ ] **Step 1: 取上游原版**

```bash
ssh -i /Users/edy/Downloads/renliangbj.pem ubuntu@140.143.168.131 \
  'docker cp moneyprinterturbo-api:/MoneyPrinterTurbo/app/services/voice.py /tmp/voice.py'
scp -i /Users/edy/Downloads/renliangbj.pem ubuntu@140.143.168.131:/tmp/voice.py ~/Desktop/workspace/MoneyPrinterTurbo-patches/voice.py
```

- [ ] **Step 2: 打补丁** — 在文件顶部 import 区后加 volcano 实现，并在 `tts(...)` 入口函数最前面加分流（读原文件确认入口函数名与 SubMaker 结构后照此模式落）：

```python
# ===== volcano bigtts patch (wenshan 2026-07-11) =====
import base64, uuid, requests as _volc_requests

def _volc_cfg():
    from app.config import config
    tts = config.app.get("volcano_tts", {})
    return tts.get("appid", ""), tts.get("token", "")

def is_volcano_voice(voice_name: str) -> bool:
    return str(voice_name or "").startswith("volcano:")

def volcano_tts(text: str, voice_name: str, voice_rate: float, voice_file: str):
    """合成音频落 voice_file；返回 (ok, timestamps)。任何异常返回 (False, None) 由调用方回落 edge。"""
    appid, token = _volc_cfg()
    try:
        body = {
            "app": {"appid": appid, "token": token, "cluster": "volcano_tts"},
            "user": {"uid": "wenshan"},
            "audio": {"voice_type": voice_name.split(":", 1)[1], "encoding": "mp3", "speed_ratio": voice_rate},
            "request": {"reqid": str(uuid.uuid4()), "text": text, "text_type": "plain",
                        "operation": "query", "with_timestamp": 1},
        }
        r = _volc_requests.post("https://openspeech.bytedance.com/api/v1/tts",
                                json=body, headers={"Authorization": f"Bearer;{token}"}, timeout=120)
        j = r.json()
        if j.get("code") != 3000 or not j.get("data"):
            logger.error(f"volcano tts failed: {j.get('code')} {j.get('message')}")
            return False, None
        with open(voice_file, "wb") as f:
            f.write(base64.b64decode(j["data"]))
        return True, j.get("addition")
    except Exception as e:
        logger.error(f"volcano tts exception: {e}")
        return False, None
# ===== end patch =====
```

分流原则（在上游 `tts()`/`azure_tts_v1` 入口处）：`is_volcano_voice(voice_name)` 为真 → 走 `volcano_tts`；成功且有时间戳 → 转上游字幕结构；成功无时间戳 → 交给上游「按标点+时长比例」路径（上游 `utils` 已有该逻辑，实现时确认函数名）；失败 → 把 voice_name 换成 `zh-CN-YunxiNeural-Male` 走原 edge 分支（**不落 whisper**）。

- [ ] **Step 3: config.toml 加凭据 + compose 挂载**

```toml
# ~/MoneyPrinterTurbo/config.toml 追加
[app.volcano_tts]
appid = "<冒烟验证得到的 appid，可空>"
token = "<用户 key>"
```

compose `api` 服务 volumes 加：`- ./patches/voice.py:/MoneyPrinterTurbo/app/services/voice.py:ro`
然后 `docker compose -f docker-compose.prod.yml up -d` 重建。

- [ ] **Step 4: 容器冒烟** — 用 MPT API 直发一个 3 句话小任务（`voice_name: "volcano:zh_male_wennuanahu_uranus_bigtts"`、任一 xingzuo 素材），确认：音频是阿虎音色、srt 有非零时间轴、任务 SUCCESS。再故意把 token 改错跑一次，确认回落 edge 仍 SUCCESS（改回）。
- [ ] **Step 5: 补丁文件进版本管理** — 本地 patches 目录 `git init` 或纳入 occult 仓库 `ops/mpt-patches/voice.py`（推荐后者，便于追溯）：`git add ops/mpt-patches && git commit -m "feat(xz): MPT volcano TTS 补丁（挂载式，含 edge 回落）"`

---

### Task 7: 星座素材生成（一次性运维）

**Files:**
- Create: `scripts/gen-xz-materials.mjs`

- [ ] **Step 1: 写生成脚本**（ARK images API，模型 doubao-seedream；key 用 `.env.local` 的 `AI_GATEWAY_API_KEY`）

```js
// 用法：node --env-file=.env.local scripts/gen-xz-materials.mjs
import fs from "node:fs";
const SIGNS = ["白羊座","金牛座","双子座","巨蟹座","狮子座","处女座","天秤座","天蝎座","射手座","摩羯座","水瓶座","双鱼座"];
const STYLE = "深蓝夜空背景，金色星座连线与星点，中国水墨笔触晕染，竖构图，神秘而温暖，无文字";
const prompts = [
  ...SIGNS.map((s) => `${s}星座主题插画，${s}的象征形象与星座连线，${STYLE}`),
  ...Array.from({ length: 8 }, (_, i) => `星空氛围图第${i + 1}幅，银河/星云/流星/月相元素，${STYLE}`),
];
fs.mkdirSync("/tmp/xz-materials", { recursive: true });
for (let i = 0; i < prompts.length; i++) {
  const r = await fetch(`${process.env.AI_GATEWAY_BASE_URL}/images/generations`, {
    method: "POST",
    headers: { "content-type": "application/json", Authorization: `Bearer ${process.env.AI_GATEWAY_API_KEY}` },
    body: JSON.stringify({ model: "doubao-seedream-3-0-t2i-250415", prompt: prompts[i], size: "1024x1024", response_format: "url" }),
  });
  const j = await r.json();
  const url = j.data?.[0]?.url;
  if (!url) { console.error(i, "failed", JSON.stringify(j).slice(0, 200)); continue; }
  const img = Buffer.from(await (await fetch(url)).arrayBuffer());
  const name = `xingzuo-${String(i + 1).padStart(2, "0")}.jpg`;
  fs.writeFileSync(`/tmp/xz-materials/${name}`, img);
  console.log("ok", name, img.length);
}
```

⚠️ 模型名以生成 guofeng 素材时用过的为准（查 ARK 控制台已开通的 seedream 版本，跑前替换）。本地 Mac 有 ark DNS 污染坑（CLAUDE.md #16）——脚本若全失败先 `nslookup ark.cn-beijing.volces.com`，被污染就在服务器上跑（key 在 `.env.prod`）。

- [ ] **Step 2: 跑 + 人工过目 20 张**（风格统一、无文字、无违和形象），不合格的单张改 prompt 重生成
- [ ] **Step 3: 上传服务器素材白名单目录**

```bash
scp -i /Users/edy/Downloads/renliangbj.pem /tmp/xz-materials/xingzuo-*.jpg ubuntu@140.143.168.131:/tmp/
ssh -i /Users/edy/Downloads/renliangbj.pem ubuntu@140.143.168.131 \
  'sudo mv /tmp/xingzuo-*.jpg ~/MoneyPrinterTurbo/storage/local_videos/ && sudo chown root:root ~/MoneyPrinterTurbo/storage/local_videos/xingzuo-*.jpg && ls ~/MoneyPrinterTurbo/storage/local_videos/ | grep -c xingzuo'
```

Expected: `20`
- [ ] **Step 4: Commit 脚本** `git add scripts/gen-xz-materials.mjs && git commit -m "chore(xz): 星座素材生成脚本（seedream 20 张）"`

---

### Task 8: 主题 BGM 落位（一次性运维）

- [ ] **Step 1: 选曲** — Pixabay Music（内容许可免版权可商用）搜 `space ambient` / `dreamy celesta` / `mystic piano`，选 3 首 60s+ 可循环的，下载 mp3 到本地，试听确认贴合星空氛围、无人声
- [ ] **Step 2: 上传 + 挂载**

```bash
scp -i /Users/edy/Downloads/renliangbj.pem ~/Downloads/star-0{1,2,3}.mp3 ubuntu@140.143.168.131:/tmp/
ssh -i /Users/edy/Downloads/renliangbj.pem ubuntu@140.143.168.131 \
  'sudo mkdir -p ~/MoneyPrinterTurbo/storage/bgm-xingzuo && sudo mv /tmp/star-0*.mp3 ~/MoneyPrinterTurbo/storage/bgm-xingzuo/'
```

compose `api` 服务 volumes 加 `- ./storage/bgm-xingzuo:/MoneyPrinterTurbo/resource/songs/xingzuo:ro`，`up -d` 重建（与 Task 6 的 compose 改动合并做一次）。
**T4 实施纠偏**：MPT `bgm_file` 有安全白名单（video.py `_resolve_bgm_file_path`）只认 `resource/songs` 目录内路径，目录外静默丢 BGM；`random` 只 glob 根目录 `*.mp3` 不递归——故挂载点必须是 `resource/songs/xingzuo/` 子目录（日运 random 不受影响，星座 bgm_file 在白名单内）。
- [ ] **Step 3: 记录曲名与许可来源**到 `ops/mpt-patches/BGM.md` 并 commit

---

### Task 9: lib/xz/cover-image.ts — 榜单封面卡

**Files:**
- Create: `lib/xz/cover-image.ts`
- Test: `lib/xz/cover-image.test.ts`

- [ ] **Step 1: 写失败测试**

```ts
import { describe, expect, it } from "vitest";
import { renderXzBoardCover } from "./cover-image";
import { xzDailyBoard } from "./attributes";

describe("renderXzBoardCover", () => {
  it("输出 PNG buffer（魔数校验），TOP3 输入不抛", async () => {
    const buf = await renderXzBoardCover(xzDailyBoard("2026-07-12"));
    expect(buf.subarray(0, 8)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    expect(buf.length).toBeGreaterThan(10_000);
  });
});
```

- [ ] **Step 2: 确认失败**
- [ ] **Step 3: 实现** — 照抄 `lib/mp/xhs-images.ts` 的模式（同字体注册/同 1242×1656 画布/同色板；注释保留"各文件复制实现勿抽公共模块"口径）：

```ts
import "server-only";
import path from "node:path";
import fs from "node:fs";
import { createCanvas, GlobalFonts } from "@napi-rs/canvas";
import type { XzBoard } from "./attributes";

/** 明日星座运势榜封面卡（spec 2026-07-11-xz-daily §4）。画布口径照抄 xhs-images.ts，独立演化。 */

const FONT_FAMILY = "Ma Shan Zheng";
let fontRegistered = false;
function ensureFont(): void {
  if (fontRegistered) return;
  const p = path.join(process.cwd(), "public/fonts/MaShanZheng-Regular.ttf");
  if (fs.existsSync(p)) { try { GlobalFonts.registerFromPath(p, FONT_FAMILY); } catch { /* fallback stack */ } }
  fontRegistered = true;
}
const W = 1242, H = 1656;
const BG = "#1b2340", INK = "#f2ead8", GOLD = "#d9b96c"; // 星空夜蓝底金字，区别日运米色系
const FONT = (px: number) => `${px}px "${FONT_FAMILY}", "PingFang SC", "Noto Sans CJK SC", serif`;

export async function renderXzBoardCover(board: XzBoard): Promise<Buffer> {
  ensureFont();
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = BG; ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = "rgba(217,185,108,0.5)"; ctx.lineWidth = 3; ctx.strokeRect(40, 40, W - 80, H - 80);
  ctx.fillStyle = INK; ctx.font = FONT(110); ctx.textAlign = "center";
  ctx.fillText("明日星座运势榜", W / 2, 300);
  ctx.font = FONT(56); ctx.fillStyle = GOLD;
  ctx.fillText(board.date.replaceAll("-", "."), W / 2, 400);
  const medals = ["①", "②", "③"];
  board.signs.slice(0, 3).forEach((s, i) => {
    const y = 620 + i * 240;
    ctx.font = FONT(96); ctx.fillStyle = GOLD; ctx.textAlign = "left";
    ctx.fillText(`${medals[i]} ${s.sign}`, 180, y);
    ctx.font = FONT(52); ctx.fillStyle = INK; ctx.textAlign = "right";
    ctx.fillText(`指数 ${s.index}`, W - 180, y);
  });
  ctx.font = FONT(58); ctx.fillStyle = INK; ctx.textAlign = "center";
  ctx.fillText("完整榜单看视频 ▶", W / 2, 1420);
  ctx.font = FONT(44); ctx.fillStyle = "rgba(242,234,216,0.55)";
  ctx.fillText("问山", W / 2, H - 90);
  return canvas.toBuffer("image/png");
}
```

- [ ] **Step 4: 测试通过 + 人工看图**（临时 `node -e` 落盘 /tmp 打开看一眼版式）
- [ ] **Step 5: Commit** `git commit -am "feat(xz): 明日运势榜封面卡（夜蓝金字，1242x1656）"`

---

### Task 10: lib/xz/generate.ts — 生成编排

**Files:**
- Create: `lib/xz/generate.ts`
- Test: `lib/xz/generate.test.ts`（模式照抄 `lib/video/generate.test.ts`：fake mpt/ai/notify 注入）

- [ ] **Step 1: 写失败测试**（关键断言）

```ts
// fake mpt 记录 submit 入参；fake fs 由真实 tmp 目录承担（同 generate.test.ts 现有做法）
it("全链路成功：xz_daily 落 script/video_path，MPT 收到 volcano 音色+custom bgm+仅 xingzuo 素材，封面烧首帧", async () => {
  const r = await generateXzVideo("2026-07-12", { ai: okAi, mpt, materials: async () => [
    "/MoneyPrinterTurbo/storage/local_videos/xingzuo-01.jpg",
    "/MoneyPrinterTurbo/storage/local_videos/guofeng-01.jpg", // 应被过滤
  ], notify, prependCover: fakePrependOk });
  expect(r.created).toBe(true);
  expect(mpt.submitArgs.materials).toEqual(["/MoneyPrinterTurbo/storage/local_videos/xingzuo-01.jpg"]);
  expect(mpt.submitArgs.opts.voiceName).toMatch(/^volcano:/);
  expect(mpt.submitArgs.opts.bgmFile).toMatch(/songs\/xingzuo\/star-0[123]\.mp3$/);
  const row = getXzRow("2026-07-12");
  expect(row.video_path).toBe("data/videos/2026-07-12-xz.mp4");
  expect(JSON.parse(row.top3)).toHaveLength(3);
});
it("BGM 按日期轮换确定性", () => {
  expect(pickBgm("2026-07-12")).toBe(pickBgm("2026-07-12"));
  const three = ["2026-07-12", "2026-07-13", "2026-07-14"].map(pickBgm);
  expect(new Set(three).size).toBe(3);
});
it("MPT 失败：不落 video_path、notify 仍触发、不外抛", async () => { /* 同日运线对应用例改造 */ });
```

- [ ] **Step 2: 确认失败**
- [ ] **Step 3: 实现**（结构镜像 `lib/video/generate.ts`，差异点全列）：

```ts
// 关键差异（其余照 generateDailyVideo 骨架）：
const XZ_VOICE = process.env.XZ_TTS_VOICE ?? "volcano:zh_male_wennuanahu_uranus_bigtts";
const BGM_FILES = ["star-01.mp3", "star-02.mp3", "star-03.mp3"];
export function pickBgm(date: string): string {
  const d = Math.floor(Date.parse(`${date}T12:00:00+08:00`) / 86_400_000);
  // 必须在 MPT bgm 白名单目录 resource/songs 内（T4 纠偏，见 Task 8）
  return `/MoneyPrinterTurbo/resource/songs/xingzuo/${BGM_FILES[d % BGM_FILES.length]}`;
}
// 流程：xzDailyBoard(date) → buildXzScript(board, ai) → upsert xz_daily(indices/top3/script/degraded)
// → renderXzBoardCover(board) 落 data/mp/{date}-xz.png
// → materials 过滤 basename 以 "xingzuo-" 开头（空则 throw，同 listMaterials 语义）
// → mpt.submit(script, `明日星座运势榜 ${date}`, mats, { voiceName: XZ_VOICE, bgmFile: pickBgm(date), bgmVolume: 0.25 })
// → poll/download 到 data/videos/{date}-xz.mp4.tmp → prependCover(cover=…-xz.png, out=….cover.tmp) → rename
// → update xz_daily.video_path → finally notify(date)（Task 12 的 notifyXzAssets）
// inFlight 守卫独立变量 xzInFlight（与日运互不影响）；catch 清 tmp；永不 throw
```

- [ ] **Step 4: 测试通过**（`pnpm vitest run lib/xz lib/video --reporter=dot` 全绿）
- [ ] **Step 5: Commit** `git commit -am "feat(xz): 星座榜视频生成编排（volcano TTS + 主题 BGM + 榜单封面）"`

---

### Task 11: lib/xz/publish.ts — 发布与账本

**Files:**
- Create: `lib/xz/publish.ts`
- Test: `lib/xz/publish.test.ts`（fake SauClient 注入，模式照抄 publish-daily.test.ts）

- [ ] **Step 1: 失败测试关键用例**

```ts
it("成功发布 kuaishou+xiaohongshu，账本行 content='xz'，视频文件名 {date}-xz.mp4", async () => { … });
it("幂等：content='xz' 已 ok 跳过；日运线同日同平台 ok 行不影响 xz 发布", async () => { … });
it("无视频（video_path 空）静默跳过不进账本", async () => { … });
it("force:true 无视 ok 重发", async () => { … });
```

第 2 条是 content 列的核心回归：先手工插一行 `(date, 'kuaishou', 'ok', content='daily')`，断言 xz 发布不被它跳过。

- [ ] **Step 2: 确认失败**
- [ ] **Step 3: 实现** — 结构照 `publishDailyVideo` 收敛版：渠道固定 `["kuaishou", "xiaohongshu"]`；读 `xz_daily.video_path`；`fileName = \`occult/${date}-xz.mp4\``；标题 `明日星座运势榜｜{M月D日}`，hashtag `["星座运势","明日运势","十二星座"]`；账本 insert/update 带 `content: "xz"`，幂等查询条件加 `eq(mpPublishes.content, "xz")`；独立 inFlight；结果推钉钉（复用 `notifyPublishResult`，标题前缀「星座榜」）。
- [ ] **Step 4: 测试通过** — `pnpm vitest run lib/xz --reporter=dot`
- [ ] **Step 5: Commit** `git commit -am "feat(xz): 星座榜发布编排（content=xz 账本，幂等与日运线隔离）"`

---

### Task 12: 钉钉素材推送 + mp-assets 路由扩展

**Files:**
- Create: `lib/xz/notify.ts`
- Modify: `app/api/mp-assets/[date]/route.ts`（v 参数加 `xz-cover` / `xz-video`）
- Test: `lib/xz/notify.test.ts`、`app/api/mp-assets/[date]/route.test.ts`（补用例）

- [ ] **Step 1: 失败测试** — notify：markdown 含封面图/视频直链/TOP3 文案、URL 用 `PUBLIC_BASE_URL`、任何错误吞掉；route：`v=xz-video` 返回 `data/videos/{date}-xz.mp4`、`v=xz-cover` 返回 `data/mp/{date}-xz.png`、token 校验沿用 `verifyAssetToken`（同一 token 复用，不新增签名口径）
- [ ] **Step 2: 确认失败**
- [ ] **Step 3: 实现** — notify 照 `buildDailyAssetsMarkdown` 模式写 `buildXzAssetsMarkdown(row)`（标题「问山星座榜素材 {date}」）；route 的 v→路径映射表加两行。middleware `PUBLIC_PREFIXES` 已含 `/api/mp-assets/`，**无需改**（middleware.test.ts 加一条断言防回归）
- [ ] **Step 4: 测试通过**
- [ ] **Step 5: Commit** `git commit -am "feat(xz): 星座榜钉钉素材推送与直链路由扩展"`

---

### Task 13: cron 注册 + admin/internal 触发

**Files:**
- Modify: `instrumentation.ts`（两个新 job）
- Create: `lib/xz/daily-task.ts`（发布抖动壳）+ `lib/xz/daily-task.test.ts`
- Create: `app/api/internal/xz/regenerate/route.ts`、`app/api/internal/xz/publish/regenerate/route.ts`（照抄 mp-daily 对应 route 的 token 门 + 202 语义，含 route.test.ts）
- Modify: admin `/admin/mp-daily` 页组件加「星座榜」区块（预览 top3/稿件、两个重触发按钮，调 internal route）

- [ ] **Step 1: daily-task 失败测试** — `XZ_ENABLED!=='1'` 时 gen/publish 都不执行；publish 前抖动 0-30min（注入 random/sleep 断言，照抄 `lib/publish/daily-task.test.ts` 全套用例改名）
- [ ] **Step 2: 确认失败 → 实现**：

```ts
export function xzEnabled(): boolean { return process.env.XZ_ENABLED === "1"; }
export async function runXzGen(targetDate: string, deps: { gen: (d: string) => Promise<unknown> }): Promise<void> {
  if (!xzEnabled()) { console.info("[xz] XZ_ENABLED 未开启，跳过生成"); return; }
  await deps.gen(targetDate);
}
export async function runXzPublish(targetDate: string, deps: { publish: (d: string) => Promise<unknown>; sleep?: (ms: number) => Promise<void>; random?: () => number }): Promise<void> {
  if (!xzEnabled()) return;
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const jitter = Math.floor((deps.random ?? Math.random)() * 30 * 60_000);
  console.info(`[xz] 抖动 ${Math.round(jitter / 60_000)} 分钟后发布 date=${targetDate}`);
  await sleep(jitter);
  await deps.publish(targetDate);
}
```

instrumentation.ts 注册（目标日=明天，用 getDayPillar 的次日）：

```ts
if (!listRegistered().some((j) => j.name === "xz-daily-gen")) {
  const { generateXzVideo } = await import("@/lib/xz/generate");
  const { runXzGen } = await import("@/lib/xz/daily-task");
  registerJob({
    name: "xz-daily-gen",
    expr: process.env.CRON_XZ_GEN ?? "0 17 * * *",
    task: async () => {
      const tomorrow = new Date(Date.now() + 86_400_000).toLocaleDateString("sv-SE", { timeZone: "Asia/Shanghai" });
      await runXzGen(tomorrow, { gen: generateXzVideo });
    },
  });
}
// xz-daily-publish 同构，expr CRON_XZ_PUBLISH ?? "30 18 * * *"，task 调 runXzPublish
```

- [ ] **Step 3: internal routes** — 复制 `app/api/internal/mp-daily/video/regenerate/route.ts` 全文改名（tokenOk 原样、date 校验原样、fire-and-forget 调 generateXzVideo / publishXzVideo(force 语义同 mp-daily publish route)），测试照抄改路径
- [ ] **Step 4: admin 区块** — mp-daily 页尾加卡片：显示 `xz_daily` 当行 top3/degraded/video_path + 「重新生成（明日）」「重发」两按钮（fetch internal route，弹 202 提示）；无自动化断言，typecheck 过 + 手点验收
- [ ] **Step 5: 全量** — `pnpm typecheck && pnpm test` 全绿
- [ ] **Step 6: Commit** `git commit -am "feat(xz): cron 调度（17:00 生成/18:30 发布）+ internal 触发 + admin 区块"`

---

### Task 14: 部署 + 端到端实测

- [ ] **Step 1: 服务器迁移 DB** — `scp scripts/migrate-xz.mjs` 上去，`docker compose exec -T qingyun node /app/scripts/... ` 不可行（脚本在镜像外）——先 rsync 全量（含 scripts/），再 `docker compose exec -T qingyun node scripts/migrate-xz.mjs /app/data/qingyun.db`
- [ ] **Step 2: env** — `.env.prod` 追加：`XZ_ENABLED=1`、（如冒烟需要）`VOLC_TTS_APPID/VOLC_TTS_TOKEN` 不进主应用（只在 MPT config.toml）
- [ ] **Step 3: 构建部署** — CLAUDE.md §2 口径：rsync → nohup `build --no-cache && up -d && docker builder prune -af && echo DONE` → 轮询 DONE → healthz + env 计数 ≥9 + `docker logs qingyun-ai | grep cron` 见 4 个 job（含 xz 两个）
- [ ] **Step 4: 端到端** — internal route 手动触发 `xz/regenerate`（目标日=明天）：验 xz_daily 落行、`data/videos/{明天}-xz.mp4` 生成（约 35-45 分钟）、钉钉收素材、封面为夜蓝榜单卡、音色为阿虎、字幕时间轴正常、BGM 为星空曲；再触发 `xz/publish/regenerate` `force:false`：快手+小红书账本 ok（小红书若仍被平台限制发布 → failed 符合预期，不算本任务失败）
- [ ] **Step 5: 收尾** — CLAUDE.md §「日运视频线」旁加「星座榜线」小节（cron/env/查账口径/MPT 补丁位置）；memory 更新 mpt-video.md + xz 线新记忆文件；commit docs

---

## Self-Review 已核对

- spec §1-§9 全部有对应 Task（§2→T2/T3、§3→T5/T6、§4→T7/T8/T9、§5→T1/T10/T11/T13、§6 失败语义散落 T10/T11/T13 断言、§7→各 Task Step 1、§8→T5 阻塞分支、§9 未引入超范围任务）
- 类型/命名一致性：`XzBoard`/`xzDailyBoard`/`generateXzVideo`/`publishXzVideo`/`content='xz'`/`{date}-xz.mp4`/`{date}-xz.png` 全文统一
- 无 TBD/占位；两处「实现时确认上游」（T4 bgm 枚举、T6 字幕结构/入口函数名）是对外部代码的核对步骤而非占位，均给了确认命令
