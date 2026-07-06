# 公众号每日日运文章跑批 — 设计 spec

- 日期：2026-07-06
- 背景：增长线第二期。公众号（个人订阅号，未认证）做每日日运图文群发，「阅读原文」导流回 https://demo.aifuturex.com。未认证订阅号**没有群发/发布 API 权限**，最终发布必须人工在公众号后台操作，因此工程边界 = 每日自动生成一篇排版好的文章内容包，admin 页一键复制。
- 上期交付：分享回流闭环（`2026-07-06-share-landing-design.md`）。本期同时激活 cron 基建，为下一期 PWA 日运推送铺路。

## 1. 目标与非目标

**目标**
1. 每天 00:30（Asia/Shanghai）自动生成当日日运文章：确定性数据（干支/宜忌/幸运八属性）+ AI 通用解读段落 + 日运卡片配图（含站点 QR）。
2. `/admin/mp-daily` 管理页：白名单手机号可见，文章预览 + 一键复制富文本 + 卡片图下载 + 重新生成 + 最近 7 天历史。
3. 激活 `lib/cron` stub → node-cron 真调度，含启动补跑兜底。

**非目标（YAGNI）**
- 不做公众号 API 对接（未认证号无权限；`lib/wechat/token-store` 保持闲置）。
- 不做消息自动回复 / 开发者模式回调（用户未选）。
- 不做按用户个性化的文章（公众号文章是面向所有读者的通用日运）。
- 不做多篇/多号管理。

## 2. 架构与数据流

```
node-cron "30 0 * * *" (CRON_TZ=Asia/Shanghai)
        │                                启动补跑：instrumentation → startCron()
        ▼                                后 ensureTodayArticle()（今日行缺失即生成）
generateDailyArticle(date)
        │
        ├─ ① 确定性数据（零成本，纯函数）
        │     getDayPillar(date)              → 当日干支（lib/bazi/today）
        │     lunar-javascript Lunar.getDayYi/getDayJi → 宜忌（各取前 4 项）
        │     computeAttributes(dayPillar)    → 幸运八属性（lib/fortune/attributes）
        ├─ ② AI 解读（1 次非流式 chat()，temperature 默认）
        │     prompt：当日干支+五行+宜忌 → 300-500 字通用向解读，
        │     分「事业 / 财运 / 感情」三段，口吻与站内日运一致
        │     失败 → buildReadingFallback 风格的确定性文案，degraded=true
        ├─ ③ 卡片图 renderMpCardToBuffer()
        │     竖版 PNG：日期+干支 / 幸运色·数字·方位 / 底部 QR（PUBLIC_BASE_URL）+CTA
        │     复用 lib/canvas/slip-render 的字体注册/QR/画圆点既有手法
        │     写文件 data/mp/{date}.png（数据卷内，随卷持久化）
        └─ ④ 组装 inline-style HTML → upsert mp_articles
```

- 模块划分（均在 `lib/mp/`，互相独立可测）：
  - `article-content.ts` — 纯函数：date → `{ ganzhi, yi, ji, attributes, aiText, degraded }`（AI 调用注入为参数，便于测试）
  - `article-html.ts` — 纯函数：content → 微信编辑器可粘贴的 inline-style HTML 字符串（`<section style="...">`，不依赖外部 CSS/class；图片位置放占位说明文字，图片由人工在编辑器单独上传——微信编辑器粘贴 HTML 不带外链图）
  - `card-image.ts` — `renderMpCardToBuffer(input): Promise<Buffer>`
  - `generate.ts` — 编排 ①-④ + 落库 + `ensureTodayArticle()`
- cron 激活（`lib/cron/index.ts`）：`startCron()` 用 node-cron 按注册表调度，`CRON_TZ` env（默认 Asia/Shanghai）。任务执行包 try/catch + console.error，单次失败不崩进程、等下一窗口或人工重新生成。
- 任务注册点：`instrumentation.ts` register() 内 `registerJob({ name: "mp-daily-article", expr: "30 0 * * *", task })` 后 `startCron()`，随后 `void ensureTodayArticle()`（不 await，不阻塞启动）。

## 3. 数据模型

