# 问山（occult，曾用名「轻运 AI」，2026-07-06 更名） — 工程入口

> 给未来 Claude session 看：本仓库的运行/部署/排错的"立刻能用"的关键信息。
> 详细设计在 `docs/superpowers/specs|plans/`，本文只放上手就用的事实。

## 1. 本地开发

```bash
pnpm dev           # 默认 :3000，被占会自动跳到 3002 / 3010
pnpm typecheck
pnpm test          # vitest，目标 241+ passed
pnpm db:migrate    # drizzle-kit + better-sqlite3
```

`.env.local` 已存在，里面是火山方舟网关 key（`AI_GATEWAY_*`）。**不要**提交。

## 2. 生产服务器（腾讯云 Lighthouse 国内机，2026-07-06 从香港迁入）

> 历史：`43.129.186.82`（renliang.pem）→ `192.144.226.27`（renl.pem）→ `101.32.221.117`（香港，renliang.pem，与 coin/vibe-trading 同机）——均已退役/待下线。
> 现机：**腾讯云 Lighthouse 国内机**（hostname `VM-0-6-ubuntu`，2C/1.7G + 2G swap），occult 独占，主机口保留 **:3100**（容器内仍 3000）以免动中转机反代配置。
> 2026-07-06 迁移：代码 rsync + 老机 `.env.prod`/`data/` 原样搬入（用户数据保留）。Docker 27.5.1 + compose v2.32.4。

| 项 | 值 |
|---|---|
| Host | `140.143.168.131` |
| User | `ubuntu` |
| Key | `/Users/edy/Downloads/renliangbj.pem`（腾讯云密钥对 `skey-rxk612ov`；必须 `chmod 600`） |
| OS | Ubuntu 24.04（hostname `VM-0-6-ubuntu`），Docker 27.5.1 / compose v2.32.4，ubuntu 已入 docker 组 |
| Repo dir | `~/occult`（**不是** git repo，rsync 推上去的，`git pull` 不能用，用 rsync 全量同步或 `git apply` 打 patch） |
| Container | `qingyun-ai`（`docker compose ... ps`），镜像 `occult-qingyun:latest` |
| 端口 | `0.0.0.0:3100:3000`（主机 3100→容器 3000；本机无其他业务） |
| 数据卷 | `~/occult/data:/app/data`（uid=1001；这台机 uid=1001 恰好是系统自带 `lighthouse` 用户，`ls` 显示 lighthouse 属主即正确） |
| 公网 | **https://www.wenshanai.com（主入口，2026-07-09 起）**。本机 nginx 直接终结 TLS（`/etc/nginx/sites-available/wenshanai`，TrustAsia 证书 2027-01-23 到期），反代 127.0.0.1:3100。✅ **2026-07-15 备案通过**，腾讯云对该 SNI 的间歇性 RST 已解除（海外 curl 5/5 通）。2026-07-09～07-15 未备案期间域名 443 被 RST，曾跑**双入口混合模式**（middleware 刻意不收口 IP:3100 当逃生入口 + `COOKIE_SECURE=false`）——**该妥协已撤销**：middleware `LEGACY_HOSTS` 恢复收口两个 IP + 裸域 + demo.aifuturex.com → 301 到 www；`.env.prod`：`PUBLIC_BASE_URL=https://www.wenshanai.com` + `COOKIE_SECURE=true` |

⚠️ Lighthouse 防火墙需放通入站 TCP **3100**（控制台「防火墙」页，非 CVM 安全组）。

> 2026-07-06 机器已升级 **8G 内存**（2C8G），为同机跑 MoneyPrinterTurbo 视频合成。

### 同机邻居：MoneyPrinterTurbo（日运视频，2026-07-06 装）

