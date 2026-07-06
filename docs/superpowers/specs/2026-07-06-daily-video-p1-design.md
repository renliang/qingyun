# 日运视频 Phase 1（MoneyPrinterTurbo 服务器搭建 + 样片） — 设计 spec

- 日期：2026-07-06
- 背景：增长线第三期。公众号（文章）+ 小红书（图文）之后，补上短视频渠道（视频号/抖音/小红书视频）。用 MoneyPrinterTurbo（harry0703/MoneyPrinterTurbo，95.9k star，v1.3.1 持续维护）把每日日运内容自动合成 9:16 竖屏短视频。
- 决策记录：部署位置选定**生产 Lighthouse 升级到 8G 内存档**（评估过本地 Mac 与新购云机；用户本地装不了 Docker，且倾向服务器方案）。2C 跑视频合成可行——内存 8G 是硬门槛，CPU 核数只影响合成时长（2 核约 10-20 分钟/条），凌晨跑批场景无感。
- 本期范围：**搭建 + 手动出样片**。每日自动化（cron 串联 + admin 下载入口）看样片效果后立项下期。

## 1. 目标与非目标

**目标**
1. 生产机（140.143.168.131，升级后 8G 内存）Docker 部署 MoneyPrinterTurbo，与主应用/admin 共存且互不挤压。
2. 配置：火山方舟 ARK 做 LLM、Edge TTS 中文音色、**本地素材目录**做视频素材源（不依赖 Pexels API）。
3. 用今日生产日运内容（`mp_articles`）手工生成 1-2 条 9:16 竖屏样片（男/女声各一），scp 回本地供用户评估。

**非目标（YAGNI，下期候选）**
- 不做 cron 自动生成、不做 admin 后台视频下载入口、不改主应用任何代码。
- 不做 Pexels/Pixabay API 接入（国内服务器访问不稳；本地素材模式不需要）。
- 不做视频自动发布（视频号/抖音/小红书个人号均无发布 API，发布必然人工）。
- 不做 GPU/Whisper 字幕（用 edge 模式字幕，够用）。

## 2. 前置：机器升级（用户操作）

腾讯云控制台 → Lighthouse → 现机（VM-0-6-ubuntu）升级套餐至 **8G 内存**档（2C8G 或 4C8G 皆可，按价格选）。不换 IP、数据盘不动、重启生效。升级后验证：

```bash
ssh <现机> 'free -h && docker compose -f ~/occult/docker-compose.yml ps && curl -sS http://127.0.0.1:3100/api/healthz'
```

主应用容器应自启恢复（restart: unless-stopped）。

## 3. MPT 部署

| 项 | 值 |
|---|---|
| 目录 | `~/MoneyPrinterTurbo`（git clone 官方仓库，只为拿 compose 文件与 config 模板） |
| 镜像 | 官方 release 镜像直接 pull（**不在服务器 build**）；docker hub 拉不动 → 配 `/etc/docker/daemon.json` 镜像加速器；再不行本地 Mac `docker pull` + `docker save` + scp + `docker load`（本地无 Docker 时此路不通，届时改用服务器直连重试/代理） |
| 端口 | WebUI 8501、API 8080，**均只绑 127.0.0.1**（compose ports 写 `127.0.0.1:8080:8080`）。MPT 无鉴权，绝不暴露公网；Lighthouse 防火墙不放通这两个口 |
| 资源限制 | compose 里 `cpus: 1.5`、`mem_limit: 4g`——合成期给 C 端留余量，OOM killer 只杀 MPT 不伤主应用 |
| 存储 | 挂 `~/MoneyPrinterTurbo/storage`（任务产物）+ `~/mpt-materials`（本地素材库）。磁盘先 `df -h` 验证 ≥10G 空闲 |
| 操作方式 | 全程 SSH；WebUI 需要时 `ssh -L 8501:127.0.0.1:8501` 隧道访问 |

## 4. 配置（config.toml 关键项）

