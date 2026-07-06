# 日运视频 Phase 2（每日自动生成 + admin 交付） — 设计 spec

- 日期：2026-07-07
- 前置：P1（`2026-07-06-daily-video-p1-design.md`）已完成——生产机 8G、MPT 部署、42 条山+玄学素材库、样片管线通。用户选定**新素材男声**（`zh-CN-YunxiNeural-Male` + 山/玄学素材 + 「我是问山」口播）为固定风格。
- 决策记录：自动发布（视频号/抖音/小红书）官方 API 对个人不可得，RPA 方案（social-auto-upload）列为 P3；**本期发布仍人工**（admin 下载 → 各平台创作者后台上传）。

## 1. 目标与非目标

**目标**

1. 每日凌晨自动生成当日日运短视频：cron `01:00`（错开 00:30 文章生成）→ 口播稿 AI 改写 → MPT 合成 → 产物落 `data/videos/{date}.mp4` → 记录 `mp_articles.video_path`。
2. admin `/admin/mp-daily` 页新增「日运视频」区块：`<video>` 预览 + 下载 + 手动重新生成。
3. 全链路降级安全：视频任何环节失败不影响文章线；admin 显示缺失状态可手动重试。

**非目标（YAGNI）**

- 不做自动发布（P3：social-auto-upload RPA，前置依赖用户注册各平台账号）。
- 不做视频保留/清理策略（30MB/天 × 2 年 ≈ 22G，磁盘余 65G，够）。
- 不做多风格/多音色（固定新素材男声）。
- 不改 MPT 本身（config.toml、素材库沿用现状；素材增删只动服务器目录，代码零改动——见 §4 素材清单动态读取）。

## 2. 架构总览

```
cron mp-daily-video @ 01:00 (Asia/Shanghai)
  └─ generateDailyVideo(date)                    lib/video/generate.ts
       ├─ ensureTodayArticle()                   已有，文章缺失兜底
       ├─ 读 mp_articles.ai_text + 当日干支/宜忌/幸运属性
       ├─ buildVideoScript(content, ai)          lib/video/script.ts — ARK 一次调用，fallback 用确定性拼稿
       ├─ listMaterials()                        lib/video/materials.ts — readdir 只读挂载的素材目录
       ├─ mptClient.submit(payload)              lib/video/mpt-client.ts — POST /api/v1/videos
       ├─ mptClient.poll(taskId)                 每 30s GET /api/v1/tasks/{id}，上限 40 分钟
       ├─ mptClient.download(taskId) → data/videos/{date}.mp4
       └─ UPDATE mp_articles SET video_path

admin /admin/mp-daily
  ├─ 「日运视频」区块：<video> 预览 + 下载 + VideoRegenerateButton
  ├─ GET  /api/admin/mp-daily/video/[date]       视频文件 serving（带 Range 支持）
  └─ POST /api/admin/mp-daily/video/regenerate   手动触发 generateDailyVideo(force)
```

**新文件**

| 文件 | 职责 |
|---|---|
| `lib/video/script.ts` | 口播稿：AI prompt（固化样片风格）+ 确定性 fallback 拼稿 |
| `lib/video/materials.ts` | 素材清单：readdir `MPT_MATERIALS_DIR`，映射为 MPT 容器内路径 |
| `lib/video/mpt-client.ts` | MPT HTTP 客户端：submit / poll / download，全部可注入测试 |
| `lib/video/generate.ts` | 编排 `generateDailyVideo(date, opts)`，幂等 + 降级 |
| `db/migrations-sqlite/0005_add_mp_article_video.sql` | `mp_articles` 加 `video_path` 列 |
| `app/api/admin/mp-daily/video/[date]/route.ts` | admin 视频 serving |
| `app/api/admin/mp-daily/video/regenerate/route.ts` | admin 手动重试 |
| `app/admin/mp-daily/_components/VideoRegenerateButton.tsx` | 重试按钮（仿 RegenerateButton） |