| 项 | 值 |
|---|---|
| 目录 | `~/MoneyPrinterTurbo`（代码本地 clone 后 rsync 上去的，服务器连不上 GitHub） |
| 启动 | `cd ~/MoneyPrinterTurbo && docker compose -f docker-compose.prod.yml up -d`（自定义 compose：`cpus`/`mem_limit` 限制防挤压 C 端） |
| 容器 | `moneyprinterturbo-api`（:8080）+ `moneyprinterturbo-webui`（:8501），**均只绑 127.0.0.1，无鉴权，绝不放公网**；用 `ssh -L` 隧道访问 |
| 镜像 | `ghcr.io/harry0703/moneyprinterturbo:latest`（2.1GB；ghcr 直连极慢，从 `ghcr.nju.edu.cn` 拉再 tag） |
| 配置 | `config.toml`：LLM=火山方舟 ARK（key 同 .env.prod）、TTS=edge、subtitle=edge、max_concurrent_tasks=1 |
| 素材 | `storage/local_videos/`（22 条 Pexels 竖屏国风素材）。⚠️ 本地素材**必须**在此目录（MPT 路径白名单），放别处报 "path is outside the allowed directory" |
| 用法 | `POST 127.0.0.1:8080/api/v1/videos`：`video_script` 传自备口播稿、`video_source:"local"`、`video_materials[].url` 用容器内路径 `/MoneyPrinterTurbo/storage/local_videos/*.mp4`；轮询 `GET /api/v1/tasks/{id}`，产物 `storage/tasks/{id}/final-1.mp4` |
| 容量 | 52s 竖屏 1080×1920 合成约 **11 分钟**（cpus:1.5），峰值内存 ~1G；storage/ 归 root（容器写入），宿主机操作用 sudo |
| 组网 | 2026-07-07 起 `api` 容器加入 `occult_default` 外部网络（compose 里 `networks: [default, occult]`），主应用容器内用 `http://moneyprinterturbo-api:8080` 直达；主应用 compose 挂 `~/MoneyPrinterTurbo/storage/local_videos:/app/mpt-materials:ro` |

### 日运视频线（P2，2026-07-07 上线；2026-07-09 小红书增长转向后调整为图文为主）

- cron：文章 `mp-daily-article` 08:00、`mp-daily-video` 08:30（Asia/Shanghai；env `CRON_DAILY_FORTUNE`/`CRON_DAILY_VIDEO` 可覆盖）现在是「图文分发 + 0-30min 随机抖动」编排壳（`lib/publish/daily-task.ts`，随机抖动消除同秒发布的机器特征）。视频生成**默认关**，需显式设 `DAILY_VIDEO_CRON=1` 才每天自动合成（**线上已开=1，2026-07-10 起小红书视频回归日发**）；不开时视频走周更，去 `/admin/mp-daily` 点「重新生成视频」手动触发（202 异步，约 15 分钟，竖屏 9:16）。视频**刻意无启动补跑**，这条依旧成立。字幕位置 `custom` 距顶 70%（2026-07-10 修：bottom 贴底被快手/小红书底部 UI 盖住，见 `lib/video/mpt-client.ts`）。
- env：`MPT_API_BASE_URL=http://moneyprinterturbo-api:8080`（不配置=视频线整体关闭）；`DINGTALK_WEBHOOK`/`DINGTALK_SECRET` **已配置**（2026-07-10 新建群机器人，凭据只在服务器 `.env.prod`）；`PUBLISH_PLATFORMS=tencent,kuaishou,xiaohongshu,xiaohongshu_note`（⚠️ `xiaohongshu_note` 是图文渠道，**必须在列表里**，丢了图文就停发——2026-07-10 曾被误删导致图文断发风险）。
- 查账：cron_runs 对视频失败恒记 ok（编排永不外抛），**以 `mp_articles.video_path` 或钉钉消息 ✓/✗ 为准**。
- 小红书素材口径：图文 = 三图集（`data/mp/{date}-xhs.png` 封面 / `-xhs-2.png` 详情 / `-xhs-3.png` 尾图，`mp_articles.xhs_image_count=3`）+ 互动帖素材（`{date}-interactive.png` + `mp_articles.xhs_interactive_text`，admin 复制文案手动发布，不走自动分发）。视频渠道（tencent/xiaohongshu/douyin/kuaishou）在当天无视频（`video_path` 为空）时静默跳过、不进钉钉；图文渠道 `xiaohongshu_note` 每天照发。查账以 `mp_publishes` 无该渠道行为准，不是失败。
- 评论回复工坊：admin `/admin/mp-daily` 页「评论回复工坊」区块，内部走主应用 `/api/internal/xhs-reply`（`x-internal-token` 头鉴权，与 `INTERNAL_API_TOKEN` 比对）。**工坊报 404 = 先查 `INTERNAL_API_TOKEN` 配置**，未配/缺失/不匹配一律 404 掩护（不是路由缺失，同 internal/mp-daily 系列约定）。
- 风控口径（spec xhs-growth-pivot §3；**2026-07-10 因「封建迷信」违规修订**）：小红书素材水印只放品牌名「问山」，不带 IP/域名；文案禁词「测算/付费/加微信/私聊」+ 题材禁词「开光/祭祀/祈福/求嗣/抽签/签文/算命」（宜忌直出前必过 `lib/mp/almanac-filter.ts`）；**禁一对一占卜服务式互动**（回签文/回生肖宜忌已废止，互动栏目=小目标打卡/幸运色穿搭，评论回复不做命理解读）；导流只放主页简介 + 图片角落水印，正文与评论区永不放联系方式。
- 素材直链：`/api/mp-assets/{date}?v=card|xhs|video&token=…`（HMAC token，SESSION_SECRET 签发，公开路由）。