新表 `mp_articles`（迁移 `0004_add_mp_articles.sql`，沿用 0003 手工裁剪经验——只含本表 CREATE TABLE，snapshot 入库）：

| 列 | 类型 | 说明 |
|---|---|---|
| date | text PK | "2026-07-07"（唯一键=幂等键） |
| content_html | text NOT NULL | 完整文章 HTML |
| ai_text | text NOT NULL | AI 解读原文（重新生成时对比用） |
| degraded | integer NOT NULL default 0 | AI 失败用了 fallback |
| card_image_path | text NOT NULL | "data/mp/2026-07-07.png" |
| created_at | text default CURRENT_TIMESTAMP | |

- 幂等：`generateDailyArticle` 先查 date 行，存在且非 force 直接返回（cron 与启动补跑撞车安全）；`force=true`（重新生成按钮）走 upsert 覆盖。
- 卡片图放文件系统不放 BLOB：与 slip-image 同哲学，data 卷已持久化，DB 保持轻。

## 4. admin 页与 API

- `GET /admin/mp-daily`（RSC，登录墙内）：
  - 权限：`requireUserId` + 查 users.phone ∈ env `ADMIN_PHONES`（逗号分隔白名单，如 `+8613800000001,+86139...`）。未登录走既有登录墙；已登录非白名单 → `notFound()`（404 掩护，不暴露页面存在）。
  - 内容：当日文章渲染预览、`degraded` 黄条提示、「复制全文」（navigator.clipboard.write ClipboardItem text/html，降级 execCommand）、卡片图 `<img>` + 下载链接、最近 7 天列表（点开看历史）。
- `POST /api/admin/mp-daily/regenerate`：同白名单校验（非白名单 404）；body `{ date? }` 缺省今日；调 `generateDailyArticle(date, { force: true })`；返回 `{ ok, degraded }`。此 LLM 调用为系统调用，**不记** rate_limit_events（用户配额表，无归属 user）。
- 卡片图访问：`GET /api/admin/mp-daily/card/[date]` 白名单校验后读 `data/mp/{date}.png` 返回（不走 public 静态目录，避免未授权访问）。

## 5. env 变更

| 变量 | 必填 | 说明 |
|---|---|---|
| ADMIN_PHONES | prod 必填 | 逗号分隔手机号白名单（E.164，与 users.phone 存储格式一致） |
| CRON_TZ | 否 | 默认 "Asia/Shanghai" |

`.env.prod.example` 同步补充。env.ts zod schema 增加（ADMIN_PHONES 允许空串=全拒，dev 不配则 admin 页恒 404，不影响其他功能）。

## 6. 错误处理

- **AI 失败/超时**：捕获后落 fallback 文案 + degraded=1，文章永远生成得出来（跑批不空窗）。
- **canvas/字体失败**：卡片图失败不阻塞文章——card_image_path 置空串，admin 页隐藏图片区并提示；文章文字部分照常可复制。
- **cron 任务异常**：try/catch 包整个 task，console.error 带 `[mp-daily]` 前缀（与 `[slip-share]` 同风格，可 grep 容器日志）。
- **启动补跑**：fire-and-forget，失败仅打日志；用户随时可在 admin 页手动重新生成兜底。
- **data/mp 目录**：生成时 `mkdir recursive`，不依赖预建。

## 7. 测试

1. `article-content` 单测：给定 date（AI 注入 stub）→ 干支/宜忌/属性正确；AI 抛错 → fallback + degraded。
2. `article-html` 单测：inline-style 输出、无 class/外部依赖、含全部数据段。
3. `generate` 集成：幂等（已存在不重跑 AI stub）、force 覆盖、卡片失败不阻塞。
4. cron：registerJob 重名 throw（既有）、startCron 用 fake timer 验证按 expr 触发注册任务、`ensureTodayArticle` 缺行才生成。
5. admin 权限：未登录 → 登录墙行为；登录非白名单 → 404；白名单 → 200。regenerate 同矩阵。
6. 全量回归 `pnpm typecheck && pnpm test` 不掉。

## 8. 部署与验证

