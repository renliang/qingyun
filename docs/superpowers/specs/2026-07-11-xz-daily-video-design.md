# 明日星座运势榜视频线（xz-daily）设计

> 2026-07-11 头脑风暴定稿。第二条日更视频线：每晚发「明日十二星座运势榜」合集视频。
> 与日运线（mp-daily）并行，同「问山」账号混发，最大化复用现有管线。

## 1. 需求口径（用户已确认）

| 项 | 决定 |
|---|---|
| 形态 | 每天 1 条合集，**12 星座全覆盖**，时长约 2 分钟（约 400-430 字口播） |
| 榜单 | 开场悬念点「明日最旺 TOP3」，正文按名次从第 1 讲到第 12（TOP3 详、其余简） |
| 数据源 | **无外部 API**。日期种子确定性算法生成 12 星座参数（综合指数 60-99、幸运色、幸运数字），LLM 只写文案 |
| 账号/渠道 | 同「问山」账号混发；SAU 发快手 + 小红书视频渠道 |
| 时段 | 晚高峰 **18:30-19:30**（18:30 cron + 0-30min 抖动），讲「明日」运势 |
| 语音 | 豆包大模型 TTS `zh_male_wennuanahu_uranus_bigtts`（温暖阿虎） |
| 素材 | ARK doubao-seedream 生成星座主题图（一次性 20 张） |
| BGM | 免版权星空氛围曲 3 首，按日期确定性轮换，音量 0.25 |

## 2. 内容机制

### 2.1 确定性参数（lib/xz/attributes.ts）

- seed = `xz:{date}:{sign}` 哈希（复用日运 attributes 的 PRNG 思路）
- 每星座每日产出：综合指数（60-99）、幸运色（复用日运色表）、幸运数字（1-9，T2 实施时定：口播「幸运数字 0」不自然）
- 排榜 = 按指数降序；**轮转约束**：同一星座不得连续两天进 TOP3；任一星座 7 天内至少进榜（TOP3）一次的公平性由种子扰动重排保证（实现时以单测锁死这两条不变量）
- 同日同结果（可测试、可复现、admin 重进不漂移）

### 2.2 口播稿（lib/xz/script.ts）

- 结构：悬念开场（"明天谁最旺？看看前三有没有你"，≤2 句）→ 点赞接好运钩子 1 句 → 第 1-3 名各 2-3 句（指数+幸运色/数字+一条可执行建议）→ 第 4-12 名各 1 句 → 互动句（"你是什么座，评论区报到"类零门槛引导）→ 固定结尾（点赞关注 + 每晚更新时间承诺）
- 生成：确定性参数喂 LLM（同 `lib/video/script.ts` 的 few-shot 模式，新范例稿）；`isAiFallback` 判降级；失败落**确定性模板稿**（12 星座逐个套句式），任何情况有稿可播
- 合规：禁词口径同 xhs-growth-pivot §3（不测算/不付费导流/不一对一解读）；星座内容不涉宗教祭祀词，不过 almanac-filter

## 3. TTS：豆包大模型语音（MPT 补丁）

MPT 的字幕时间轴来自 TTS 字级时间戳，因此必须在 MPT 侧接入：

- 给 MPT `app/services/voice.py` 打补丁：识别 `voice_name` 前缀 `volcano:`，调 `POST https://openspeech.bytedance.com/api/v1/tts`（appid/token/cluster 走 config.toml），带时间戳参数；音频 base64 解码落盘，时间戳转 MPT 字幕结构
- 补丁文件版本化存 `~/MoneyPrinterTurbo/patches/voice.py`，compose **bind-mount 覆盖**容器内同路径（镜像是 ghcr 拉的，不重建）；本地 clone 同步一份
- 兜底两层：① volcano 调用失败 → 补丁内回落 edge-tts（换声不断更）；② 时间戳缺失 → 按标点+时长比例切句生成 srt（**绝不走 whisper**，被墙必死，已知坑）
- 凭据：用户提供的火山 key（存服务器 `.env.prod` / MPT config.toml，不入库）。⚠️ 实施第一步做**冒烟验证**：该 key 为 ARK 风格 UUID，若 `/api/v1/tts` 要求 appid+access token 对，则需用户去「语音技术」控制台补 appid
- 日运线暂不动（仍 edge-tts）；验证音色效果后改一个 voice_name 即可切换

## 4. 素材与封面