### 星座榜视频线（xz-daily，2026-07-12 上线）

- 每晚发**明日**十二星座运势榜合集（~2 分钟竖屏），快手+小红书同「问山」账号。排榜**无外部 API**：`lib/xz/attributes.ts` 日期种子确定性排榜（窗口轮转保证连续两天 TOP3 不相交、每星座 4 天内必进 TOP3）。
- cron：`xz-daily-gen` 17:00 生成明日榜（`CRON_XZ_GEN` 覆盖）、`xz-daily-publish` 18:30+0-30min 抖动发布（`CRON_XZ_PUBLISH`）。总开关 `XZ_ENABLED=1`（不开=cron 静默跳过，admin/internal 手动触发**不受限**）。目标日一律「明天」（Asia/Shanghai）。
- 产物：`data/mp/{date}-xz.png` 封面（夜蓝金字榜单卡，奖牌是自绘画圈数字——①②③/▶ 不在 MaShanZheng cmap，生产 alpine 无回退字体会豆腐块）+ `data/videos/{date}-xz.mp4`。直链 `v=xz-cover|xz-video`。
- TTS：默认 `volcano:zh_male_wennuanahu_uranus_bigtts`（豆包温暖阿虎），凭据只在 MPT `config.toml [app.volcano_tts]`（appid+token 必须成对，**2026-07-12 已配好并冒烟通过**；⚠️ token 是语音控制台「服务接口认证信息」里的 Access Token（`n_iES...` 形），**不是**方舟 ARK 的 UUID 形 API Key——填错报 401 `load grant: requested grant not found`）。volcano 失败自动回落 edge 云希。控制台：console.volcengine.com/speech/service/10007（服务开通/字数包/认证信息），字数包 2 万字预购、用完按量。MPT volcano 补丁源在 `ops/mpt-patches/voice.py`，服务器经 compose bind-mount 覆盖容器 `app/services/voice.py`。
- BGM：`pickBgm(date)` 三首星空曲按日轮换，路径必须在 MPT 白名单 `resource/songs/` 内（服务器 `storage/bgm-xingzuo/` 挂载到 `resource/songs/xingzuo/`），目录外**静默丢 BGM**。曲目许可记录 `ops/mpt-patches/BGM.md`。素材过滤 basename `xingzuo-` 前缀（20 张水墨星座图在 `storage/local_videos/`）。
- 账本：`mp_publishes` 三元唯一索引 `(date, platform, content)`，xz 行 `content='xz'`。⚠️ **两线幂等互相必须按 content 过滤**——xz 是 D-1 晚发「明日」内容，日运线次日同 date 同平台会撞行；`publish-daily.ts` 已加 `content='daily'` 过滤（commit 47f16ca），改任一侧账本查询时保住这两个过滤器。
- internal 触发：`/api/internal/xz/regenerate`、`/api/internal/xz/publish/regenerate`（token 门/404 掩护同 mp-daily 系列；默认 date=明天，publish 默认 force:true）。admin `/admin/mp-daily` 页尾「星座榜」区块可点。
- 查账：xz_daily 表（date pk，degraded=1 表示 AI 降级用模板稿）；发布以 `mp_publishes` content='xz' 行为准；生成失败不外抛，以钉钉素材消息 ✓/✗ 为准。

### 一行 SSH

Mac（原环境）：

```bash
ssh -i /Users/edy/Downloads/renliangbj.pem -o StrictHostKeyChecking=accept-new ubuntu@140.143.168.131 '<cmd>'
```

**Windows 本机（C:\Users\mailr，2026-07-14 起）**：私钥 `C:\Users\mailr\Downloads\windows.pem`（RSA，腾讯云密钥对 `lhkp-mjmx4yys`，用户 2026-07-14 重绑）。这台机连服务器有**两个必踩的坑**：

