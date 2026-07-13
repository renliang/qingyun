# 视频线去 MPT 化 + 星座反应梗第二线 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 砍掉 MPT HTTP 接口、在主应用容器内用单遍 ffmpeg 原生合成视频；星座线从每天一条扩到两条（新增中午发的「反应梗」线）。

**Architecture:** `lib/video/render/` 六模块把口播稿 →（火山逐句 TTS，PCM 零漂移）→ ASS 字幕 →（单遍 ffmpeg：素材缩放裁剪+zoompan 运镜+concat+烧字幕+口播/BGM 混音）→ 成片。三条编排线（日运 `lib/video/generate.ts`、运势榜 `lib/xz/generate.ts`、反应梗 `lib/xz/react-generate.ts`）各自保留幂等/in-flight/tmp-rename/封面烧首帧/钉钉推送，只把「MPT submit+poll+download」换成一次 `renderVideo()`。

**Tech Stack:** Next.js 16 (App Router, server-only)、better-sqlite3 + drizzle、@napi-rs/canvas（封面卡）、ffmpeg+libass（apk，运行时镜像）、火山 openspeech TTS、vitest。

## Global Constraints

- **起点非空**：Part A（`lib/video/render/*` 八模块+测试、`lib/video/generate.ts`/`lib/xz/generate.ts`/`lib/video/materials.ts` 改造+测试、`Dockerfile`/`docker-compose.yml`/`.env.prod.example`/`lib/db/schema.ts`/`app/api/mp-assets/[date]/route.ts` 改动）**已存在于工作区**（分支 `feat/native-video-render`，未提交）。这些任务是「验证 + 修红 + 定稿」，不是从零写。
- **cp-* 是错误方向**：`lib/xz/cp-*`（6 文件）、`app/api/internal/xz-cp/`（2 路由）、schema 里的 `xzCpDaily` 是上个 session 误做的「配对默契榜」。本计划将其**改写为反应梗 `react-*`**，改写后删除 cp-* 遗留。
- **TTS 失败即当次失败**：火山单句两次重试仍败即 `throw`，无 edge 回落。编排层 catch-all 落失败态。
- **三线三音色**（控制台一手验证的 voice_type，`volcano:` 前缀）：日运=`zh_male_m191_uranus_bigtts`（云舟，**从温暖阿虎改**）、运势榜=`zh_male_wennuanahu_uranus_bigtts`（温暖阿虎，**不变**）、反应梗=`zh_female_xiaohe_uranus_bigtts`（小何，新配）。
- **开关**：`VOLCANO_TTS_APPID`+`VOLCANO_TTS_TOKEN` 成对配置才开启视频线（`isRenderConfigured()`）。
- **反应梗目标日=当天**（不绑「明日」，与运势榜的 D-1 晚发口径相反）；发布 content=`xzreact`；三线（daily/xz/xzreact）幂等各按 content 过滤。
- **任何环节失败永不外抛**，`video_path` 留空 → 钉钉 ✗，不污染文章/榜单数据。
- 验收：`pnpm typecheck && pnpm test` 全绿（既有 241+ 用例 + 新增）。
- 本机（Windows）依赖装不上时的退路见 Task 0。

---

### Task 0: 建立测试基线（装依赖 / 跑 typecheck + test）

**Files:** 无改动，仅验证。

- [ ] **Step 1: 装依赖**

Run（本机 Windows，npmmirror 偶发 ECONNRESET，重试直到成功）:
```bash
pnpm install --frozen-lockfile --network-concurrency 2
```
若反复失败：改用 `pnpm install --frozen-lockfile --registry=https://registry.npmjs.org`，或在生产服务器（已有稳定依赖构建链）执行本计划的 typecheck/test。

- [ ] **Step 2: typecheck 建立基线**

Run: `pnpm typecheck`
Expected: 可能有 cp-* 与 schema `xzCpDaily` 相关的既存引用；记录报错清单。Part A 的 `lib/video/render/*` 与编排层应无类型错误。

- [ ] **Step 3: 跑 Part A 已有测试**

Run: `pnpm test lib/video/render lib/video/generate.test.ts lib/video/materials.test.ts lib/xz/generate.test.ts`
Expected: 记录哪些绿、哪些红。红的进入 Task A1 修复。

- [ ] **Step 4: 不提交（纯基线）**

---

### Task A1: 修复 Part A render 模块测试全绿

**Files:**
- Verify: `lib/video/render/{split,wav,tts,subtitle,compose,bgm,index}.ts` + 各 `.test.ts`

**Interfaces:**
- Produces（后续 react/日运/运势榜编排层依赖）:
  - `renderVideo(req: RenderRequest, deps?: RenderDeps): Promise<void>`，`RenderRequest = {script, materials: string[], outPath, seed, voice, bgmPath?, bgmVolume?}`
  - `isRenderConfigured(): boolean`、`resolveThreads(): number`
  - `type RenderFn = (req: RenderRequest) => Promise<void>`

- [ ] **Step 1: 跑纯函数模块测试**

Run: `pnpm test lib/video/render/split.test.ts lib/video/render/wav.test.ts lib/video/render/subtitle.test.ts lib/video/render/compose.test.ts`
Expected: PASS。若红，按报错修实现（这些是纯函数，断言即规格）。

- [ ] **Step 2: 跑 tts / bgm / index 测试**

Run: `pnpm test lib/video/render/tts.test.ts lib/video/render/bgm.test.ts lib/video/render/index.test.ts`
Expected: PASS（tts 用注入 `fetchFn`、index 用注入 `exec`/`fetchFn`，不打真实网络/ffmpeg）。

- [ ] **Step 3: 提交（若有修复）**

```bash
git add lib/video/render
git commit -m "test(video): 原生合成 render 模块测试全绿"
```

---

### Task A2: 编排层改造验证（日运 / 运势榜接 renderVideo）

**Files:**
- Verify/Modify: `lib/video/generate.ts`、`lib/xz/generate.ts`、`lib/video/materials.ts` + 测试

- [ ] **Step 1: 跑编排层测试**

Run: `pnpm test lib/video/generate.test.ts lib/xz/generate.test.ts lib/video/materials.test.ts`
Expected: PASS。测试已改为注入 `render` 假实现断言 `{script, materials, outPath: tmp, seed, voice, bgmVolume}`。