- **素材**（一次性）：doubao-seedream 生成 20 张——12 星座主题插画各 1 + 8 张通用星空氛围图；统一提示词风格（深蓝星空、金色星座连线、水墨笔触，衔接「问山」视觉调性）；落 `storage/local_videos/xingzuo-*.jpg`；星座线 MPT 请求只引用 `xingzuo-` 前缀素材池（与日运 guofeng 池隔离）
- **封面卡**：复用 `lib/mp/xhs-images.ts` 画布风格新增「明日运势榜」模板：标题 + 目标日期 + TOP3 星座名（名次徽章）+ 「完整榜单看视频」；产物 `data/mp/{date}-xz.png`；烧首帧复用 `lib/video/cover.ts`
- **BGM**：Pixabay Music 等免版权曲库选 3 首星空/梦幻氛围曲（60s+ 可循环、可商用），存 `~/MoneyPrinterTurbo/storage/bgm-xingzuo/`（挂载进容器）；星座线传 `bgm_file` 按 date 哈希 %3 轮换，`bgm_volume: 0.25`；日运线不动（可选跟进：国风曲目录同机制）

## 5. 数据模型与调度

### 5.1 表

- 新表 `xz_daily`：`date`（pk，**目标日=明天**）、`indices_json`、`top3`、`script`、`degraded`、`video_path`、`created_at`
- 产物路径约定：视频 `data/videos/{date}-xz.mp4`、封面 `data/mp/{date}-xz.png`（`{date}` 均为目标日，与日运产物同目录不同后缀，SAU 挂载零改动）
- `mp_publishes` 加列 `content`（`'daily'`｜`'xz'`，默认 `'daily'`，一条 migration）——同日两条线各自记账

### 5.2 cron（node-cron，Asia/Shanghai，env 可覆盖）

- `xz-daily-gen` 17:00（`CRON_XZ_GEN`）：参数→稿→MPT（volcano TTS + xingzuo 素材 + 主题 BGM）→封面烧首帧→落表→钉钉推素材直链
- `xz-daily-publish` 18:30（`CRON_XZ_PUBLISH`）：0-30min 抖动→SAU 发 kuaishou + xiaohongshu（视频渠道）→账本+钉钉
- 生成与发布拆开，中间 90 分钟余量（2 分钟视频合成预估 35-45 分钟）
- 幂等同日运线：ok 不重发、failed/skipped 重试、force 支持；`XZ_ENABLED=1` 总开关（未设=整线关闭）

### 5.3 admin 与素材直链

- admin `/admin/mp-daily` 加「星座榜」区块：预览稿/封面、重新生成（202）、重发
- `/api/mp-assets/{date}?v=xz-cover|xz-video` 扩展现有 HMAC token 路由（记得 middleware PUBLIC_PREFIXES 已覆盖该前缀，无需新增）

## 6. 失败语义（全盘沿用日运线原则）

- LLM 挂→模板稿；volcano TTS 挂→edge 兜底；MPT 挂→当晚不发、钉钉 ✗；SAU 挂→账本 failed 次日重试
- 无视频时发布 cron 静默跳过（查账以 `xz_daily.video_path` + `mp_publishes` 为准，cron_runs 恒 ok）
- 发布前查 `mp_publishes(content='xz')` 幂等，防重复发帖（快手重复发帖事故口径）

## 7. 测试

- attributes：同日同结果；TOP3 轮转两不变量（不连续两天、7 天必进一次）
- script：prompt 含 12 星座全量/禁词约束/固定结尾；模板稿长度与要素断言
- MPT payload：voice_name=volcano 前缀、bgm_file 轮换、素材池只含 xingzuo-*
- migration：mp_publishes 旧行 content 默认 daily
- cron 编排：依赖注入模式（同 daily-task.test）
- TTS 补丁（python，MPT 侧）：手工冒烟为主——volcano 成功/失败回落/时间戳缺失三分支

## 8. 用户待办（阻塞项）

1. 确认火山 key 可用于语音合成（实施时冒烟验证，不行则去语音技术控制台补 appid + access token）
2. 确认账号已开通 `zh_male_wennuanahu_uranus_bigtts` 音色权限

## 9. 明确不做（YAGNI）

- 不接商业指数 API（已否决）；不做每星座单条视频；不新开账号；不做图文渠道（xz 线只发视频）；日运线 TTS/BGM 本期不动
