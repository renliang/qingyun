# 独立后台管理系统（admin-app） — 设计 spec

- 日期：2026-07-06
- 背景：公众号日运交付页 `/admin/mp-daily` 当前是主应用（C 端）里的一个白名单页面。用户决定把运营后台从 C 端**彻底分离**：独立应用、独立容器、独立端口、独立账号体系。目的：① 代码/发布/故障与 C 端互不影响；② 安全隔离（不暴露在公网主域名下）；③ 为后续运营功能（更多看板、内容管理）铺底。
- 上期交付：公众号每日日运跑批（`2026-07-06-mp-daily-article-design.md`）。

## 1. 目标与非目标

**目标**
1. occult 仓库内新增 `admin-app/` 独立 Next.js 应用，独立容器跑在主机 **:3200**，直连 IP 访问（`http://140.143.168.131:3200`）。
2. 账号密码登录（env 配置单管理员），HMAC 签名 session cookie，7 天有效，登录失败限速。
3. 三个页面：数据看板 `/`、公众号日运 `/mp-daily`（现有功能全量迁移）、跑批记录 `/cron`。
4. 主应用瘦身：删除 `app/admin/`、`app/api/admin/`、`lib/auth/admin.ts`、`ADMIN_PHONES`。

**非目标（YAGNI）**
- 不做多管理员/角色权限（单人运营，env 单账号）。
- 不做 HTTPS/子域名（http 直连 IP，风险靠强密码+限速控制；介意时下期上 `admin.` 子域名 + certbot）。
- 不做分享回流漏斗看板（visit/scan/convert 埋点在 console 日志不在 DB；埋点落库后下期加）。
- 不做图表库（近 7 日趋势用纯 CSS 柱状条）。
- admin 不引 drizzle、canvas、AI SDK——生成管线全部留在主应用。

## 2. 架构

```
浏览器 ── http://140.143.168.131:3200 ──▶ qingyun-admin 容器（Next.js standalone，:3000）
                                             │
               ┌─────────────────────────────┼─────────────────────────┐
               │ 读（直连）                   │ 写（转发）               │
               ▼                             ▼                         │
   /app/data/qingyun.db              http://qingyun:3000              │
   better-sqlite3 readonly:true      /api/internal/mp-daily/regenerate │
   （raw SQL，不 import 主应用       header: x-internal-token          │
     drizzle schema）                （docker compose 内网）           │
               ▼                                                       │
   /app/data/mp/{date}.png ◀── 卡片图直接读文件 ──────────────────────┘
```

- **读直连**：admin 容器挂载 `./data:/app/data`（文件系统 **rw** 挂载——SQLite WAL 模式下 readonly 进程偶尔需写 `-shm`；代码层用 `new Database(path, { readonly: true })` 保证只读）。查询全部 raw SQL（简单 SELECT / count / group by），与主应用 schema 零耦合。
- **写转发**：唯一写操作「重新生成文章」由主应用执行。主应用新增 `POST /api/internal/mp-daily/regenerate`，校验 `x-internal-token` header 对 env `INTERNAL_API_TOKEN`（两容器共享该 env），缺失/不匹配一律 **404**（该路由经 :3100/公网域名可达，token 是硬门槛 + 404 掩护）。admin 经 compose 内网 service 名 `http://qingyun:3000` 调用。
- **known limitation**：主应用完全停机时，admin 首次打开 WAL 库可能失败（`-shm` 恢复需要 writer）；重启主应用即恢复。后台数据本来就依赖主应用活着才有更新，可接受。

## 3. 目录结构