修改：`lib/db/schema.ts`（mpArticles 加列）、`instrumentation.ts`（注册第二个 cron job）、`app/admin/mp-daily/page.tsx`（视频区块）、服务器两份 compose（§7）。

## 3. 数据模型

`mp_articles` 加一列（迁移 `0005_add_mp_article_video.sql`）：

```sql
ALTER TABLE mp_articles ADD COLUMN video_path TEXT NOT NULL DEFAULT '';
```

- `video_path`：相对路径 `data/videos/{date}.mp4`；空串 = 未生成/失败（与 `card_image_path` 空串语义一致）。
- schema.ts 同步：`video_path: text("video_path").notNull().default("")`。

## 4. 各模块设计

### 4.1 口播稿 `lib/video/script.ts`

```ts
buildVideoScript(input: { date, ganzhi, lunarLabel, aiText, attributes }, ai: AiFn): Promise<{ script: string; degraded: boolean }>
```

（`lunarLabel` 如「农历五月廿二」，用 lunar-javascript 从 date 计算，与 `getAlmanac` 同源。）

- **AI 路径**：一次 `chat()`（非流式）。prompt 固化样片人工稿风格，把样片稿全文作为 few-shot 示例：
  - 结构：日期+干支+农历开场 → 「今天的关键词，是 X」→ 事业/财运/感情三段（各 1-2 句，口语、短句、给可执行建议）→ 幸运色/数字/方位 → 吉时提示 → 固定结尾「我是问山，每天一分钟，看清今天的运势。我们明天见。」
  - 长度 220-260 字（≈50 秒口播）；禁止书面语、禁止吉凶断言、禁止提 AI。
  - 输入素材 = `mp_articles.ai_text`（当日已生成的书面日运）+ 干支/宜忌/幸运属性（复用 `buildArticleContent` 的确定性计算）。
- **失败判定**：`isAiFallback(text)` 或抛错（沿用 CLAUDE.md 坑 #15 教训，绝不看 tokensUsed）。
- **fallback**：确定性拼稿——用 `FALLBACK_SECTIONS` 同源的口语化模板 + 幸运属性 + 固定结尾，保证任何情况下都有可用稿（`degraded: true` 仅记日志，不阻塞合成）。

### 4.2 素材清单 `lib/video/materials.ts`

- 主应用容器新增**只读挂载**：`~/MoneyPrinterTurbo/storage/local_videos` → `/app/mpt-materials`（§7）。
- `listMaterials(): Promise<string[]>`：readdir `process.env.MPT_MATERIALS_DIR ?? "/app/mpt-materials"`，过滤 `.mp4`，映射为 MPT 容器内路径 `/MoneyPrinterTurbo/storage/local_videos/{name}`（MPT 路径白名单要求）。
- 目录缺失/为空 → throw（generate.ts 捕获后标失败）；服务器素材增删自动生效，代码零改动。

### 4.3 MPT 客户端 `lib/video/mpt-client.ts`

- Base URL：`process.env.MPT_API_BASE_URL`。**未配置 = 视频功能整体关闭**（本地 dev、测试环境天然跳过，cron 任务体直接 return + log）。生产值 `http://moneyprinterturbo-api:8080`（docker 网络互通，§7）。
- `submit(script, materials)` → `POST {base}/api/v1/videos`，payload 固化样片参数（P1 验证过的整套）：

```jsonc
{
  "video_subject": "今日运势 {ganzhi}日",
  "video_script": "<口播稿全文>",          // 自备稿，跳过 MPT 内置 LLM
  "video_aspect": "9:16",
  "video_concat_mode": "random",
  "video_clip_duration": 4,
  "video_source": "local",
  "video_materials": [{ "provider": "local", "url": "<容器内路径>", "duration": 0 }, ...],
  "voice_name": "zh-CN-YunxiNeural-Male",
  "voice_rate": 1.0,
  "bgm_type": "random",
  "bgm_volume": 0.2,
  "subtitle_enabled": true,
  "subtitle_position": "bottom",
  "font_size": 60,
  "n_threads": 2,
  "video_count": 1
}
```

