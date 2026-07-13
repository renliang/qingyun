# 视频线去 MPT 化 + 星座反应梗视频线（设计）

> 2026-07-14 · 状态：设计已确认，待写实施计划
> 关联：[daily-video-p2](2026-07-07-daily-video-p2-design.md)、[xz-daily-video](2026-07-11-xz-daily-video-design.md)、[xhs-growth-pivot](2026-07-09-xhs-growth-pivot-design.md)

## 1. 背景与目标

现有两条视频线（日运 `lib/video/generate.ts`、星座运势榜 `lib/xz/generate.ts`）都靠 HTTP 调隔壁 MoneyPrinterTurbo（MPT）容器合成：`lib/video/mpt-client.ts` 走 submit → 轮询（默认 40 分钟超时）→ download。这条链的代价：

- 依赖一个 2.1GB 的 Python 服务 + moviepy，2C8G 机上与 C 端抢资源；
- 路径白名单、`config.toml` 凭据、`ops/mpt-patches/voice.py` bind-mount 补丁一堆隐性耦合；
- 单条合成 ~11 分钟。

**目标一（Part A）**：砍掉 MPT 接口，主应用容器内用原生 ffmpeg 直接产出实际视频。

**目标二（Part B）**：星座线从「每天一条」扩到「每天两条」，第二条是**反应梗**内容型（「十二星座遇到 X 的反应」），与运势榜不同质，中午发。

## 2. 需求确认（已与用户逐一澄清）

| 决策点 | 结论 |
|---|---|
| 合成方式 | 主应用内原生合成，去 MPT 接口 |
| 合成引擎 | 单遍 ffmpeg `filter_complex`（无 Python 依赖） |
| TTS 失败回落 | **失败即当次失败**，无 edge 兜底（声音风格恒定，失败由钉钉 ✗ 可见） |
| 第二条星座视频形态 | 反应梗「十二星座遇到 X 的反应」（不做同质化的运势/配对） |
| 反应梗选题池 | 内置 30+ 生活场景，date 种子确定性轮转 |
| 反应梗发布时段 | 中午 12:30 + 0-30min 抖动（与晚间运势榜错开 6 小时） |
| 旧「配对默契榜」草稿（cp-*） | 改写成反应梗 react-*（骨架平移，换数据层与口播） |

## 3. Part A：原生 ffmpeg 合成管线（`lib/video/render/`）

### 3.1 数据流

```
口播稿 ──> tts.ts ──────> 完整 WAV + 逐句精确时间轴（毫秒）
              │              │
              │              ├─> subtitle.ts ──> ASS 字幕文件
素材清单 ─────┼──────────────┤
BGM ─────────┼──────────────┼─> compose.ts ──> ffmpeg 参数（纯函数）
              │              │
              └─> index.ts（renderVideo 编排）──> ffmpeg 单遍 ──> outPath
```

### 3.2 模块清单

| 模块 | 职责 | 关键接口 | 依赖 |
|---|---|---|---|
| `split.ts` | 口播稿按中英标点/换行分句，数字间小数点不切 | `splitSentences(text): string[]` | — |
| `wav.ts` | WAV(RIFF/PCM) 解析与组装 | `parseWavPcm(buf)`, `buildWav(pcm, rate, ch, bits)` | — |
| `tts.ts` | 火山 openspeech `/api/v1/tts` **逐句**合成 | `synthesizeVolcano(script, opts): {wav, timings, durationMs}` | wav, split |
| `subtitle.ts` | 逐句时间轴 → ASS 字幕 | `buildAss(timings, opts): string`, `assTime(ms)` | — |
| `compose.ts` | 纯函数拼 ffmpeg 参数 + 素材种子洗牌 | `buildComposeArgs(opts): string[]`, `selectClips`, `classifyClip`, `filterPath` | — |
| `bgm.ts` | BGM 目录约定与日运 BGM 选取 | `bgmDir()`, `pickDailyBgm(date)` | — |
| `index.ts` | `renderVideo()` 编排 + 开关 + 线程解析 | `renderVideo(req, deps)`, `isRenderConfigured()`, `resolveThreads()` | 全部 |

### 3.3 关键设计点

**TTS 逐句 + PCM 计时（移植 MPT 教训）**：火山 v1 接口不返回字级时间戳，整段合成 + 字符比例估时会字幕漂移。按 `splitSentences` 分句逐句合成，每句用返回 WAV 的 PCM 样本数精确计时（100ns 级零累计误差）。**必须 wav 不能 mp3**：mp3 帧填充使真实解码时长比标称多 ~100ms，逐句累计漂移 1s+（2026-07-13 silencedetect 实测，已在补丁注释记录）。分句同时是 TTS 单元和字幕行单元——同源切分才能对齐。

**TTS 失败即当次失败**：单句两次重试仍败 → 整体 `throw`，无 edge 回落。由编排层 catch-all 落失败态、钉钉 ✗ 可见。

