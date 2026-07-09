# 免登录匿名开放 + 配额防护 + 域名治理（设计 spec）

- 日期：2026-07-10
- 状态：已与用户对齐（brainstorming 三节逐节确认）
- 前置：小红书增长转向已上线（2026-07-09，spec xhs-growth-pivot）；域名 wenshanai.com 已恢复但未备案（双入口混合模式，见 CLAUDE.md §2）

## 0. 背景与决策

产品免费开放给小红书引流来的用户，当前手机 OTP 登录（mock，无真实短信）是纯摩擦：挡不住真想用的人，只流失懒得折腾的新用户。用户原始诉求「拿 UA 做唯一标识」——已澄清 UA 不唯一（同型号同版本 UA 逐字相同，会串数据/串限流桶），**拍板改用匿名 cookie 自动身份，UA 仅作画像记录**。

四个已拍板的决策：

1. **身份**：匿名 cookie 自动身份（middleware 集中发放），手机登录降级为可选绑定。
2. **配额**：用户 10 次重解读/天 + IP 60 次/天脚本墙（成本口径：单次 AI 解读 0.5–1 分钱，恶意 IP 顶格 ≤0.6 元/天）。
3. **域名**：对外物料全部用 https://www.wenshanai.com，IP 仅作应急入口不再出现在用户可见位置；用户去办 ICP 备案（2–4 周），备案通过后做最终收口。
4. **方案 A**（vs 分层门槛 B）：全部功能匿名即用，转化钩子是产品本身不是注册墙。

## 1. 免登录匿名即用

### middleware 集中发身份

- 请求无 `qy_uid` cookie 且路径非 PUBLIC_PREFIXES → middleware 生成 `crypto.randomUUID()`，在放行响应上 Set-Cookie（httpOnly、sameSite=lax、maxAge 1 年、secure 按 `shouldSecureCookie()` 现有逻辑），页面与 API 一致处理。
- 原「无 cookie API → 401」分支删除（身份恒存在）；PUBLIC_PREFIXES 与 LEGACY_HOSTS 301 逻辑不动。

### 下游适配

- `requireUserId` 不再抛 `UnauthenticatedError`（保留 throw 作防御性兜底，正常流量不会触达）；`LoginGate` 组件与 `openLoginModal` 登录弹窗保留但不再被身份缺失触发。
- **懒创建**：匿名 userId 首次进入需要 DB 行的路径时，调用现成的 `ensureUserWithPlaceholderProfile(userId)`（幂等）；进程内 `Set<string>` 缓存已确保过的 userId，避免每请求两次查询。
- **UA 落库**：users 表加 `ua` 列（text，default ""，迁移 0008），首次 ensure 时写入 `user-agent` 头（截断 256 字符）；仅画像/排查用，不参与任何鉴权或限流判定。
- 手机 OTP 流保留为「绑定」：`/me` 页文案改为「绑定手机号，换设备不丢记录」。

## 2. 配额防护

### 用户日配额（10 次/天）

- 范围：真调大模型的**重解读** intent（qianwen 抽签解读 / bazi / meihua / dream / chat 追问）合计 10 次/自然日（Asia/Shanghai）。
- `classify`（输入框预判）**不占**日配额，维持现有独立 60/小时桶。
- 现有各 intent 小时桶保留不动；日配额是总伞，两层都过才放行。
- 超额行为：返回温和文案「今日的缘分已经用完啦，明天再来看看 🌙」。实现机制：HTTP 429 + `{error: 文案}`——前端 `use-chat-stream.ts` 对非 200 已有现成通道（读 `error` 字段 toast 展示），用户看到的就是这句话；不为"200 包装"给五个不同响应形态的路由各写一套分支（YAGNI）。

### IP 日配额（60 次/天）

- `rate_limit_events` 表加 `ip` 列（text，default ""，同一张 0008 迁移），`recordRateLimitEvent` 记账时一并写入。
- IP 层 60 次/天，仅作脚本墙（换 cookie 刷量在此被兜住）；正常 CGNAT 共享 IP 的多个真实用户不受影响（10×6 人才会撞墙）。
- 取 IP 顺序：`x-real-ip` → `x-forwarded-for` 首段 → `"unknown"` 兜底（unknown 桶也计数，防 header 全缺时裸奔）。
- ⚠️ **部署硬依赖**：nginx 必须 `proxy_set_header X-Real-IP $remote_addr`，否则容器侧全是回环地址、全站共享一个桶。部署清单第一项，上线前必验。

### 可调 env

- `DAILY_AI_LIMIT_PER_USER=10`、`DAILY_AI_LIMIT_PER_IP=60`（垃圾值回落默认，防御同 MPT_TIMEOUT_MS 模式）。

## 3. 域名治理

### 代码侧（本次做掉）

- 全仓扫用户可见位置的 IP 字面量（分享文案/页面模板/错误提示/水印），一律换 `https://www.wenshanai.com`。
- 小红书图片水印从「问山」改为「问山｜wenshanai.com」（`xhs-images.ts` drawBrand；分隔符必须用全角 `｜`——Ma Shan Zheng 无 `·`(U+00B7) 字形，既有坑）——印字不受 SNI 拦截影响，可搜索，纯赚。
- CLAUDE.md 运维口径同步：IP 仅应急入口。

### 服务器侧（部署时）

- 验证/补配 nginx `X-Real-IP`（§2 硬依赖）。
- admin 域名化（优先级最低）：nginx 加 `admin.wenshanai.com` 反代 127.0.0.1:3200，前提证书覆盖该子域；证书不覆盖则维持 IP:3200（仅管理员自用）。

### 用户人工动作（备案）

1. 腾讯云控制台 → ICP 备案 → 新增网站备案（个人主体，信息展示类目），流程 2–4 周，期间网站照常运行。
2. **备案通过后的收口清单**（届时另行执行，代码有锚点）：
   - middleware `LEGACY_HOSTS` 加回 `101.32.221.117:3100`、`140.143.168.131:3100`（IP 访问 301 到域名）；
   - `.env.prod` 删 `COOKIE_SECURE=false`，恢复 secure cookie；
   - admin 子域证书若未办，一并办掉。

## 4. 风险与权衡（已知并接受）

- 匿名身份清 cookie 即"失忆"——免费产品可接受；重度用户有手机绑定找回路径。
- IP 桶在极端 CGNAT 场景（同出口 >6 个重度用户同日用满）会误伤——概率低，env 可调，出现再放宽。
- middleware 发 cookie 后同一请求内的 server component 读 `cookies()` 读到的是**请求头里的旧状态**（首个请求内页面拿不到刚发的身份）——首屏匿名渲染、首次交互（API 调用）时身份已在，体验无感；不为此做特殊处理。
- 未备案期间域名间歇拦截依旧存在，全域名对外意味着偶发「打不开」——已拍板接受，备案是根治。

## 5. 范围外（明确不做）

- 真实短信网关接入（MOCK_OTP_BYPASS 现状维持，绑定功能本来就低频）。
- session cookie 签名/防伪造（TODOS P1 既有项，另行排期——匿名开放不加重该风险的性质，只加重体量，由 IP 桶兜成本）。
- 设备指纹/UA+IP 组合身份。
- 备案通过后的收口执行（届时按 §3 清单另做）。