- 新依赖 node-cron → rsync + `--no-cache` 重建（新机 140.143.168.131，见 CLAUDE.md §2）。
- `.env.prod` 加 ADMIN_PHONES（含用户真实手机号）。
- 上线验证：容器日志出现 `[cron] scheduled mp-daily-article`；`/admin/mp-daily` 白名单账号可见当日文章（启动补跑应已生成）；非白名单账号 404；次日 00:30 后确认 cron 行落库。
- 人工流程（文档写进 admin 页顶部提示）：复制全文 → 公众号后台新建图文 → 粘贴 → 上传卡片图为封面/首图 → 「阅读原文」填 `https://demo.aifuturex.com?src=mp` → 群发。

## 9. 小红书笔记素材（拉新线，2026-07-06 追加）

跑批在公众号文章之外**同批产出**小红书日更笔记素材（拉新主渠道：品类流量池大、用户画像重合、复用同一内容管线边际成本≈0）：

- **文案** `buildXhsNote(content)`（纯函数）：标题 ≤20 字（含日期+干支+一个 emoji）、正文（AI 解读精简 + 幸运三属性 + 一句互动引导）、固定话题标签组（`#今日运势 #每日黄历 #玄学日常 #幸运色`）。存 `mp_articles.xhs_text`（title/body/tags 拼成一段可直接粘贴的纯文本）。
- **竖图** 1242×1656（3:4 小红书主流版式）：风格与横版卡一致（米色底/紫墨字/幸运色圆点）。**不烧 QR**——小红书对站外导流审核严，底部只放「轻运 · demo.aifuturex.com」文字水印。存 `data/mp/{date}-xhs.png` → `mp_articles.xhs_image_path`。
- **降级**：与卡片图同哲学——小红书素材生成失败不阻塞文章，对应字段空串，admin 页隐藏该区块。
- **admin 页**：新增「小红书」区块——复制文案（纯文本）+ 竖图预览/下载（卡片图 API 加 `?v=xhs` 变体）。
- **发布**：人工（小红书无个人发布 API），流程提示写进 admin 页。

## 10. 埋点

沿用 console 行埋点：`[mp-daily] generate date=... degraded=... ms=...`、`[mp-daily] regenerate ...`。导流效果看 `?src=mp`，复用分享回流的 convert 埋点链路，需两处小改：
1. `Step3Confirm` 的 src 透传（现在从 `window.location.search` 读并拼到 POST/PUT URL）确认对 `src=mp` 同样生效——若实现里写死了 `share` 则放宽为透传任意 src 白名单值；
2. `/api/me/profiles`（POST 与 `[id]` PUT）目前判定 `src === "share"` 才记 convert，放宽为 `src ∈ {"share","mp"}`，日志行带上 src 值以便分渠道 grep。

## 实现偏差记录（2026-07-06 合并时）

1. **公众号卡片图实现为横版 900×500 右侧 QR**，spec §2 原写「竖版 PNG…底部 QR」。设计阶段即改：公众号图文正文是横向排版容器，横版卡片更适合直接当文章内插图（竖版会被压得很窄），QR 挪到右侧留出左侧文案区。小红书素材（§9）仍按 spec 走竖版 1242×1656、不烧 QR。
2. **admin 页 7 天历史为日期列表，无点开查看**（descope，非本期范围）。需要看某天历史文章内容，当前只能带 `date` 参数调 `POST /api/admin/mp-daily/regenerate` 重生成后在页面查看当日文章；补「点开查看历史文章详情」列入下期候选。
3. **归因入口 src 透传经首页白名单收口**：公众号/小红书流量落地 `https://demo.aifuturex.com?src=mp`（或分享回流 `?src=mp`/`?src=share`），首页 `app/page.tsx` 是落地后的第一站——之前只有 `Step3Confirm` 和 `/api/me/profiles*` 做了白名单判断，首页两处 onboarding 跳转（未建档 `redirect`、占位档「继续完善信息」`Link`）漏了透传，src 在此断链。修复：抽出 `lib/observability/src-param.ts` 的 `srcQueryString()` 纯函数作为白名单单一来源，首页读 Next.js `searchParams` 后拼进两个 onboarding 目标，`Step3Confirm` 同步换成调用同一函数（原地重复的白名单判断收敛为一处）。