```
admin-app/
├── package.json          # next / react / react-dom / better-sqlite3（+ dev: typescript, vitest, @types/*）
├── next.config.ts        # output: "standalone"
├── tsconfig.json
├── middleware.ts         # 除 /login、/api/login 外全站校验 session cookie，无效 → redirect /login
├── Dockerfile            # build context = 仓库根（复用主应用 Dockerfile 手法，多阶段 + standalone）
├── app/
│   ├── layout.tsx        # 根布局（极简全局样式，不引主应用 UI 库）
│   ├── login/page.tsx    # 登录表单（user/password → POST /api/login）
│   ├── (admin)/layout.tsx    # 侧边导航：看板 / 公众号日运 / 跑批记录 + 退出登录
│   ├── (admin)/page.tsx      # 数据看板
│   ├── (admin)/mp-daily/page.tsx
│   ├── (admin)/cron/page.tsx
│   └── api/
│       ├── login/route.ts        # 验证账密 → Set-Cookie
│       ├── logout/route.ts       # 清 cookie
│       ├── mp-daily/regenerate/route.ts   # 校验 session → 转发主应用内部 API
│       └── mp-daily/card/[date]/route.ts  # 校验 session → 读 data/mp/{date}.png（?v=xhs 变体）
├── lib/
│   ├── db.ts             # 打开 DATA_DIR/qingyun.db（readonly），惰性单例
│   ├── auth.ts           # scrypt 验密 + HMAC cookie 签发/校验 + 登录限速（进程内 Map）
│   ├── main-api.ts       # regenerateArticle(date?) → fetch 主应用内部 API
│   └── queries.ts        # 看板/文章/cron 的 raw SQL 查询函数（纯函数，接受 db 参数，可测）
└── scripts/hash-password.mjs   # node scripts/hash-password.mjs '<password>' → 输出 scrypt hash
```

组件迁移：`CopyArticleButton` / `CopyTextButton` / `RegenerateButton` 从主应用 `app/admin/mp-daily/_components/` **复制**到 `admin-app/app/(admin)/mp-daily/_components/`（不共享——两应用零 import 关系），随后删除主应用原件。

## 4. 鉴权设计

| 项 | 值 |
|---|---|
| env | `ADMIN_USER`、`ADMIN_PASSWORD_HASH`（格式 `scrypt:<salt_hex>:<hash_hex>`）、`ADMIN_SESSION_SECRET` |
| 验密 | Node 内置 `crypto.scrypt`（N=16384, r=8, p=1, keylen=64），`timingSafeEqual` 比较 |
| cookie | `qyadmin_session=<exp_epoch>.<hmac_sha256(exp, SECRET)>`；HttpOnly、SameSite=Lax、Path=/、Max-Age 7 天、**不设 Secure**（http 直连） |
| middleware | 校验 HMAC + 未过期；失败 redirect `/login`（API 路由返回 401 JSON） |
| 登录限速 | 进程内 `Map<ip, {count, resetAt}>`：同 IP 15 分钟窗口内最多 5 次失败，超限返回 429；成功清零 |
| 启动校验 | 三个 env 任一缺失 → 登录接口直接 500 并 console.error（fail-closed，页面提示"后台未配置"） |

风险声明（写进登录页脚注）：http 明文传输，密码仅在你自己设备与服务器间过网；强密码 + 限速 + 可选 Lighthouse 防火墙限源 IP。

## 5. 页面与数据

### 5.1 数据看板 `/`（RSC，每次请求实查）

| 区块 | SQL 来源 |
|---|---|
| 总用户 / 总建档 / 总对话数 | `count(*)` on users / profiles / messages（role='user'） |
| 今日新增用户 / 今日对话 | 库内 `created_at` 为 UTC（CURRENT_TIMESTAMP）；「今日」按 Asia/Shanghai 口径——应用层算出北京今日零点对应的 UTC 字符串作为参数：`created_at >= ?` |
| 近 7 日对话趋势 | messages 按日 group by，纯 CSS 柱状条（div 宽度百分比） |
| 近 7 日功能调用 | rate_limit_events 按 bucket group by |
| DB 异常 | 查询 try/catch，失败区块显示「数据读取失败」不白屏 |

### 5.2 公众号日运 `/mp-daily`（功能与现主应用页面等价）

- 今日文章：标题 + `content_html` 预览（iframe srcdoc 或 dangerouslySetInnerHTML，HTML 为自产内容）
- degraded 黄条、跨日横幅「生成今日文章」（today ≠ 库内最新 date 时）
- 复制全文（富文本 ClipboardItem + execCommand 降级）、卡片图预览/下载、小红书区块（复制文案 + 竖图 `?v=xhs`）、重新生成按钮
- 最近 7 天历史日期列表（与现状等价，详情查看仍为下期候选）
- 人工发布流程提示文案原样保留

### 5.3 跑批记录 `/cron`