**ffmpeg 单遍**：一条命令完成 素材缩放裁剪 1080×1920 → 图片走 `zoompan` 慢推运镜（替代 MPT 的 `.jpg.mp4` 运镜缓存）→ `concat` 拼接 → `ass` 烧字幕 → 口播 `apad` 垫尾 + BGM `amix`（`duration=first` 以口播为准截断）。视频素材 `-stream_loop -1 -t` 兜短片。素材用 date 种子 FNV-1a→mulberry32 洗牌（同日重跑构成一致）。

**字幕样式**（平移 MPT 最终形态）：ASS，白字 `&H00FFFFFF` + 黑描边 1.5、无背景块、字号 56、Alignment=8 顶部居中、距顶 70%（bottom 贴底被快手/小红书 UI 盖住，2026-07-10 修）。字体 `Noto Sans CJK SC`，镜像 `apk add font-noto-cjk` 提供，libass 直接烧。

**filtergraph 路径转义**：值内单引号包裹保护 `:,;[]`，路径归一正斜杠；tmp 路径出现单引号则快速失败（转义链路脆，不硬扛）。

### 3.4 开关与环境

| 变量 | 语义 | 默认 |
|---|---|---|
| `VOLCANO_TTS_APPID` + `VOLCANO_TTS_TOKEN` | 火山豆包 TTS 凭据，**成对配置才开启视频线**（替代旧 `MPT_API_BASE_URL` 语义） | 未配 = 视频线整体关闭 |
| `MPT_MATERIALS_DIR` | 素材目录（容器只读挂载点，目录名沿历史） | `/app/mpt-materials` |
| `BGM_DIR` | BGM 根目录（`xingzuo/` 运势榜与反应梗、`daily/` 日运可选） | `/app/bgm` |
| `VIDEO_FFMPEG_THREADS` | ffmpeg 编码线程数（2C 机让核） | 1 |
| `DAILY_TTS_VOICE` / `XZ_TTS_VOICE` / `XZ_REACT_TTS_VOICE` | 各线音色（`volcano:` 前缀，env 可覆盖默认值） | 见 §3.4a 三线三音色 |

⚠️ `VOLCANO_TTS_TOKEN` 是语音控制台「服务接口认证信息」的 Access Token（`n_iES…` 形），不是方舟 ARK 的 UUID 形 API Key——填错报 401 `load grant: requested grant not found`。

### 3.4a 三线三音色（2026-07-14 定案，控制台一手验证）

三条线用三个**不重复**的音色，调性区分明确；均为豆包 TTS 2.0（`uranus_bigtts`）系列、模型统一。voice_type 已在火山语音控制台音色库逐一验证（非文档推断）。**明日星座运势榜保持现状不变**（用户确认），只改日运、只给反应梗新配。

| 视频线 | 调性 | 音色 | 默认 voice_type（代码默认值，`volcano:` 前缀） | 变更 |
|---|---|---|---|---|
| 日运运势 | 老成/磁性 | 云舟 2.0 | `volcano:zh_male_m191_uranus_bigtts` | 从温暖阿虎改云舟 |
| 明日星座运势榜 | （不变） | 温暖阿虎 | `volcano:zh_male_wennuanahu_uranus_bigtts` | **不变** |
| 星座反应梗 | 活泼/搞笑 | 小何 2.0 | `volcano:zh_female_xiaohe_uranus_bigtts` | 新线新配 |

只有日运的默认音色变化（`DAILY_TTS_VOICE` 默认值改云舟）；运势榜 `XZ_TTS_VOICE` 默认值不动。上线前对云舟、小何两个新音色各冒烟合成一句核对可用性（音色需账号已开通大模型语音合成服务，按量计费）。

### 3.5 编排层改动（`generate.ts` / `xz/generate.ts`）

保留全部既有语义：文章/榜单幂等短路、in-flight 守卫、口播稿 AI + 降级、先落 `tmp` 再 `rename`（force 重生成防半途损坏）、封面卡烧首帧（`prependCover` 永不 throw）、`attempted` 才推送、失败永不外抛。**唯一变化**：把「`mpt.submit` + `mpt.poll` + `mpt.download`」三步替换成一次 `renderVideo({script, materials, outPath: tmp, seed, voice, bgmPath, bgmVolume})`。开关判断从 `MPT_API_BASE_URL` 改为 `isRenderConfigured()`。

### 3.6 删除项

- `lib/video/mpt-client.ts` 及 `mpt-client.test.ts`（已删）。
- `lib/publish/sau-client.ts` 中引用 `mpt-client.ts` 的注释改指向新模块。

### 3.7 素材与 BGM 挂载

- `listMaterials(prefix)` 从「返回 MPT 容器内路径」改为「返回本容器绝对路径」（`path.join(dir, name)`），直接喂 ffmpeg。前缀分线（`guofeng-` 日运 / `xingzuo-` 星座）、排除 `.jpg.mp4` 运镜缓存、空目录抛错——口径不变。
- compose 新增 BGM 只读挂载：`bgm-xingzuo → /app/bgm/xingzuo`、`bgm-daily → /app/bgm/daily`。BGM 文件缺失 warn 后无 BGM 出片（不阻塞）。