- [ ] **Step 2: 确认 `listMaterials` 返回本容器绝对路径**

验证 `lib/video/materials.ts` 已从「MPT 容器内路径」改为 `path.join(dir, name)`（materials.test.ts 断言绝对路径）。

- [ ] **Step 3: 确认无 mpt-client 残留引用**

Run: `grep -rn "mpt-client\|MptClient\|createMptClient\|MPT_API_BASE_URL" lib app --include=*.ts | grep -v ".test.ts"`
Expected: 空（`lib/video/mpt-client.ts` 已删；`sau-client.ts` 注释已改）。若有残留，清理。

- [ ] **Step 4: 提交（若有修复）**

```bash
git add lib/video/generate.ts lib/xz/generate.ts lib/video/materials.ts
git commit -m "refactor(video): 编排层接原生 renderVideo，去 MPT 接口"
```

---

### Task A3: 日运默认音色改云舟（spec §3.4a 变更点）

**Files:**
- Modify: `lib/video/generate.ts`（`DAILY_TTS_VOICE` 默认值）
- Modify: `lib/video/generate.test.ts`（成功链路 voice 断言）

**Interfaces:**
- Consumes: `renderVideo`（Task A1）

- [ ] **Step 1: 改测试断言（先红）**

在 `lib/video/generate.test.ts` 成功链路用例，把 voice 期望改为云舟：
```ts
expect(render).toHaveBeenCalledWith(expect.objectContaining({
  voice: "volcano:zh_male_m191_uranus_bigtts", // 2026-07-14 日运改云舟（老成磁性）
}));
```

- [ ] **Step 2: 跑测试确认失败**

Run: `pnpm test lib/video/generate.test.ts -t "成功链路"`
Expected: FAIL（当前默认仍是 wennuanahu）。

- [ ] **Step 3: 改默认值**

在 `lib/video/generate.ts` 的 `renderVideo` 调用处：
```ts
voice: process.env.DAILY_TTS_VOICE ?? "volcano:zh_male_m191_uranus_bigtts",
```
同步更新该行上方注释：`// 2026-07-14 日运改云舟（老成磁性，与运势榜温暖阿虎/反应梗小何三线区分）`。

- [ ] **Step 4: 跑测试确认通过**

Run: `pnpm test lib/video/generate.test.ts`
Expected: PASS。

- [ ] **Step 5: 更新 .env.prod.example 注释**

在 `.env.prod.example` 日运音色行改为：
```
# 日运 TTS 音色（2026-07-14 云舟老成男声；运势榜=温暖阿虎不变、反应梗=小何搞笑女声）
# DAILY_TTS_VOICE=volcano:zh_male_m191_uranus_bigtts
```

- [ ] **Step 6: 提交**

```bash
git add lib/video/generate.ts lib/video/generate.test.ts .env.prod.example
git commit -m "feat(video): 日运视频音色切云舟（老成磁性，三线区分）"
```

---

### Task B1: schema 改 xz_react_daily + 迁移

**Files:**
- Modify: `lib/db/schema.ts`（`xzCpDaily` → `xzReactDaily`）
- Create: `db/migrations-sqlite/0009_*.sql`（drizzle-kit 生成）

**Interfaces:**
- Produces: `xzReactDaily` 表 `{date(pk), topic, script, degraded, video_path, created_at}`；`XzReactDaily`/`XzReactDailyInsert` 类型。

> 偏差说明（YAGNI）：spec §4.3 提到 `reactions_json`，实施时去掉——封面只用 topic 标题，反应文本内嵌口播稿即可，无需结构化列。

- [ ] **Step 1: 替换 schema 表定义**

在 `lib/db/schema.ts` 把 `xzCpDaily`（19. xz_cp_daily）整段替换为：
```ts
// ---------- 19. xz_react_daily（星座反应梗，星座第二条视频线，2026-07-14）----------
export const xzReactDaily = sqliteTable("xz_react_daily", {
  /** 目标日（=当天）yyyy-mm-dd */
  date: text("date").primaryKey(),
  /** 当天选中的生活场景（如「加班到十点」） */
  topic: text("topic").notNull(),
  script: text("script").notNull().default(""),
  degraded: integer("degraded", { mode: "boolean" }).notNull().default(false),
  video_path: text("video_path").notNull().default(""),
  created_at: tsNow("created_at"),
});
```
并把类型 export 从 `XzCpDaily` 改为：
```ts
export type XzReactDaily = typeof xzReactDaily.$inferSelect;
export type XzReactDailyInsert = typeof xzReactDaily.$inferInsert;
```

- [ ] **Step 2: 生成迁移**

Run: `pnpm db:generate` （或 `pnpm drizzle-kit generate`）
Expected: 新增 `db/migrations-sqlite/0009_*.sql`，含 `CREATE TABLE xz_react_daily`。检查无 `xz_cp_daily` 残留（cp 表从未 merge 过迁移，无需 drop）。

- [ ] **Step 3: typecheck**

Run: `pnpm typecheck`
Expected: 出现 cp-* 文件引用 `xzCpDaily` 的报错（下一批任务改写时消除）——记录，不阻塞本任务。

- [ ] **Step 4: 提交**

```bash
git add lib/db/schema.ts db/migrations-sqlite
git commit -m "feat(db): xz_react_daily 表（星座反应梗线，替换误建的 xz_cp_daily）"
```

---

### Task B2: react-topics 选题池

**Files:**
- Create: `lib/xz/react-topics.ts`
- Create: `lib/xz/react-topics.test.ts`

**Interfaces:**
- Produces: `pickReactTopic(date: string): { topic: string; index: number }`、`REACT_TOPICS: readonly string[]`

- [ ] **Step 1: 写失败测试**