- `poll(taskId)`：`GET {base}/api/v1/tasks/{taskId}`，间隔 30s，`state` 完成/失败判定；总时长超 `MPT_TIMEOUT_MS`（默认 40 分钟）→ 判失败（P1 实测 52s 片 ≈11 分钟，40 分钟是 3 倍余量）。
- `download(taskId, dest)`：`GET {base}/tasks/{taskId}/final-1.mp4` 流式写 `dest`（MPT 静态挂载了 storage/tasks；不依赖响应里的 endpoint 拼出的 URL——config `endpoint=""` 时那个 host 在容器网络里不可达，路径模式自己拼）。
- 所有请求 fetch + AbortController 超时（单请求 60s，下载 10 分钟）。

### 4.4 编排 `lib/video/generate.ts`

```ts
generateDailyVideo(date: string, opts?: { force?: boolean; ai?: AiFn; mpt?: MptClient; materials?: () => Promise<string[]> }): Promise<{ created: boolean }>
```

流程与降级（模式对齐 `generateDailyArticle`）：

1. `MPT_API_BASE_URL` 未配置 → log + `{ created: false }`（功能关闭）。
2. 幂等：`mp_articles.video_path` 非空且非 force → 短路。
3. `ensureTodayArticle()` 兜底后读 `mp_articles` 行；仍缺失 → log + 失败返回（不自造内容）。
4. 口播稿（4.1，内部自带 fallback，永不阻塞）→ 素材（4.2）→ submit → poll → mkdir `data/videos/` → download → `UPDATE mp_articles SET video_path`。
5. 任何环节抛错：`console.error("[mp-video] ...")` + `{ created: false }`，**不外抛**（cron 落账层 logCronRun 记 ok，失败细节看日志；admin 页以 video_path 空串呈现「未生成」）。
6. 全程日志前缀 `[mp-video]`，记录 taskId 与耗时 ms。

### 4.5 cron 注册（`instrumentation.ts`）

- `registerJob({ name: "mp-daily-video", expr: process.env.CRON_DAILY_VIDEO ?? "0 1 * * *", task: () => generateDailyVideo(getDayPillar().date) })`，与 mp-daily-article 同样的 dev 热重载查重。
- **不做启动补跑**（与文章线不同）：补跑一条视频要占 CPU 15-20 分钟，白天容器重启会挤压 C 端；漏了当天用 admin 手动重试。

### 4.6 admin 交付

**页面**（`app/admin/mp-daily/page.tsx` 加区块，置于小红书素材之后）：

- `video_path` 非空：`<video controls preload="metadata" src="/api/admin/mp-daily/video/{date}" style={{maxWidth:320}}>` + 「下载视频」链接（`download` 属性）+ 发布 SOP 三行提示（视频号/抖音/小红书创作者后台人工上传；自动发布 P3 再说）+ VideoRegenerateButton。
- `video_path` 空串：「今日视频未生成」+ VideoRegenerateButton（POST regenerate）。

**serving route** `GET /api/admin/mp-daily/video/[date]`：

- 鉴权同 card route：`requireUserId` + `isAdminUser`（非白名单 404 掩护）；date 正则校验。
- 读 `data/videos/{date}.mp4`；**支持单段 Range 请求**（`<video>` 拖动进度条必需）：有 `range` 头回 206 + `content-range`，无则 200 全量；`content-type: video/mp4`。文件缺失 404。

**regenerate route** `POST /api/admin/mp-daily/video/regenerate`：