1. **key 权限**：Windows NTFS 上 `chmod 600` 不生效，ssh 会因权限过开放拒绝加载私钥（报 `type -1` / `Permission denied (publickey)`）。**必须先把 key 复制到 `/tmp` 再 chmod**：`cp /c/Users/mailr/Downloads/windows.pem /tmp/wk.pem && chmod 600 /tmp/wk.pem`，之后 `-i /tmp/wk.pem`。
2. **Clash 绕海外致 SSH 不通**：本机挂 Clash（Clash Verge Rev，mihomo 内核，混合端口 `127.0.0.1:7897`）时，SSH 到国内服务器 22 会被绕到海外节点，卡在 `Connection timed out during banner exchange`（TCP 22 通、curl 443 通，唯独 SSH banner 收不到就是这个）。判断：`curl -s ifconfig.me` 出口是不是海外 IP。**⚠️ 2026-07-14 实测确认的真根因是「代理模式」不是 TUN**：Clash 处在**「全局模式」(`mode: global`)** 时无差别把所有流量（含 SSH）绕海外，**规则表压根不看**——此时「加 DIRECT 规则」「加 ProxyCommand」全都无效，两条路都卡 banner exchange。**最简解：把 Clash 切到「规则」模式**（Verge 界面点一下即可），规则模式对国内 IP `140.143.168.131` 自动走 DIRECT，SSH 立刻通、海外流量照样翻墙、完全不用关 Clash 或改任何 SSH 参数（此时出口 IP 仍显示海外是正常的，那是别的流量的默认代理）。切完直接裸连 `ssh -i /tmp/wk.pem ...` 即可，无需 ProxyCommand。其它兜底解：① 切「直连」模式或退出 Clash（全走裸网络，翻墙断）；② 仍想全局翻墙又要连服务器，才需 `IP-CIDR,140.143.168.131/32,DIRECT` 规则 + `-o ProxyCommand='connect -H 127.0.0.1:7897 %h %p'`（`connect` 是 Git Bash 自带 `/mingw64/bin/connect`）——但规则模式下这步已不必要。Verge 无 TCP 控制口（`external-controller: ''`，只留 named pipe `\\.\pipe\verge-mihomo`），要脚本切模式得走管道，不如界面点一下快。

RSA key + OpenSSH 10.x 默认禁 ssh-rsa(SHA-1)，需加 `-o PubkeyAcceptedKeyTypes=+ssh-rsa`。完整一行（Clash 常开、已配 DIRECT 规则时）：

```bash
ssh -o ProxyCommand='connect -H 127.0.0.1:7897 %h %p' -i /tmp/wk.pem \
  -o IdentitiesOnly=yes -o PubkeyAcceptedKeyTypes=+ssh-rsa \
  -o StrictHostKeyChecking=accept-new ubuntu@140.143.168.131 '<cmd>'
```

关掉 Clash 时去掉 `-o ProxyCommand=...` 那段即可（裸网络直连）。腾讯云控制台侧还有两条不依赖本机网络的通道：实例「登录」开 **OrcaTerm**（TAT 免密），或「执行命令」页跑非交互脚本（都从腾讯云内网连服务器，不受本机 Clash 影响）。

### 推改动 + 重建（rsync 全量，最稳）

```bash
# 在本地（occult repo 根）
rsync -az --delete \
  -e "ssh -i /Users/edy/Downloads/renliangbj.pem" \
  --exclude '.git' --exclude 'node_modules' --exclude '.next' --exclude 'data' \
  --exclude '.env.local' --exclude '.env.prod' --exclude '.turbo' --exclude '.claude' \
  ./ ubuntu@140.143.168.131:~/occult/

# 在服务器（.env.prod 已在，改代码不用动它）
ssh -i /Users/edy/Downloads/renliangbj.pem ubuntu@140.143.168.131
cd ~/occult
docker compose build --no-cache   # 必须 --no-cache
docker compose up -d
docker compose exec qingyun env | grep -c -E '^(WECHAT_|AI_GATEWAY_|SESSION_)'  # 期望 ≥9（防御 #8）
curl -sS http://127.0.0.1:3100/api/healthz
```

### 验证 API（外部）