Create `lib/xz/react-topics.test.ts`:
```ts
import { describe, expect, it } from "vitest";
import { pickReactTopic, REACT_TOPICS } from "./react-topics";

describe("pickReactTopic", () => {
  it("选题池至少 30 条、无重复、无空串", () => {
    expect(REACT_TOPICS.length).toBeGreaterThanOrEqual(30);
    expect(new Set(REACT_TOPICS).size).toBe(REACT_TOPICS.length);
    expect(REACT_TOPICS.every((t) => t.trim().length > 0)).toBe(true);
  });
  it("同日确定性、index 落在池内", () => {
    const a = pickReactTopic("2026-07-14");
    expect(a).toEqual(pickReactTopic("2026-07-14"));
    expect(a.topic).toBe(REACT_TOPICS[a.index]);
    expect(a.index).toBeGreaterThanOrEqual(0);
    expect(a.index).toBeLessThan(REACT_TOPICS.length);
  });
  it("连续多天轮转（30 天窗口不全同题）", () => {
    const topics = Array.from({ length: 30 }, (_, i) => {
      const d = new Date(Date.UTC(2026, 6, 14) + i * 86_400_000).toISOString().slice(0, 10);
      return pickReactTopic(d).topic;
    });
    expect(new Set(topics).size).toBeGreaterThan(10);
  });
  it("非法日期 → throw", () => {
    expect(() => pickReactTopic("not-a-date")).toThrow(/invalid date/);
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `pnpm test lib/xz/react-topics.test.ts`
Expected: FAIL（模块不存在）。

- [ ] **Step 3: 写实现**

Create `lib/xz/react-topics.ts`:
```ts
import "server-only";

/** 星座反应梗选题池（星座第二条视频线，2026-07-14）。生活场景，date 种子确定性轮转。
 * 合规口径：不涉婚恋吉凶/迷信/敏感，纯生活共鸣梗。运营用完补池即可。 */

export const REACT_TOPICS = [
  "加班到晚上十点", "闹钟响了第三遍还是起不来", "抢演唱会门票没抢到", "点的外卖忘了送餐具",
  "群里发红包手慢了", "周一早上睁开眼", "发工资当天", "健身卡办了没去过几次",
  "双十一凑满减", "朋友说改天请你吃饭", "微信步数被人超过", "奶茶刚买就洒了",
  "快递迟迟不更新物流", "开会突然被点名", "Wi-Fi 突然断了", "减肥的第一天",
  "看上的东西刚好涨价", "被安排去相亲", "家庭群里的养生文章", "堵车还赶时间",
  "手机电量只剩百分之一", "周五下班前领导发消息", "试衣间的灯光", "拍照被说不上镜",
  "出门才发现忘带钥匙", "下雨没带伞", "电影被剧透", "网购到手和图片不一样",
  "早八的闹钟", "刚洗完车就下雨", "答应早睡结果刷到两点", "同事的电脑比你快",
  "外卖超时了五分钟", "抢到了心仪的座位",
] as const;

/** FNV-1a → mulberry32（拷贝自 attributes.ts；那边未导出，沿「各文件复制实现」约定） */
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

export function pickReactTopic(date: string): { topic: string; index: number } {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error(`invalid date: ${date}`);
  if (!Number.isFinite(Date.parse(`${date}T12:00:00+08:00`))) throw new Error(`invalid date: ${date}`);
  const index = Math.floor(prng(`xzreact:${date}`)() * REACT_TOPICS.length);
  return { topic: REACT_TOPICS[index], index };
}
```

- [ ] **Step 4: 跑测试确认通过**

Run: `pnpm test lib/xz/react-topics.test.ts`
Expected: PASS。

- [ ] **Step 5: 提交**

```bash
git add lib/xz/react-topics.ts lib/xz/react-topics.test.ts
git commit -m "feat(xz): 反应梗选题池（30+ 生活场景，date 确定性轮转）"
```

---

### Task B3: react-script 口播稿

**Files:**
- Create: `lib/xz/react-script.ts`
- Create: `lib/xz/react-script.test.ts`

**Interfaces:**
- Consumes: `AiFn`（`@/lib/mp/article-content`）、`isAiFallback`（`@/lib/ai/client`）
- Produces: `buildReactScript(topic: string, ai: AiFn): Promise<{ script: string; degraded: boolean }>`、`buildReactScriptPrompt(topic)`、`fallbackReactScript(topic)`

- [ ] **Step 1: 写失败测试**

Create `lib/xz/react-script.test.ts`:
```ts
import { describe, expect, it, vi } from "vitest";
import { buildReactScript, buildReactScriptPrompt, fallbackReactScript } from "./react-script";