### 3.8 镜像

`Dockerfile` runner 层 `apk add --no-cache libc6-compat tini ffmpeg font-noto-cjk`（原 ffmpeg 保留、新增 CJK 字体）。alpine 的 ffmpeg 自带 libass。

## 4. Part B：星座反应梗视频线（第二条，`lib/xz/react-*`）

### 4.1 定位

第一条运势榜维持不变。第二条走反应梗——「十二星座遇到【某生活场景】的反应」，对号入座 + 评论区报座互动最强，零迷信风险，与运势榜完全不同质。**中午 12:30 发**（不绑「明日」语义，哪天发都成立，与晚间运势榜 18:30 错开）。

### 4.2 数据（确定性，无外部 API）

- `react-topics.ts`：内置 30+ 生活场景选题池（如「加班到十点」「暗恋的人已读不回」「抢演唱会门票没抢到」「周一早上闹钟响」「群里发红包」…），date 种子确定性抽当天一个；种子命名空间 `xzreact:` 与运势榜 `xz:` 隔离。导出 `pickReactTopic(date): {topic, index}`。
- `react-script.ts`：AI 给定场景为 12 星座各写一句搞笑反应（口语克制、不迷信断言、不婚恋吉凶、禁导流词）；`isAiFallback` 判降级 + 每星座一句通用反应模板兜底。`buildReactScript(topic, ai): {script, degraded}`。

### 4.3 落库与产物（骨架照抄运势榜线，各线独立演化）

- 账本表 `xz_react_daily`（date pk、topic、reactions_json、script、degraded、video_path、created_at）。
- 封面 `data/mp/{date}-xzreact.png`（夜蓝金字卡「十二星座遇到【场景】」），视频 `data/videos/{date}-xzreact.mp4`。
- 素材复用 `xingzuo-*` 前缀，`renderVideo` seed 加 `#react` 后缀（同日两条视频素材洗牌不同、观感不撞），BGM 轮换错位 +1（同日两条不同曲）。
- 直链变体 `xreact-cover` / `xreact-video`（`app/api/mp-assets/[date]/route.ts`）。
- internal 路由 `app/api/internal/xz-react/{regenerate, publish/regenerate}`（token 门 / 404 掩护，同 xz 系列；middleware `PUBLIC_PREFIXES` 已含 `/api/internal/`）。
- 分发 `content='xzreact'`——三线（`daily` / `xz` / `xzreact`）幂等查询**各按 content 过滤**，防同日同平台误短路（CLAUDE.md 已记的坑，`mp_publishes` 三元唯一索引 `(date,platform,content)`）。渠道同运势榜：快手 + 小红书。
- cron：`xz-react-gen`（上午生成，`CRON_XZ_REACT_GEN` 默认 `0 11 * * *`）+ `xz-react-publish`（`CRON_XZ_REACT_PUBLISH` 默认 `30 12 * * *` + 0-30min 抖动），复用 `XZ_ENABLED` 总开关；目标日 = 当天（反应梗不绑明日）。

### 4.4 旧 cp-* 草稿改写

上个 session 误做成「配对默契榜」（`lib/xz/cp-*`、`app/api/internal/xz-cp/`、schema `xzCpDaily`）。改写为 `react-*`：数据结构从「6 组配对」变「12 星座 × 一句反应」，账本表 `xz_cp_daily` → `xz_react_daily`，其余骨架（generate/notify/publish/internal 路由/直链变体）平移。删除 cp-* 专有物。

## 5. 错误处理与测试

- 任何环节失败**永不外抛**，编排层 catch → `video_path` 留空 → 钉钉 ✗，文章/榜单数据不受污染。
- 纯函数（split/wav/subtitle/compose/topics/attributes/script）全部单测。
- `renderVideo` 注入 `exec`/`fetchFn`：断言 ffmpeg 参数正确、TTS 时间轴按 PCM 精确累计、BGM 缺失降级、ffmpeg 失败清理产物。
- 编排层注入 `render` 假实现：测幂等短路、in-flight 并发、force 重生成半途失败保旧片、失败态推送、封面回落。
- internal 路由测 token 门 / 400 非法日期 / 409 in-flight / 202 fire-and-forget。
- 目标 `pnpm typecheck && pnpm test` 全绿。

## 6. 数据库迁移

新增 `xz_react_daily` 表，`drizzle-kit generate` 出迁移文件；`lib/db/schema.ts` 加表定义 + 类型 export。（旧 `xz_cp_daily` 若已生成迁移则一并调整——实际未 merge，直接改 schema 重新 generate。）

## 7. 非目标（YAGNI）

- 不做 admin 场景库 CRUD（内置数组够用，用完补池即可）。
- 不做第三条星座视频（明确只要两条）。
- 不动运势榜线（`lib/xz/generate.ts` 除 render 替换外内容不变）。
- 不保留 edge TTS 回落链路。
