# 日运视频自动分发（social-auto-upload RPA）设计

> 状态：已评审（用户 2026-07-07 批准）。承接 daily-video-p2 spec §决策记录中的 P3 项。
> 前置事实：日运视频线 P2 已上线（cron 08:30 合成 + 钉钉素材推送 + admin 重试）；用户已有视频号/抖音/小红书账号，快手待注册。

## 1. 背景与目标

每天 08:30 生成的日运视频目前靠人工下载后到各平台创作者后台上传。本期把视频发布自动化：**视频生成成功 → 自动发布到视频号/小红书（首批灰度），抖音/快手代码就绪等开关**。

**成功标准**：连续 7 天无人工介入完成视频号+小红书发布；cookie 过期时钉钉告警可指引 5 分钟内人工续期。

## 2. 非目标

- 小红书**图文笔记**自动发布（SAU 只做视频；xhs 竖图+文案仍走钉钉人工下载，后续单独评估）
- 公众号文章自动发布（未在本期账号清单；有认证号后走官方草稿箱 API 另立项）
- 发布数据回流（播放/涨粉统计）——P4 候选
- 多账号矩阵——单「问山」账号每平台一个

## 3. 决策记录

| 决策 | 选择 | 理由 |
|---|---|---|
| RPA 载体 | dreammis/social-auto-upload（SAU）整套部署 | 13.1k star 赛道第一、2026-06 仍活跃重构（Playwright→Patchright）；四平台需求下自研/抽模块的选择器维护成本反超整套部署；坏了 pull 上游即修 |
| 替代评估 | AiToEarn/postbot 不选；只抽 tencent_uploader 不选 | 前者生态弱；后者只覆盖一个平台，与四平台目标不符 |
| 部署形态 | 同机邻居（复制 MPT 模式）：Docker、只绑 127.0.0.1:5409、绝不公网 | SAU 无鉴权；服务器已有该模式先例 |
| 视频传输 | occult `data/videos` 只读挂载给 SAU 容器 | 免 HTTP 大文件传输；与 MPT 素材卷同思路 |
| 首批平台 | `PUBLISH_PLATFORMS=tencent,xiaohongshu` | 视频号 2026-06 上游刚修过可用；小红书要求国内 IP（我们腾讯云 ✓）；抖音/快手 headless 被识别（上游 #224 未解决），代码同套等开关 |
| 发布时机 | 视频线收尾同步触发（≈08:45），平台间串行 | 串行天然错峰；不用 SAU 定时发布功能（少一层状态） |
| 标题文案 | 确定性拼装，不新增 LLM 调用 | 「今日运势｜7月8日 壬午日」+ 固定话题 + 当日关键词，素材齐备 |
| 失败哲学 | 分发是视频线的下游附属：任何失败不外抛、单平台失败不传染、结果全进钉钉 | 与 P2 视频线↔文章线同构 |

## 4. 架构

```
generateDailyVideo(date) 成功（video_path 落库后）
  └─→ publishDailyVideo(date)                    # lib/publish/publish-daily.ts，吞一切错
        ├─ 读 PUBLISH_PLATFORMS；空/未配 = 整体关闭（本地 dev 天然跳过）
        ├─ for platform of platforms（串行）:
        │     ├─ 幂等：mp_publishes 已 ok 且非 force → skip
        │     ├─ cookie 校验（sau-client）失效 → status=skipped, detail=cookie 过期
        │     ├─ 上传（sau-client，单平台超时 5 分钟）→ ok / failed
        │     └─ 落库 mp_publishes
        └─ 钉钉「分发结果」消息（独立于素材消息；含各平台 ✓/✗/– 与续期指引）
```

### 4.1 `lib/publish/sau-client.ts`

- `createSauClient(baseUrl, opts)` → `{ checkCookie(platform), upload(platform, videoAbsPathInSau, meta) }`
- meta：`{ title, tags: string[] }`；路径用 **SAU 容器内路径**（`/data/videos/{date}.mp4`，映射关系写死常量，同 MPT 白名单思路）
- SAU API 具体端点/参数以部署版本实测为准（Flask :5409；实施时先 curl 摸清 schema 固化进客户端 + 测试快照）
- fetch 注入可测（`fetchFn`），超时 AbortController，模式照抄 `mpt-client.ts`（含 env 垃圾值防御，坑见 3f41bb1）

### 4.2 `lib/publish/publish-daily.ts`

- `publishDailyVideo(date, opts?)`：opts 注入 `client/platforms/notify/force`（测试用），返回 `{ results: {platform, status}[] }`
- in-flight 防并发（模块级标记，同 generateDailyVideo）；admin 重发与 cron 同受控
- 平台清单解析：env 逗号分隔，未知平台名跳过并 console.warn（防拼错静默）

### 4.3 标题/话题拼装 `lib/publish/video-meta.ts`

- 纯函数：`buildVideoMeta(date, ganzhi, keyword)` → `{ title, tags }`
- title：`今日运势｜{M月D日} {干支}日`；tags：`["每日运势","今日运势","国学智慧", keyword]`（keyword 取当日文章关键词，缺省省略）

## 5. 数据模型

新表 `mp_publishes`（drizzle schema + `pnpm db:generate` 迁移 0006，勿手写 SQL）：