describe("react-script", () => {
  it("prompt 含场景、要求 12 星座各一句、禁迷信/婚恋断言", () => {
    const p = buildReactScriptPrompt("加班到晚上十点");
    expect(p).toContain("加班到晚上十点");
    expect(p).toMatch(/12|十二/);
    expect(p).toMatch(/白羊/);
    expect(p).toMatch(/双鱼/);
  });
  it("AI 正常 → 用 AI 稿、degraded=false", async () => {
    const ai = vi.fn().mockResolvedValue({ text: "十二星座遇到加班的反应，我是问山。", tokensUsed: 5 });
    const r = await buildReactScript("加班", ai);
    expect(r.degraded).toBe(false);
    expect(r.script).toContain("问山");
  });
  it("AI 兜底文案 → 降级模板稿", async () => {
    const ai = vi.fn().mockResolvedValue({ text: "AI 卡了一下，请稍后再试", tokensUsed: 0 });
    const r = await buildReactScript("加班", ai);
    expect(r.degraded).toBe(true);
    expect(r.script).toBe(fallbackReactScript("加班"));
  });
  it("AI throw → 降级模板稿不外抛", async () => {
    const ai = vi.fn().mockRejectedValue(new Error("timeout"));
    const r = await buildReactScript("加班", ai);
    expect(r.degraded).toBe(true);
  });
  it("fallback 覆盖 12 星座 + 固定结尾", () => {
    const s = fallbackReactScript("加班");
    for (const sign of ["白羊", "金牛", "双子", "巨蟹", "狮子", "处女", "天秤", "天蝎", "射手", "摩羯", "水瓶", "双鱼"]) {
      expect(s).toContain(sign);
    }
    expect(s).toContain("我们");
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `pnpm test lib/xz/react-script.test.ts`
Expected: FAIL（模块不存在）。

- [ ] **Step 3: 写实现**

Create `lib/xz/react-script.ts`:
```ts
import "server-only";
import { isAiFallback } from "@/lib/ai/client";
import type { AiFn } from "@/lib/mp/article-content";

/** 星座反应梗口播稿（星座第二条视频线，2026-07-14）。模式沿 lib/xz/script.ts：
 * AI 改写 + isAiFallback 判降级 + 确定性模板稿兜底。口径：搞笑共鸣、不迷信断言、不婚恋吉凶。 */

const SIGNS = ["白羊座","金牛座","双子座","巨蟹座","狮子座","处女座","天秤座","天蝎座","射手座","摩羯座","水瓶座","双鱼座"] as const;
const ENDING = "关注问山，每天中午陪你笑一会儿。你是哪个座，评论区对号入座。我们明天见。";

/** few-shot 范例（假想场景，~330 字），结构=悬念开场→点赞钩子→12 星座各一句→互动→固定结尾 */
const SAMPLE_SCRIPT =
  "十二星座遇到抢红包手慢了的反应，谁最真实？先点个赞，看看有没有你。" +
  "白羊座：直接在群里质问谁开的挂。金牛座：默默算了下自己少赚几毛。双子座：开始复盘手速。" +
  "巨蟹座：安慰自己重在参与。狮子座：下次一定第一个。处女座：研究抢红包的最佳时机。" +
  "天秤座：纠结要不要发一个回去。天蝎座：记住了这个群的发红包规律。射手座：哈哈一笑翻篇。" +
  "摩羯座：把抢到的两毛记进账本。水瓶座：思考红包算法。双鱼座：盯着屏幕发了会儿呆。" +
  "你是哪个座，中了没？评论区对号入座。" + ENDING;

export function buildReactScriptPrompt(topic: string): string {
  return [
    `写一段 300-360 字的短视频口播稿，主题是「十二星座遇到『${topic}』的反应」。`,
    `\n【风格范例——假想场景旧稿，仅供参照结构/口吻/字数，不是本期内容】\n${SAMPLE_SCRIPT}\n`,
    `【范例结束。范例场景与本期无关，禁止照抄。】\n`,
    `\n结构：悬念开场 1 句（"十二星座遇到『${topic}』的反应，谁最真实"）→ 点赞钩子 1 句`,
    `→ 按 ${SIGNS.join("、")} 的顺序，为每个星座写一句搞笑又贴切的反应（共 12 句，禁止跳过任何星座）`,
    `→ 互动句 1 句（"你是哪个座，评论区对号入座"）→ 固定结尾「${ENDING}」。`,
    `\n要求：口语短句、有梗好笑、贴生活；禁止迷信断言、禁止婚恋/感情吉凶、禁止"注定/命中/劫"等宿命词；`,
    `不提「AI」或「模型」；禁止「测算」「付费」「加微信」「私聊」等导流词；不要标题，直接输出正文。`,
  ].join("");
}

export function fallbackReactScript(topic: string): string {
  const react = [
    "直接开麦吐槽", "默默算了笔账", "开始复盘细节", "安慰自己没关系",
    "宣布下次一定行", "研究更优解法", "纠结了好一会儿", "记住了这个规律",
    "哈哈一笑就翻篇", "淡定记进备忘录", "陷入哲学思考", "盯着屏幕发了会儿呆",
  ];
  const lines = SIGNS.map((s, i) => `${s}：${react[i]}。`);
  return [
    `十二星座遇到『${topic}』的反应，谁最真实？先点个赞，看看有没有你。`,
    ...lines,
    `你是哪个座，中了没？评论区对号入座。`,
    ENDING,
  ].join("");
}

export async function buildReactScript(
  topic: string, ai: AiFn,
): Promise<{ script: string; degraded: boolean }> {
  try {
    const r = await ai();
    const text = r.text.trim();
    if (text && !isAiFallback(r.text)) return { script: text, degraded: false };
  } catch (e) {
    console.error("[xz-react] 口播稿 AI 失败，降级模板稿", e);
  }
  return { script: fallbackReactScript(topic), degraded: true };
}
```

- [ ] **Step 4: 跑测试确认通过**

Run: `pnpm test lib/xz/react-script.test.ts`
Expected: PASS。

- [ ] **Step 5: 提交**

```bash
git add lib/xz/react-script.ts lib/xz/react-script.test.ts
git commit -m "feat(xz): 反应梗口播稿（AI 改写 + 12 星座模板兜底，合规口径）"
```

---

### Task B4: react-cover-image 封面卡

**Files:**
- Create: `lib/xz/react-cover-image.ts`（基于 `lib/xz/cp-cover-image.ts` 改写）

**Interfaces:**
- Consumes: `pickReactTopic` 的 topic（由编排层传入 board-like）
- Produces: `renderReactCover(input: { date: string; topic: string }): Promise<Buffer>`

- [ ] **Step 1: 写实现（照 cp-cover-image.ts 骨架，改标题为反应梗）**

Create `lib/xz/react-cover-image.ts`：复制 `lib/xz/cp-cover-image.ts` 的字体注册/画布常量（`W/H/BG/INK/GOLD/FONT/ensureFont`，日志前缀改 `[xz-react-cover]`），主体改为：
```ts
export async function renderReactCover(input: { date: string; topic: string }): Promise<Buffer> {
  ensureFont();
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = BG; ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = "rgba(217,185,108,0.5)"; ctx.lineWidth = 3;
  ctx.strokeRect(40, 40, W - 80, H - 80);
  ctx.fillStyle = INK; ctx.font = FONT(96); ctx.textAlign = "center";
  ctx.fillText("十二星座遇到", W / 2, 520);
  // 场景词高亮金色、大字；超长自动收字号防溢出
  const topic = input.topic.length > 8 ? FONT(96) : FONT(120);
  ctx.font = topic; ctx.fillStyle = GOLD;
  ctx.fillText(`「${input.topic}」`, W / 2, 700);
  ctx.font = FONT(88); ctx.fillStyle = INK;
  ctx.fillText("的反应", W / 2, 860);
  ctx.font = FONT(58); ctx.fillStyle = INK;
  ctx.fillText("对号入座 看视频 >>", W / 2, 1160);
  ctx.font = FONT(44); ctx.fillStyle = "rgba(242,234,216,0.55)";
  ctx.fillText(input.date.replaceAll("-", "."), W / 2, 1300);
  ctx.fillText("问山", W / 2, H - 90);
  return Buffer.from(canvas.toBuffer("image/png"));
}
```

- [ ] **Step 2: typecheck**

Run: `pnpm typecheck lib/xz/react-cover-image.ts`（或全量 `pnpm typecheck`）
Expected: 无 react-cover-image 相关错误。

- [ ] **Step 3: 提交**

```bash
git add lib/xz/react-cover-image.ts
git commit -m "feat(xz): 反应梗封面卡（十二星座遇到 X，夜蓝金字）"
```

---

### Task B5: react-generate 编排

**Files:**
- Create: `lib/xz/react-generate.ts`（基于 `lib/xz/cp-generate.ts` 改写）
- Create: `lib/xz/react-generate.test.ts`（基于 `lib/xz/generate.test.ts` 改写）

**Interfaces:**
- Consumes: `renderVideo`/`isRenderConfigured`/`RenderFn`（`@/lib/video/render`）、`bgmDir`（`@/lib/video/render/bgm`）、`listMaterials`、`prependCover`、`pickReactTopic`、`buildReactScript`、`renderReactCover`、`notifyReactAssets`（Task B6）
- Produces: `generateReactVideo(date, opts?): Promise<{created:boolean}>`、`isReactVideoInFlight()`、`pickReactBgm(date)`

- [ ] **Step 1: 写实现（照 cp-generate.ts 改：表 xzReactDaily、后缀 -xzreact、topic 数据、音色小何、seed #react、BGM 错位 +1）**

Create `lib/xz/react-generate.ts`（关键差异，其余骨架同 `cp-generate.ts`）:
```ts
import "server-only";
import path from "node:path";
import fs from "node:fs/promises";
import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { xzReactDaily } from "@/lib/db/schema";
import { chat } from "@/lib/ai/client";
import type { AiFn } from "@/lib/mp/article-content";
import { listMaterials } from "@/lib/video/materials";
import { renderVideo, isRenderConfigured, type RenderFn } from "@/lib/video/render";
import { bgmDir } from "@/lib/video/render/bgm";
import { prependCover } from "@/lib/video/cover";
import { pickReactTopic } from "./react-topics";
import { buildReactScript, buildReactScriptPrompt } from "./react-script";
import { renderReactCover } from "./react-cover-image";
import { notifyReactAssets } from "./react-notify";

export interface ReactGenerateOpts {
  force?: boolean; ai?: AiFn; render?: RenderFn;
  materials?: () => Promise<string[]>;
  notify?: (date: string) => Promise<void>;
  prependCover?: typeof prependCover;
}

const DEFAULT_REACT_VOICE = "volcano:zh_female_xiaohe_uranus_bigtts";
const BGM_FILES = ["star-01.mp3", "star-02.mp3", "star-03.mp3"];

/** BGM 按日期轮换、相对运势榜错位 +1（同日两条星座视频不同曲）。缺失不致命，renderVideo warn 后无 BGM。 */
export function pickReactBgm(date: string): string {
  const d = Math.floor(Date.parse(`${date}T12:00:00+08:00`) / 86_400_000);
  if (!Number.isFinite(d)) throw new Error(`invalid date: ${date}`);
  return path.join(bgmDir(), "xingzuo", BGM_FILES[(d + 1) % BGM_FILES.length]);
}

let reactInFlight = false;
export function isReactVideoInFlight(): boolean { return reactInFlight; }

export async function generateReactVideo(date: string, opts: ReactGenerateOpts = {}): Promise<{ created: boolean }> {
  if (!opts.render && !isRenderConfigured()) {
    console.info(`[xz-react-video] VOLCANO_TTS_APPID/TOKEN 未配置，视频功能关闭 date=${date}`);
    return { created: false };
  }
  if (reactInFlight) { console.warn(`[xz-react-video] 已有生成任务进行中，跳过 date=${date}`); return { created: false }; }
  const t0 = Date.now();
  const notify = opts.notify ?? notifyReactAssets;
  const rel = `data/videos/${date}-xzreact.mp4`;
  const abs = path.join(process.cwd(), rel);
  const tmp = `${abs}.tmp`;
  let attempted = false;
  reactInFlight = true;
  try {
    const db = getDb();
    const [existing] = db.select({ video_path: xzReactDaily.video_path })
      .from(xzReactDaily).where(eq(xzReactDaily.date, date)).limit(1).all();
    if (existing?.video_path && !opts.force) return { created: false };
    attempted = true;

    const { topic } = pickReactTopic(date);
    const ai: AiFn = opts.ai ?? (() =>
      chat({ messages: [{ role: "user", content: buildReactScriptPrompt(topic) }], stream: false }));
    const { script, degraded } = await buildReactScript(topic, ai);
    if (degraded) console.warn(`[xz-react-video] 口播稿降级 fallback date=${date}`);

    db.insert(xzReactDaily).values({ date, topic, script, degraded }).onConflictDoUpdate({
      target: xzReactDaily.date, set: { topic, script, degraded },
    }).run();

    const coverPng = path.join(process.cwd(), `data/mp/${date}-xzreact.png`);
    await fs.mkdir(path.dirname(coverPng), { recursive: true });
    await fs.writeFile(coverPng, await renderReactCover({ date, topic }));

    const all = await (opts.materials ?? (() => listMaterials("xingzuo-")))();
    const mats = all.filter((p) => path.basename(p).startsWith("xingzuo-"));
    if (mats.length === 0) throw new Error(`星座素材为空：无 xingzuo-* 文件（共 ${all.length} 个素材）`);

    await fs.mkdir(path.dirname(abs), { recursive: true });
    await (opts.render ?? renderVideo)({
      script, materials: mats, outPath: tmp,
      seed: `${date}#react`,
      voice: process.env.XZ_REACT_TTS_VOICE ?? DEFAULT_REACT_VOICE,
      bgmPath: pickReactBgm(date), bgmVolume: 0.25,
    });

    const covered = `${abs}.cover.tmp`;
    const hasCover = await (opts.prependCover ?? prependCover)({ videoPath: tmp, coverPath: coverPng, outPath: covered })
      .catch((e) => { console.error(`[xz-react-video] prependCover 违约抛错 date=${date}`, e); return false; });
    if (hasCover) { await fs.rename(covered, abs); await fs.rm(tmp, { force: true }).catch(() => {}); }
    else { await fs.rename(tmp, abs); }

    db.update(xzReactDaily).set({ video_path: rel }).where(eq(xzReactDaily.date, date)).run();
    console.info(`[xz-react-video] done date=${date} ms=${Date.now() - t0}`);
    return { created: true };
  } catch (e) {
    console.error(`[xz-react-video] 生成失败 date=${date} ms=${Date.now() - t0}`, e);
    await fs.rm(tmp, { force: true }).catch(() => {});
    await fs.rm(`${abs}.cover.tmp`, { force: true }).catch(() => {});
    return { created: false };
  } finally {
    reactInFlight = false;
    if (attempted) { try { await notify(date); } catch (e) { console.error(`[xz-react-video] 推送异常 date=${date}`, e); } }
  }
}
```

- [ ] **Step 2: 写测试（照 lib/xz/generate.test.ts 改：表 xzReactDaily、后缀 -xzreact、断言 voice=小何、seed #react）**

Create `lib/xz/react-generate.test.ts`，覆盖：凭据未配→关闭不推送；全链路成功（断言 `render` 收到 `{seed:"<date>#react", voice:/xiaohe/, bgmVolume:0.25}`、`xz_react_daily` 落 topic/script/video_path、封面落盘、tmp 清理）；封面失败回落原片；幂等短路；render 失败不落 video_path 仍推送；素材过滤空→不 render 仍推送；force 半途失败保旧片；in-flight 并发。用注入 `render` 假实现（写 outPath）。`beforeEach` stub `VOLCANO_TTS_APPID/TOKEN`。参照 `lib/xz/generate.test.ts` 的 `fakeRender`/清理逻辑逐条平移，TEST_DATE 用 `1999-02-02`。

- [ ] **Step 3: 跑测试**

Run: `pnpm test lib/xz/react-generate.test.ts`
Expected: PASS。

- [ ] **Step 4: 提交**

```bash
git add lib/xz/react-generate.ts lib/xz/react-generate.test.ts
git commit -m "feat(xz): 反应梗视频编排（小何音色、seed #react、topic 落库）"
```

---

### Task B6: react-notify 钉钉素材推送

**Files:**
- Create: `lib/xz/react-notify.ts`（基于 `lib/xz/cp-notify.ts` 改写）
- Create: `lib/xz/react-notify.test.ts`

**Interfaces:**
- Produces: `notifyReactAssets(date): Promise<void>`、`buildReactAssetsMarkdown(row): {title,text}`

- [ ] **Step 1: 写实现**

Create `lib/xz/react-notify.ts`：照 `cp-notify.ts` 改——表 `xzReactDaily`、直链变体 `xreact-cover`/`xreact-video`、标题「问山星座反应梗素材」、正文用 `topic` 代替 top3：
```ts
export function buildReactAssetsMarkdown(row: { date: string; topic: string; degraded: boolean; video_path: string }): { title: string; text: string } {
  const base = process.env.PUBLIC_BASE_URL ?? "https://www.wenshanai.com";
  const t = assetToken(row.date);
  const asset = (v: "xreact-cover" | "xreact-video") => `${base}/api/mp-assets/${row.date}?v=${v}&token=${t}`;
  const lines = [
    `### 问山星座反应梗素材 ${row.date}`,
    `**主题：十二星座遇到「${row.topic}」**${row.degraded ? "（⚠️ AI 降级，建议后台重生成）" : ""} · 视频 ${row.video_path ? "✓" : "✗ 未生成，可去后台重试"}`,
    `![反应梗封面](${asset("xreact-cover")})`,
  ];
  if (row.video_path) lines.push(`- [下载视频 mp4](${asset("xreact-video")})`);
  return { title: `问山星座反应梗素材 ${row.date}`, text: lines.join("\n\n") };
}
```
`notifyReactAssets` 读 `xzReactDaily` 行、组消息、`sendMarkdown`、吞一切错误（骨架同 cp-notify）。

- [ ] **Step 2: 写测试**

Create `lib/xz/react-notify.test.ts`：断言 markdown 含主题/topic、含 `v=xreact-cover`、有 video_path 时含 `v=xreact-video` 下载行、degraded 标记；`notifyReactAssets` 行缺失时发警示消息不 throw。

- [ ] **Step 3: 跑测试 + 提交**

Run: `pnpm test lib/xz/react-notify.test.ts`
Expected: PASS。
```bash
git add lib/xz/react-notify.ts lib/xz/react-notify.test.ts
git commit -m "feat(xz): 反应梗钉钉素材推送"
```

---

### Task B7: react-publish 分发

**Files:**
- Create: `lib/xz/react-publish.ts`（基于 `lib/xz/cp-publish.ts` 改写）
- Create: `lib/xz/react-publish.test.ts`（基于 `lib/xz/publish.test.ts` 改写）

**Interfaces:**
- Produces: `publishReactVideo(date, opts?): Promise<{results}>`、`isReactPublishInFlight()`、`buildReactVideoTitle(date)`、`notifyReactPublishResult(date, results)`

- [ ] **Step 1: 写实现**

Create `lib/xz/react-publish.ts`：照 `cp-publish.ts` 改——`content='xzreact'`、`fileName=occult/${date}-xzreact.mp4`、表 `xzReactDaily`、标题 `buildReactVideoTitle`、tags `["星座","搞笑","十二星座"]`、钉钉标题前缀「问山反应梗分发结果」。渠道 `["kuaishou","xiaohongshu"]`。**幂等查询必须 `content='xzreact'` 过滤**（三线互不误短路，核心回归点）。
```ts
export function buildReactVideoTitle(date: string): string {
  const [, m, d] = date.split("-");
  return `十二星座遇到这些事的反应｜${Number(m)}月${Number(d)}日`;
}
```

- [ ] **Step 2: 写测试**

Create `lib/xz/react-publish.test.ts`：照 `lib/xz/publish.test.ts` 平移——SAU 未配关闭；无视频（xz_react_daily 无行或 video_path 空）跳过不进账本；全 ok 幂等短路不推送；单平台失败不传染；force 重发；**幂等查询按 content='xzreact' 过滤**（构造同 date 同 platform 的 content='daily'/'xz' ok 行，断言不被误短路）；in-flight 并发。

- [ ] **Step 3: 跑测试 + 提交**

Run: `pnpm test lib/xz/react-publish.test.ts`
Expected: PASS。
```bash
git add lib/xz/react-publish.ts lib/xz/react-publish.test.ts
git commit -m "feat(xz): 反应梗分发（content=xzreact，三线幂等隔离）"
```

---

### Task B8: internal 路由（regenerate + publish/regenerate）

**Files:**
- Create: `app/api/internal/xz-react/regenerate/route.ts`
- Create: `app/api/internal/xz-react/regenerate/route.test.ts`
- Create: `app/api/internal/xz-react/publish/regenerate/route.ts`
- Create: `app/api/internal/xz-react/publish/regenerate/route.test.ts`

**Interfaces:**
- Consumes: `generateReactVideo`/`isReactVideoInFlight`、`publishReactVideo`/`isReactPublishInFlight`

- [ ] **Step 1: 写实现（照 app/api/internal/xz-cp/ 改）**

`regenerate/route.ts`：照 `app/api/internal/xz-cp/regenerate/route.ts` 改——import `generateReactVideo`/`isReactVideoInFlight`，**目标日=当天**（`toLocaleDateString sv-SE Asia/Shanghai`，**不是明天**，反应梗当天发），日志前缀 `[xz-react-video]`。token 门/404 掩护/400 非法 date/409 in-flight/202 fire-and-forget force:true 逻辑不变。
`publish/regenerate/route.ts`：照 `xz-cp/publish/regenerate` 改——import `publishReactVideo`/`isReactPublishInFlight`，目标日=当天，force 默认 true。

```ts
/** 反应梗目标日=「今天」（Asia/Shanghai）——与运势榜的「明天」相反，勿混 */
function todayShanghai(): string {
  return new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Shanghai" });
}
```

- [ ] **Step 2: 写测试（照 xz-cp 路由测试改，mock generate/publish）**

两个 `route.test.ts` 覆盖：env 未配→404；无/错 token→404；非法 date→400；in-flight→409；正确 token+合法 date→202 且 `generateReactVideo`/`publishReactVideo` 收到 `{force:true}`；无 date→用今天。

- [ ] **Step 3: 跑测试 + 提交**

Run: `pnpm test app/api/internal/xz-react`
Expected: PASS。
```bash
git add app/api/internal/xz-react
git commit -m "feat(api): 反应梗 internal 触发路由（当天口径，token 门 404 掩护）"
```

---

### Task B9: 直链变体 + middleware 放行确认

**Files:**
- Modify: `app/api/mp-assets/[date]/route.ts`（加 `xreact-cover`/`xreact-video`）
- Modify: `app/api/mp-assets/[date]/route.test.ts`（若存在，加断言）
- Verify: `middleware.ts`（`/api/mp-assets/` 已在 PUBLIC_PREFIXES）

**Interfaces:**
- Produces: 直链变体 `xreact-cover`→`data/mp/{date}-xzreact.png`、`xreact-video`→`data/videos/{date}-xzreact.mp4`

- [ ] **Step 1: 替换 xzcp 变体为 xreact**

在 `app/api/mp-assets/[date]/route.ts` 的 `FILE_BY_VARIANT`，把上个 session 加的 `xzcp-cover`/`xzcp-video`（若存在）替换为：
```ts
// 星座反应梗线素材（星座第二条视频线，2026-07-14）
"xreact-cover": (d) => ({ rel: `data/mp/${d}-xzreact.png`, type: "image/png" }),
"xreact-video": (d) => ({ rel: `data/videos/${d}-xzreact.mp4`, type: "video/mp4" }),
```

- [ ] **Step 2: 确认 middleware 放行 + 测试**

Run: `grep -n "mp-assets" middleware.ts`
Expected: `/api/mp-assets/` 在 `PUBLIC_PREFIXES`（已有，无需改）。若 `route.test.ts` 存在，加 `xreact-video` Range 请求断言。
Run: `pnpm test app/api/mp-assets middleware.test.ts`
Expected: PASS。

- [ ] **Step 3: 提交**

```bash
git add app/api/mp-assets
git commit -m "feat(api): mp-assets 加反应梗直链变体 xreact-cover/xreact-video"
```

---

### Task B10: cron 注册 + env 模板

**Files:**
- Modify: `instrumentation.ts`（注册 `xz-react-gen` + `xz-react-publish`）
- Modify: `.env.prod.example`（反应梗 cron + 音色 + 说明）

**Interfaces:**
- Consumes: `generateReactVideo`、`publishReactVideo`、`xzEnabled`（`@/lib/xz/daily-task`）

- [ ] **Step 1: 注册两个 cron（当天口径）**

在 `instrumentation.ts` 的 xz-daily 注册块之后，加：
```ts
// xz-react：星座反应梗（星座第二条视频线，2026-07-14）——当天 11:00 生成 / 12:30 发布（+0-30min 抖动）。
// 目标日=今天（Asia/Shanghai，与运势榜的「明天」相反）；共用 XZ_ENABLED 总开关。
const todayShanghai = (): string => new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Shanghai" });
if (!listRegistered().some((j) => j.name === "xz-react-gen")) {
  const { generateReactVideo } = await import("@/lib/xz/react-generate");
  const { runXzGen } = await import("@/lib/xz/daily-task");
  registerJob({
    name: "xz-react-gen",
    expr: process.env.CRON_XZ_REACT_GEN ?? "0 11 * * *",
    task: async () => { await runXzGen(todayShanghai(), { gen: generateReactVideo }); },
  });
}
if (!listRegistered().some((j) => j.name === "xz-react-publish")) {
  const { publishReactVideo } = await import("@/lib/xz/react-publish");
  const { runXzPublish } = await import("@/lib/xz/daily-task");
  registerJob({
    name: "xz-react-publish",
    expr: process.env.CRON_XZ_REACT_PUBLISH ?? "30 12 * * *",
    task: async () => { await runXzPublish(todayShanghai(), { publish: publishReactVideo }); },
  });
}
```
（复用 `runXzGen`/`runXzPublish` 编排壳——它们只依赖 `XZ_ENABLED` 判定与抖动，与线无关。）

- [ ] **Step 2: env 模板补反应梗段**

在 `.env.prod.example` 星座榜段后加：
```
# ===== 星座反应梗线（xz-react，2026-07-14；星座第二条视频，中午发）=====
# 共用 XZ_ENABLED 总开关；目标日=当天（与运势榜的「明天」相反）
# cron 覆盖（默认 11:00 生成 / 12:30 发布 +0-30min 抖动，Asia/Shanghai）
# CRON_XZ_REACT_GEN=0 11 * * *
# CRON_XZ_REACT_PUBLISH=30 12 * * *
# TTS 音色（默认小何搞笑女声；volcano: 前缀，凭据用 VOLCANO_TTS_*）
# XZ_REACT_TTS_VOICE=volcano:zh_female_xiaohe_uranus_bigtts
```

- [ ] **Step 3: typecheck + 提交**

Run: `pnpm typecheck`
Expected: PASS。
```bash
git add instrumentation.ts .env.prod.example
git commit -m "feat(cron): 注册反应梗 gen 11:00 / publish 12:30（当天口径，XZ_ENABLED 开关）"
```

---

### Task B11: 删除 cp-* 遗留 + 全量绿

**Files:**
- Delete: `lib/xz/cp-attributes.ts`、`cp-script.ts`、`cp-cover-image.ts`、`cp-generate.ts`、`cp-notify.ts`、`cp-publish.ts`
- Delete: `app/api/internal/xz-cp/`（整目录）

- [ ] **Step 1: 删除 cp-* 文件与路由**

Run:
```bash
git rm lib/xz/cp-attributes.ts lib/xz/cp-script.ts lib/xz/cp-cover-image.ts lib/xz/cp-generate.ts lib/xz/cp-notify.ts lib/xz/cp-publish.ts
git rm -r app/api/internal/xz-cp
```

- [ ] **Step 2: 确认无 cp / xzCpDaily / xzcp 残留**

Run: `grep -rn "cp-generate\|cp-publish\|cp-notify\|cp-attributes\|cp-script\|cp-cover\|xzCpDaily\|xz-cp\|xzcp" lib app --include=*.ts`
Expected: 空。

- [ ] **Step 3: 全量 typecheck + test**

Run: `pnpm typecheck && pnpm test`
Expected: 全绿（既有 241+ 用例 + 新增反应梗用例）。修任何红。

- [ ] **Step 4: 提交**

```bash
git add -A
git commit -m "chore(xz): 删除误建的配对默契榜 cp-*（已由反应梗 react-* 取代）"
```

---

### Task C: 部署验证（服务器冒烟三音色 + 素材/BGM 挂载）

**Files:**
- Verify: `Dockerfile`（`apk add ... ffmpeg font-noto-cjk`）、`docker-compose.yml`（素材 + `/app/bgm/{xingzuo,daily}` 只读挂载）

- [ ] **Step 1: 确认镜像字体 + BGM 挂载已在**

Run: `grep -n "font-noto-cjk\|ffmpeg" Dockerfile && grep -n "/app/bgm" docker-compose.yml`
Expected: Dockerfile runner 层含 `ffmpeg font-noto-cjk`；compose 有 `bgm-xingzuo → /app/bgm/xingzuo`（运势榜/反应梗共用）。

- [ ] **Step 2: 服务器配置 env（凭据）**

在服务器 `.env.prod` 确认/补：`VOLCANO_TTS_APPID`、`VOLCANO_TTS_TOKEN`（语音控制台 Access Token，`n_iES…` 形）、`XZ_ENABLED=1`。

- [ ] **Step 3: 部署（rsync + build --no-cache，脱会话）**

按 CLAUDE.md §2「推改动 + 重建」：rsync 全量 → 服务器 `nohup docker compose build --no-cache && docker compose up -d && echo DONE`，轮询 `/tmp` 日志抓 DONE，构建后 `docker builder prune -af`（坑 #19 防磁盘满）。

- [ ] **Step 4: 三线三音色各冒烟一次**

Run（服务器，内部触发，各等生成完看素材 ✓）:
```bash
# 日运（云舟）
curl -sS -X POST http://127.0.0.1:3100/api/internal/mp-daily/video/regenerate -H "x-internal-token: $TOKEN"
# 运势榜（温暖阿虎，不变）
curl -sS -X POST http://127.0.0.1:3100/api/internal/xz/regenerate -H "x-internal-token: $TOKEN"
# 反应梗（小何）
curl -sS -X POST http://127.0.0.1:3100/api/internal/xz-react/regenerate -H "x-internal-token: $TOKEN"
```
Expected: 各 202；约 5-8 分钟后钉钉收到三条素材消息，视频 ✓；人工试听确认云舟/温暖阿虎/小何三个不同声音、字幕无漂移、封面正确。

- [ ] **Step 5: 合并回 main（land）**

三音色冒烟通过后，`feat/native-video-render` 合并 main（或走既有部署流程）。

---

## Self-Review

**Spec coverage：**
- Part A 六模块（§3.2）→ Task A1；编排层改造（§3.5）→ A2；音色定案（§3.4a）→ A3、B5、B10；删 mpt-client（§3.6）→ A2 校验；素材/BGM/镜像（§3.7/3.8）→ Task C。✓
- Part B 反应梗：数据（§4.2）→ B2/B3；落库产物（§4.3）→ B1/B4/B5/B6/B7/B8/B9/B10；cp-* 改写（§4.4）→ 贯穿 B1-B11。✓
- 三线幂等隔离（Global Constraints）→ B7 显式测 content 过滤。✓
- 测试口径（§5）→ 每任务含测试步。✓ 迁移（§6）→ B1。✓ 非目标（§7：不做 admin CRUD、不第三条、不动运势榜内容、不留 edge 回落）→ 计划未引入。✓

**偏差记录：**
- spec §4.3 的 `reactions_json` 按 YAGNI 去掉（B1 已注明）——封面只用 topic。
- 反应梗 BGM 与运势榜共用 `xingzuo/` 目录、错位 +1（B5）；spec 未细化 BGM 目录，此为落地决策。

**Placeholder scan：** 无 TBD/TODO；B4/B5/B6/B7/B8/B9 的「照 X 改写」均给出关键差异代码 + 明确改动点（源文件在工作区可打开）。✓

**Type consistency：** `renderVideo`/`RenderFn`/`RenderRequest` 跨 A1→B5 一致；`generateReactVideo`/`isReactVideoInFlight`/`publishReactVideo`/`isReactPublishInFlight` 命名在 B5/B7/B8/B10 一致；表名 `xzReactDaily`、直链变体 `xreact-cover|xreact-video`、content `xzreact` 全程一致。✓