- cron_runs 最近 50 条：job 名 / 状态 / 耗时 ms / started_at
- `running` 且 started_at 距今 >1h → 标红「疑似失败」（对应 CLAUDE.md 坑 #15）

## 6. 主应用改动

1. **新增** `app/api/internal/mp-daily/regenerate/route.ts`：校验 `x-internal-token` ≡ env `INTERNAL_API_TOKEN`（env 缺失或不匹配 → 404）；body `{ date? }` 缺省今日，`DATE_RE` 校验；调 `generateDailyArticle(date, { force: true })`；返回 `{ ok, degraded }`。不记 rate_limit_events。
2. **删除**：`app/admin/`（页面+组件）、`app/api/admin/`（regenerate + card 两个 route）、`lib/auth/admin.ts`、env schema 与 `.env.prod.example` 中 `ADMIN_PHONES`，及其全部测试。
3. `lib/mp/`、cron、instrumentation、生成管线**不动**。

## 7. env 变更汇总（`.env.prod.example` 同步）

| 变量 | 容器 | 说明 |
|---|---|---|
| `INTERNAL_API_TOKEN` | 主应用 + admin | ≥32 字节随机串（`openssl rand -hex 32`） |
| `ADMIN_USER` | admin | 登录用户名 |
| `ADMIN_PASSWORD_HASH` | admin | `scrypt:<salt>:<hash>`，由 hash-password 脚本生成 |
| `ADMIN_SESSION_SECRET` | admin | `openssl rand -base64 64` |
| `DATA_DIR` | admin | 默认 `/app/data`（本地 dev 指 `./data` 或主应用 dev.db 所在处） |
| `MAIN_APP_ORIGIN` | admin | 默认 `http://qingyun:3000`（本地 dev `http://localhost:3000`） |
| ~~`ADMIN_PHONES`~~ | 主应用 | **删除** |

## 8. 部署

- `docker-compose.yml` 新增 service `qingyun-admin`：`build: { context: ., dockerfile: admin-app/Dockerfile }`、`ports: ["0.0.0.0:3200:3000"]`、`volumes: ["./data:/app/data"]`、`env_file: .env.prod`、与 `qingyun` 同默认网络、`restart: unless-stopped`。
- 服务器 1.7G 内存：两镜像**串行**构建（先 qingyun 后 qingyun-admin），不并行。
- Lighthouse 防火墙放通入站 TCP **3200**（控制台「防火墙」页）。
- 上线验证：`curl http://127.0.0.1:3200/login` 200；浏览器登录 → 看板出数 → mp-daily 页与旧页功能对齐 → 重新生成按钮走通（容器日志见 `[mp-daily] regenerate`）→ 旧路径 `demo.aifuturex.com/admin/mp-daily` 404。

## 9. 测试

1. `auth` 单测：scrypt 验密（对/错/格式坏）、cookie 签发→校验往返、过期拒绝、篡改拒绝、限速触发与窗口重置。
2. `queries` 单测：内存 SQLite 建表灌数据 → 各看板查询/文章查询/cron 查询断言（纯函数注入 db）。
3. `main-api` 单测：fetch stub——token 注入、非 2xx 抛错。
4. 主应用内部 API 测试：无 token 404、错 token 404、正确 token 200（generateDailyArticle stub）、env 未配 404；沿用现有 route 测试手法。
5. middleware 测试：无 cookie 重定向 /login、有效 cookie 放行、API 401。
6. 主应用全量回归：`pnpm typecheck && pnpm test` 不掉（admin 删除后相关测试同步删）。
7. admin-app 独立 `pnpm typecheck && pnpm test`（vitest，独立 node_modules）。

## 10. 已知风险（有意接受）

1. **http 明文**：登录密码明文过网。缓解：强密码、限速、可选防火墙限源 IP；升级路径为子域名 + certbot（下期候选）。
2. **内部 API 公网可达**：`/api/internal/*` 经 demo 域名也能打到，安全性完全依赖 `INTERNAL_API_TOKEN`（≥32 字节随机）+ 404 掩护 + 该接口本身无破坏性（只是重新生成当日文章，幂等 upsert）。
3. **WAL 冷启动**：主应用停机期间 admin 首次打开库可能失败，重启主应用恢复。
4. **进程内限速**：容器重启清零。单管理员场景可接受。
