# 分享回流闭环 — 域名收口 + 签文承接页

- 日期：2026-07-06
- 状态：已批准（brainstorming session 拍板）
- 产品目标：拉留存/增长。本期只做「分享回流」闭环；PWA 日运推送后置为下一期。

## 背景与问题

A0 已交付：签图烧回流 QR（`9c8c0d9`）+ 无 cookie 打开计数（`35833e4`）+ 分享按钮接线（`e25e93b`）。但链路有两处断裂：

1. **QR 指向 IP 直连**：生产 `.env.prod` 里 `PUBLIC_BASE_URL=http://101.32.221.117:3100`，签图烧的是裸 IP。而线上已有 HTTPS 域名 `https://demo.aifuturex.com`（49.233.35.220 中转反代 → 101.32.221.117:3100，healthz 已验证 200）。
2. **扫码落在登录墙**：QR 指向站点根路径，首页对未登录访客渲染 LoginGate。朋友扫码看不到那张签，只看到"请登录"——社交钩子断裂。

## 方案总览

两个部分，可独立交付，A 先于 B 部署（B 烧的新 QR 依赖 A 的域名）：

- **A. 域名收口**：`PUBLIC_BASE_URL` 切域名、cookie secure 翻正、IP 入口 301。
- **B. 承接页 `/s/[n]`**：未登录可看的静态签文落地页 + 「我也求一签」CTA + 漏斗埋点。

## A. 域名收口

### A1. `PUBLIC_BASE_URL` 切域名

服务器 `.env.prod`：`PUBLIC_BASE_URL=https://demo.aifuturex.com`。此后新渲染的签图 QR 全部指向域名。同步更新 `.env.prod.example` 注释。

### A2. Cookie secure 翻正

删除 `.env.prod` 的 `COOKIE_SECURE=false`（`shouldSecureCookie()` 默认按 NODE_ENV 判定 → prod 下 secure=true）。

**明确的副作用**：`http://101.32.221.117:3100` 直连将无法登录（secure cookie 在 http 下种不上）。IP 入口降级为仅调试 healthz 用。这是收口的本意，非回归。

同步更新仓库 `CLAUDE.md` §2/§3：外部验证命令改用域名；坑 #2 标记已完成。

### A3. IP host 301 兜底

已分发的旧签图 QR 烧的是 `http://101.32.221.117:3100`。在 `middleware.ts` 加一条：请求 `host` 头为 `101.32.221.117:3100` 时，301 到 `https://demo.aifuturex.com` + 原路径。

- 豁免 `/api/healthz`（容器内部探活走 `127.0.0.1:3000`，host 不同本就不命中，豁免是双保险）。
- 部署脚本/文档里的内部验证命令（`curl http://127.0.0.1:3000/api/healthz`）不受影响。

## B. 承接页 `/s/[n]`

### B1. 路由与 URL

- 页面：`app/s/[n]/page.tsx`。`n` = 签号 1-100。
- Query：`?d=<slug>`，六维度短 slug 映射（新增 `lib/divination/dim-slug.ts` 双向映射）：

| slug | 维度 |
|---|---|
| overall | 综合运势 |
| career | 事业学业 |
| wealth | 财运 |
| love | 感情姻缘 |
| social | 人际贵人 |
| health | 平安健康 |

- 刻意用短 ASCII slug 而非中文维度名：中文 percent-encode 后 URL 长 3 倍，108px QR 的模块密度会逼近可扫极限。
- 无 PII：URL 只含签号 + 维度，与 slip-image 同一原则。

### B2. 渲染

- Server Component 直读 `SLIPS_V2` 静态数据（走 `getSlip`），展示：签号、`title`、`level`（吉凶等级章）、`poem` 全文、当前维度 `readings` 一段。视觉沿用素笺仙气体系（米黄纸 + 朱印，参考 `SlipReportCard` 风格，但独立轻量实现，不复用聊天卡组件）。
- 页面纯静态可长缓存（签文内容不可变；登录态分流收在 B4 的 go 路由，页面不读 cookie）。
- **绝不调 LLM**。AI 限流恒 0 的债未修（TODOS.md P1），公开页碰 AI = 把不设防端点摆上桌。落地页只用静态解读。
- OG meta：`title`（第 N 签·等级·签题）、`description`（poem）、`og:image` 指向现有 `/api/divination/slip-image/[n]?category=<维度>`——落地页链接贴到微信/社交也出卡片。