| 列 | 类型 | 说明 |
|---|---|---|
| id | integer pk autoincrement | |
| date | text notNull | yyyy-mm-dd |
| platform | text notNull | tencent / xiaohongshu / douyin / kuaishou |
| status | text notNull | ok / failed / skipped |
| detail | text notNull default "" | 错误摘要 / cookie 过期 / 平台返回 |
| published_at | integer（epoch ms）notNull | 落库时间 |

- 唯一约束 `(date, platform)`，重跑 upsert 覆盖
- 幂等判定只认 `status="ok"`；failed/skipped 每次重试都重新尝试

## 6. cookie 生命周期

- 发布前逐平台 `checkCookie`；失效 → skipped + 告警文案：`视频号 cookie 过期：ssh -L 5409:127.0.0.1:5409 ubuntu@140.143.168.131 后开 http://127.0.0.1:5409 扫码续期`
- cookie 存 SAU 容器卷（compose 持久化），扫码续期不需要动 occult
- admin 分发区块显示各平台最近一次 ok 的 `published_at`（间接反映 cookie 健康度）

## 7. admin 页（mp-daily 增量）

- 「分发」区块（视频区块之后）：当日各平台状态徽章（✓ok / ✗failed+detail / –skipped/未开启）
- 「重发」按钮：POST `/api/admin/mp-daily/publish/regenerate`（202 异步 + 409 in-flight + force，鉴权矩阵/结构照抄 video/regenerate）

## 8. 钉钉消息

- 独立「分发结果」消息（`lib/notify/publish-result.ts`）：成败都发；素材消息（daily-assets）不动
- 格式：标题 `问山分发结果 {date}`；正文逐平台一行 `✓ 视频号` / `✗ 小红书：cookie 过期（续期指引链接）` / `– 抖音：未开启`

## 9. env（`.env.prod.example` 增量）

```bash
# ===== 自动分发（spec auto-publish）=====
# SAU API（docker 网络内地址）；不配置 = 分发整体关闭
SAU_API_BASE_URL=http://sau:5409
# 首批灰度平台（逗号分隔：tencent,xiaohongshu,douyin,kuaishou）
PUBLISH_PLATFORMS=tencent,xiaohongshu
# 单平台上传超时 ms（默认 5 分钟）
# SAU_UPLOAD_TIMEOUT_MS=300000
```

## 10. 部署清单（人工/主 session）

1. 本地 clone SAU → rsync 上服务器（服务器连不上 GitHub）；服务器 build（pip 清华源；Playwright/Patchright 浏览器走 npmmirror 镜像）
2. SAU compose：`127.0.0.1:5409:5409`、cookies 卷持久化、`~/occult/data/videos:/data/videos:ro`、`mem_limit 1.5g / cpus 0.5`、加入 `occult_default` 外部网络（同 MPT 模式）
3. occult `.env.prod` 增量 §9 两项；rsync + `--no-cache` 重建（**nohup 脱会话跑**，坑 #19）
4. 首次登录：用户 `ssh -L 5409` 逐平台扫码（视频号/小红书先）
5. 验证：admin 手动「重发」→ 两平台 ok → 次日 08:45 后查 `mp_publishes` + 钉钉分发消息
6. 收尾：CLAUDE.md §2 加 SAU 邻居表 + memory 更新

## 11. 风控与灰度

- 前两周只开 `tencent,xiaohongshu`，抖音/快手**人工发布保持账号活跃**（新号+服务器 IP+定时自动化是风控三叠加，逐步建立账号信用）
- 观察指标：钉钉分发消息连续 ✓、平台端是否限流/收录异常（人工查看）
- 抖音/快手开启条件:上游 #224（headless 检测）修复或我们验证 xvfb 有头模式可行

## 12. 测试矩阵

- `sau-client`：upload/checkCookie 的 payload 快照、HTTP 错误 throw、超时、env 垃圾值防御（对齐 mpt-client 测试结构）
- `video-meta`：标题/tags 纯函数正反例
- `publish-daily`：未配 env 整体关闭不推送；幂等（ok 短路 / force 重发）；单平台失败不传染；cookie 失效 → skipped + 消息含续期指引；in-flight 并发第二次直接返回；未知平台名跳过
- `publish-result` 消息组装：全 ✓ / 混合 / 全关闭三态
- admin route：鉴权矩阵（401/404/409/202/400）照抄 video/regenerate 测试
- schema：mp_publishes 唯一约束 + upsert 覆盖

## 13. 已知风险

| 风险 | 应对 |
|---|---|
| SAU API schema 与预期不符（文档薄） | 实施第一个 task 就是服务器起 SAU 后 curl 实测固化 schema；客户端以实测为准 |
| RPA 选择器随平台改版失效 | 钉钉 ✗ 告警第一时间暴露；cherry-pick 上游修复 rsync 重建 |
| cookie 过期频率高于预期 | 告警文案自带一条命令的续期路径；若周均>2 次考虑接 SAU 的 SSE 登录态推送做预警 |
| 2C8G 内存吃紧（occult+MPT+SAU） | SAU mem_limit 1.5g；发布时段（08:45）与合成时段（08:30-08:45）错开，Chromium 用完即退 |