| 项 | 值 | 说明 |
|---|---|---|
| llm_provider | openai 兼容 | base_url 指火山方舟 `https://ark.cn-beijing.volces.com/api/v3`，model `deepseek-v4-flash-260425`，key 复用生产 `.env.prod` 的 `AI_GATEWAY_API_KEY` |
| voice | Edge TTS | 样片两条：`zh-CN-YunxiNeural`（男）/ `zh-CN-XiaoxiaoNeural`（女）。免费接口，国内偶发限流，失败重试 |
| video_source | local | 素材从本地目录随机取，不走 Pexels API |
| 字幕 | 烧录，底部居中 | edge 模式（非 Whisper） |
| 画幅 | 9:16（1080×1920） | 视频号/抖音/小红书通用竖屏 |

**本地素材库**：我在 Mac 上从 Pexels 网页手工挑选下载 20-30 条竖屏素材（国风/自然/晨光/云海/烛火/茶道类，与运势内容气质匹配，Pexels 许可免版权可商用），scp 到服务器 `~/mpt-materials/`。单条 10-30 秒、1080p+。素材库一次建好，长期复用，下期自动化直接沿用。

## 5. 样片生成流程（手动）

1. 取内容：`ssh` 到生产机查 `mp_articles` 今日行（`sqlite3 ~/occult/data/qingyun.db "select ai_text, date from mp_articles order by date desc limit 1"`），配合干支/宜忌/幸运属性（`ai_text` 已含）。
2. 改写口播稿：由我（Claude）把书面日运文改写成 ~50 秒口播风格（约 220-260 字：开场钩子 → 今日干支 → 三段运势精华 → 幸运色/数字/方位 → 关注引导），**不再调用 LLM**（省一次 AI 成本，样片阶段人工质量更可控）。
3. 调 MPT API（SSH 隧道内 `POST http://127.0.0.1:8080/api/v1/videos`）：传口播稿全文（跳过 MPT 的 LLM 文案生成步骤，直接用自备文案）、voice、local 素材、9:16、字幕参数。男女声各提交一条。
4. 轮询任务状态 → 完成后 `scp` MP4 到本地 `~/Desktop/日运视频样片/`。
5. 用户评估：画面气质 / 语音自然度 / 字幕可读性 / 整体是否值得日更。

## 6. 错误处理

- **镜像拉取失败**：按 §3 降级链依次处理；全部失败则如实报告，考虑 GitHub Container Registry 或代理。
- **Edge TTS 限流/失败**：重试 2-3 次；持续失败样片阶段直接换音色或换时段，并在评估结论里记录可靠性。
- **合成 OOM/超时**：`mem_limit 4g` 内失败则降分辨率（720×1280）重试；2 核合成一条预计 10-20 分钟，超 40 分钟视为异常查日志。
- **合成期间 C 端受影响**：`cpus: 1.5` 已限；样片手动生成选低峰时段操作。

## 7. 验收

1. 升级后 `free -h` 显示 ~8G；主应用 healthz 200、admin（部署后）正常。
2. `docker ps` 见 MPT 容器 healthy；`curl 127.0.0.1:8080/docs` 200；公网 `140.143.168.131:8080/8501` 不通（防火墙未放通）。
3. 产出男/女声样片各 1 条：9:16、45-60 秒、字幕正确烧录、配乐正常、素材画风符合预期。
4. 记录单条合成耗时与峰值内存（`docker stats`），作为下期自动化的容量依据。

## 8. 下期候选（评估通过后）

- 主应用 cron 串联：`generateDailyArticle` 完成后追加视频任务（或独立 cron 任务），产物落 `data/videos/{date}.mp4`。
- admin 后台「日运视频」区块：预览 + 下载。
- 口播稿自动改写（一次 ARK 调用，prompt 固化本期人工改写的风格）。
- 发布流程固化：视频号/抖音/小红书人工发布 SOP 写进 admin 页提示。