```bash
curl -sS https://www.wenshanai.com/api/healthz
# IP 兜底（应 301 到域名）：curl -sSI http://140.143.168.131:3100/ | head -2
# 裸域归一：curl -sSI https://wenshanai.com/ | head -2  # 期望 301 → www
```

## 3. 已知坑 / 反复踩

1. **`conversationId: null` 必须用 `.nullish()` 不是 `.optional()`** — 4 个 route schema：`/api/chat`、`/api/divination/{qianwen,bazi,meihua}`。ChatWindow 首次会话显式传 `null`，`.optional()` 只接 string|undefined 会 400。dream 路由是手解析 typeof 的不受影响。
2. **Cookie secure flag** 走 `lib/auth/cookie-flags.ts` 的 `shouldSecureCookie()`。2026-07-15 域名备案通过、IP 入口已 301 收口 → `.env.prod` 恢复 `COOKIE_SECURE=true`。（2026-07-09～07-15 未备案期间曾设 `false`，为的是让 IP:3100 http 逃生入口能种 cookie；该妥协已随备案撤销。）
3. **腾讯云防火墙/安全组 :3100** 必须放通入站 TCP `0.0.0.0/0 → 3100`。现机是 Lighthouse，走控制台「防火墙」页（不是 CVM 安全组）。出现"内部 healthz 200，外部 timeout 000"就是防火墙没生效（不是 docker / iptables 的问题）。
4. **AI 网关** 用 `lib/ai/gateway.ts` 抽象，env 优先级 `AI_GATEWAY_* > DEEPSEEK_* > 默认`。线上是火山方舟 ARK：
   - `AI_GATEWAY_BASE_URL=https://ark.cn-beijing.volces.com/api/v3`
   - `AI_GATEWAY_MODEL=deepseek-v4-flash-260425`（火山用裸模型名，无 provider 前缀）