### B3. 参数容错

- `n` 非 1-100 整数、或 `getSlip` 抛错 → `notFound()`（404 是真错误）。
- `d` 非法/缺失 → 降级"综合运势"（与 slip-image 对非法 category 的容错一致，展示性参数不 404）。

### B4. CTA 与登录态分流 — `/s/[n]/go`

落地页底部主 CTA「我也求一签」，href = `/s/[n]/go?d=<slug>`。`app/s/[n]/go/route.ts`（GET）：

1. 记 CTA 点击埋点（见 B5）。
2. 读 session cookie：有 → 302 `/chat?src=share`；无 → 302 `/onboarding?src=share`。
3. 跳转目标是服务端固定集合，不接受任何用户传入 URL——无 open-redirect 面。

页面路由默认放行（middleware 只拦 `/api/*`），`/s/...` 不需要动 `PUBLIC_PREFIXES`。

### B5. 埋点（串成漏斗）

沿用 `share-metrics.ts` 的 `[slip-share]` 结构化 console 行模式（真 metrics 后端等 Sentry 接入）：

| 阶段 | 读数 | 状态 |
|---|---|---|
| 图片被打开 | `[slip-share] view` | 已有 |
| 落地页浏览 | `[slip-share] landing slip=N d=slug`（无 session 才记，同 view 逻辑） | 本期新增 |
| CTA 点击 | `[slip-share] cta slip=N d=slug session=0/1` | 本期新增 |
| 建档转化 | onboarding 完成时若带 `src=share` 记 `[slip-share] convert` | 本期新增 |

`logShareLandingView` / `logShareCta` 加入 `lib/observability/share-metrics.ts`。convert 埋点在 onboarding 完成落库处按 `src` 参数打点（前端把 `src=share` 透传到完成请求即可，不新增表）。

### B6. QR 改指向

`app/api/divination/slip-image/[n]/route.ts` 的 `shareUrl`：从裸 `PUBLIC_BASE_URL` 改为 `${PUBLIC_BASE_URL}/s/${n}?d=${slugOf(category ?? "综合运势")}`。env 读取失败的回退同理拼 `url.origin`。

## 测试

- `dim-slug.ts` 双向映射单测（6 正 + 非法降级）。
- 落地页 RTL：正常渲染（签文/等级/维度解读/CTA href）、`n` 越界 404、`d` 非法降级 overall、OG meta 断言。
- `/s/[n]/go` route 单测:有/无 cookie 的 302 目标、埋点调用。
- `share-metrics` 新函数单测（含登录态不记 landing）。
- `slip-render`/slip-image route 现有测试更新：QR URL 断言改为 `/s/…` 形态。
- middleware 单测：IP host 301（含 healthz 豁免）、域名 host 不重定向。
- e2e：`share-landing.spec.ts`（打开落地页 → 点 CTA → 到 onboarding）。

## 部署顺序与验证

1. 代码 rsync + `--no-cache` 重建（老规矩）。
2. 改 `.env.prod`（A1/A2）→ `up -d` → `docker compose exec qingyun env | grep PUBLIC_BASE_URL` 验证。
3. 外部验证：`curl -sS https://demo.aifuturex.com/api/healthz`；开一张新签图确认 QR 指向 `https://demo.aifuturex.com/s/…`；无痕浏览器扫码走通 落地页 → CTA → onboarding。
4. 旧链路回归：`http://101.32.221.117:3100/任意路径` 301 到域名。

## 不做的（YAGNI）

- 落地页 AI 个性化解读（成本防线 + 债未修）。
- OG meta 之外的 SEO。
- 微信 JS-SDK 分享/保存（等服务号主体）。
- PWA 推送 + cron 日运 job：下一期。
- 埋点落库/看板：console 行 + grep 够用，对齐 A0 决议。

## 风险

- **中转机反代未知配置**：49.233.35.220 的反代规则不在本仓库掌控内。若它只转发根路径或有路径白名单，`/s/…` 可能 404。上线验证步骤 3 会暴露；若命中需登上中转机改 nginx（超出本仓库范围，届时单独处理）。
- **secure cookie 一刀切**：若还有人依赖 IP 直连使用产品（目前无证据），翻正后会"看着能开页面但永远登录不上"。A3 的 301 把这条路径整体导向域名，消除歧义。