- 鉴权同上；body `{ date? }`（缺省今日）。
- **异步触发，立即 202**（与文章 regenerate 的同步模式刻意不同：合成 10-20 分钟，同步挂请求必被中转机反代超时砍断）。route 里 `generateDailyVideo(date, { force: true }).catch(log)` 不 await，返回 `{ accepted: true }`；前端提示「已开始生成，约 15 分钟后刷新本页查看」。结果以 `video_path` 是否落库为准（成功落路径 / 失败保持空串 + 服务端日志）。
- 串行防重：模块级 in-flight 标记（`generate.ts` 内维护，cron 触发同样受控），已有任务在跑时返回 409「已有生成任务进行中」。

## 5. 错误处理汇总

| 环节 | 失败表现 | 处理 |
|---|---|---|
| MPT_API_BASE_URL 未配 | — | 功能关闭，log 一行，静默跳过 |
| 文章行缺失（00:30 也失败） | ensureTodayArticle 后仍无 | log + 失败，admin 先重生成文章 |
| 口播稿 AI 失败 | isAiFallback / throw | 确定性 fallback 稿继续合成（degraded 记日志） |
| 素材目录缺失/空 | readdir throw | 失败返回，log 指向挂载检查 |
| MPT submit/poll 失败、超 40 分钟 | HTTP 错误 / 超时 | 失败返回，log taskId |
| 下载/写盘失败 | fetch/fs throw | 失败返回，video_path 保持空串 |
| 并发 regenerate | in-flight 标记 | 409 |

原则：视频线是文章线的**下游附属**，任何失败都不回写/污染文章字段，不外抛崩 cron。

## 6. 测试

- `lib/video/script.test.ts`：AI 正常 → 结构含固定结尾/长度约束提示；isAiFallback / throw → fallback 稿 + degraded。
- `lib/video/materials.test.ts`：临时目录 fixture → 过滤非 mp4、映射容器路径；目录缺失 throw。
- `lib/video/mpt-client.test.ts`：注入 fake fetch → submit payload 快照（关键字段）、poll 完成/失败/超时、download 写文件。
- `lib/video/generate.test.ts`：未配 base URL 跳过；幂等短路；成功链路落 video_path；各环节失败不外抛且 video_path 为空。
- 两个 route 测试：鉴权矩阵（未登录 401 / 非 admin 404）、Range 206/200、regenerate 409。
- admin page 测试：video_path 有/无两态渲染。

## 7. 部署（服务器操作，非代码）

1. **docker 网络打通**：`~/MoneyPrinterTurbo/docker-compose.prod.yml` 的 api 服务加入 occult 网络：

```yaml
services:
  api:
    networks: [default, occult]
networks:
  occult:
    external: true
    name: occult_default   # 以 docker network ls 实际名为准
```

2. **主应用 compose**（`~/occult/docker-compose.yml`）：加只读素材卷 `~/MoneyPrinterTurbo/storage/local_videos:/app/mpt-materials:ro`；`data/videos/` 随现有 `data` 卷自动持久化。
3. **`.env.prod` 增量**：`MPT_API_BASE_URL=http://moneyprinterturbo-api:8080`（可选覆盖 `CRON_DAILY_VIDEO` / `MPT_TIMEOUT_MS` / `MPT_MATERIALS_DIR`）；`.env.prod.example` 同步。
4. 迁移 0005 随容器启动自动跑（现有 db:migrate 启动链）。
5. 验证：容器内 `wget -qO- http://moneyprinterturbo-api:8080/docs` 200 → admin 页手动「重新生成视频」跑通一条 → 次日 01:00 cron 自动产出 → `cron_runs` 有 `mp-daily-video` ok 行。
6. 安全复核：MPT 8080/8501 仍只绑宿主 127.0.0.1，加入 docker 网络不改变公网暴露面；video route 有 admin 鉴权。

## 8. P3 候选（本期不做）

- social-auto-upload（RPA）自动发布：前置 = 用户注册视频号/抖音/小红书「问山」账号 + 首次扫码登录；admin 页发布状态 + cookie 过期提醒。
- 视频文件保留策略（磁盘接近阈值时再做）。