5. **pnpm isolated layout** native 依赖在 `node_modules/.pnpm/`，**不要**在 Dockerfile 里显式 COPY native deps，Next standalone 已经 trace 进 `.next/standalone/node_modules/.pnpm/`。
6. **数据卷 uid 漂移** 容器 nextjs uid=1001 ≠ host ubuntu uid=1000 → SQLITE_CANTOPEN。`sudo chown -R 1001:1001 ~/occult/data`。
7. **chat 路径必须 hideNav** — `BottomNav` 与各 sticky bottom-0 的 ChatInput/Launcher z-index 冲突，已在 `components/layout/BottomNav.tsx` 通过 `HIDE_NAV_PREFIXES` 处理。
8. **服务器 `.env.prod` 易丢** — 历史踩过：编辑/重建后 AI_GATEWAY_API_KEY 不见了只剩 `COOKIE_SECURE=false`。容器看似 healthy 但所有 AI 调用静默 fallback "AI 卡了一下"。每次 deploy 后必须 `docker compose exec qingyun env | grep AI_GATEWAY_API_KEY` 验一遍非空。完整 env 模板见仓库 `.env.prod.example`。
9. **AI 超时 30s 太紧** — 八字/梅花长 prompt 经常 25s+，必须 `AI_TIMEOUT_MS=60000` 起步。30s 会以 30s 整命中 abort，前端落到 fallback 文案，看上去像 AI 报错实则超时。
10. **shadcn Select trigger 关闭时显示 raw value** — 当 SelectItem value（如 `"3"`、`"unknown"`）跟 children 文本（如 `"寅时 (03:00-05:00)"`）不一致，关闭状态会显示 `"3"`、`"unknown"`。修法：trigger 里不用 `<SelectValue>`，自己用 `<span>{computedLabel}</span>` 算文本。见 `components/onboarding/DatePicker.tsx` 的 `hourTriggerLabel`。
11. **流式输出被 React 18 batching 合到一帧** — `for await` 同 microtask 内多次 `setState(streamingText)` 会合并成一次 commit，UI 上是"5 秒空白后整段砸出"。修法：用 `requestAnimationFrame` 节流，每帧 1 次 setState；finally 时 `cancelAnimationFrame` 防止流式气泡复活。见 `app/chat/_components/ChatWindow.tsx`。
12. **DatePicker 历法切换** — `calendarType` 不能只塞在 `DatePickerValue` 里，否则 value 为 null 时切换被吃掉。修法：组件内部 `useState<CalendarType>` 维护 `pickedCalendar`，与 value 解耦。
13. **服务器 ~/occult 不是 git repo，patch 上下文易飘** — 每次 `git apply` 失败时，直接 `scp`/`rsync` 整个文件覆盖更稳：`scp -i /Users/edy/Downloads/renliangbj.pem <local-file> ubuntu@140.143.168.131:~/occult/<path>`，再 build --no-cache。
14. **反代链后 `url.origin` 不可达，服务端 redirect 必须用相对 Location** — 容器在 域名→中转机→:3100 反代后面，route handler 里 `new URL(req.url).origin` 是 `http://0.0.0.0:3000`，`NextResponse.redirect(new URL(dest, url.origin))` 会把这个不可达地址发给浏览器。修法：`new NextResponse(null, {status:302, headers:{location:"/relative/path"}})`（RFC 7231 允许相对 Location）。见 `app/s/[n]/go/route.ts`。烧进图片/对外的绝对 URL 一律用 `PUBLIC_BASE_URL`，不用请求推导。
15. **AI 流式响应无 usage 帧 → tokensUsed=0 误判失败** — OpenAI 协议流式默认不吐 usage，必须 `stream_options.include_usage`（gateway.ts 已配 `includeUsage: true`）。判 AI 失败一律用 `isAiFallback(text)`（lib/ai/client.ts），**绝不要**用 `tokensUsed === 0`——成功响应在无 usage 帧时也是 0。2026-07-07 mp-daily 全量误降级踩坑。
16. **本地 Mac DNS 污染 ark.cn-beijing.volces.com** — 解析到 Facebook IP（face:b00c）导致本地 dev AI 全走兜底文案。生产不受影响。本地调试 AI 需处理代理/DNS 规则；判断是否此问题：跑 `nslookup ark.cn-beijing.volces.com`。
17. **cron_runs 的 running 行会残留 + node-cron 是进程内调度** — `logCronRun` 先写 running 再执行任务，容器中途重启时该行永久停留在 running（无回收逻辑），查账时 running 超过 1 小时视同 failed。另：node-cron 调度在进程内，多副本部署 = 每副本各触发一次（现靠 `generateDailyArticle` 幂等兜底，扩副本前需重新评估——分布式锁或外置调度）。
18. **新公开 API 路由必须同步加 middleware `PUBLIC_PREFIXES`** — middleware 对所有 `/api/*` 无 cookie 一律 401，路由自己做 token 鉴权也拦不住（2026-07-07 `/api/mp-assets/` 上线后钉钉直链全 401 踩坑）。凡"未登录可访问"的路由，上线自查 middleware.ts + middleware.test.ts 加放行断言。
19. **`--no-cache` 构建缓存会撑爆磁盘** — 79G 盘，每次 --no-cache 全量构建产生 ~5-8G 缓存层且永不复用，2026-07-10 堆到 51G 把盘打满 100%：admin/主应用 SQLite 全报 `SQLITE_IOERR_SHMSIZE`（WAL 共享内存写不进），正在跑的构建静默憋死（nohup 日志无 ERROR 无 DONE，进程消失）。**每次 --no-cache 构建成功后顺手 `docker builder prune -af`**；排查「数据读取失败/disk I/O error」先 `df -h`。
20. **服务器长时命令（build --no-cache ≈8 分钟）SSH 会话必断 Broken pipe** — 一律服务器侧 `nohup bash -c "docker compose build --no-cache && docker compose up -d && echo DONE" > /tmp/occult-build.log 2>&1 &` 脱会话执行，本地轮询日志抓 DONE，别让构建挂在 SSH 长连接上。

## 4. 文档导航

- 设计 spec：`docs/superpowers/specs/2026-04-24-qingyun-ai-design.md`
- 实施计划：`docs/superpowers/plans/2026-04-24-qingyun-ai-{p1-skeleton,p2-features}.md`
- coin 项目（同服务器邻居）：`~/Desktop/workspace/coin/.claude/skills/deploy/SKILL.md` + `coin/CLAUDE.md`

## 5. 给 Claude 的协作约定

- 部署相关问题先看本文件 §2 §3，再去翻 coin 项目对照。
- 改 schema 时同步检查 `app/chat/_components/ChatWindow.tsx` 的 fetch body 是否传 `null`。
- UI 改完跑 `pnpm typecheck && pnpm test` 才说"完成"。
- 推 patch 到服务器后必须 `--no-cache` 重建（否则 Docker 复用旧 layer 看似成功实则未生效）。
