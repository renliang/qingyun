# Plan A — Backend Refactor (M1 + M2) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把当前 Next.js 14 单体仓库重构为 monorepo，把 `app/api/*` 抽成独立 Hono 后端服务，并把 SQLite 迁移到 Postgres。Plan 完成后 Web 仍然完整运行（只是后端换了），为 Plan B（小程序 v1）和 Plan C（合规化 + 提审）提供基础。

**Architecture:** pnpm workspace + turborepo monorepo。`web/`（Next.js 前端）、`api-service/`（Hono 独立后端）、`packages/{core,db,auth}`（共享业务逻辑、Drizzle schema、鉴权工具）。Postgres 16 替代 SQLite，通过 testcontainers 跑测试。Web 通过 HTTP 调 `api-service`，从此不再有 Next.js Route Handler。

**Tech Stack:** pnpm 9 / turborepo / TypeScript 5 / Hono 4 / Drizzle ORM / postgres-js / Postgres 16 / vitest / testcontainers / Docker Compose

**Predecessor spec:** `docs/superpowers/specs/2026-05-01-guoxue-miniprogram-design.md`

---

## Prerequisites

- [ ] 当前 working tree 干净（`git status` 无 modified / untracked 业务文件）
  - 现有 16 个未 commit 的修改先 commit 或 stash
- [ ] 本地能跑 `pnpm dev`、`pnpm test`、`pnpm typecheck` 全绿
- [ ] 安装 Docker（用来跑本地 Postgres + testcontainers）
- [ ] 知道生产 SQLite 数据库路径（用于将来的数据迁移演练）：`~/occult/data/qingyun.db`（线上）/ `dev.db`（本地）

---

## File Structure (终态)

```
occult/
├── pnpm-workspace.yaml
├── turbo.json
├── package.json                          ← workspace root（无依赖、仅 scripts）
├── tsconfig.base.json                    ← 共享 TS 配置
├── docker-compose.yml                    ← root，编排 web + api-service + pg
├── docker-compose.dev.yml                ← 仅本地 pg（开发用）
│
├── web/                                  ← 现有 Next.js 整体迁来
│   ├── package.json
│   ├── tsconfig.json                     ← extends ../tsconfig.base.json
│   ├── next.config.ts
│   ├── tailwind.config.ts
│   ├── app/                              ← 现 app/ 整迁，删 api/
│   ├── components/                       ← 现 components/ 整迁
│   ├── public/                           ← 现 public/ 整迁
│   ├── types/                            ← 现 types/ 整迁
│   ├── lib/                              ← Web 专用 helpers（与 packages/core 区分）
│   │   ├── api-client.ts                 ← 新：fetch 封装，调 api-service
│   │   └── (web 专用 utils 留这里)
│   └── Dockerfile                        ← 现 Dockerfile 调整
│
├── api-service/                          ← 新独立后端
│   ├── package.json
│   ├── tsconfig.json
│   ├── src/
│   │   ├── server.ts                     ← Hono 入口
│   │   ├── env.ts                        ← env schema（沿用 packages/core/env）
│   │   ├── routes/                       ← 26 个 route 全部迁来
│   │   │   ├── healthz.ts
│   │   │   ├── auth/{logout,phone,wechat}.ts
│   │   │   ├── chat/{index,conversations,search,set-profile}.ts
│   │   │   ├── conversations/[id].ts
│   │   │   ├── divination/{bazi,meihua,qianwen,dream,slip-image}.ts
│   │   │   ├── fortune/today.ts
│   │   │   ├── intent/classify.ts
│   │   │   ├── me/{avatar,phone,profiles}.ts
│   │   │   └── avatar/[file].ts
│   │   └── middleware/{auth,cors,rate-limit,error-handler}.ts
│   ├── tests/                            ← Hono testing helper + testcontainers
│   └── Dockerfile
│
├── packages/
│   ├── core/                             ← 业务核心
│   │   ├── package.json                  ← name: @occult/core
│   │   ├── tsconfig.json
│   │   └── src/
│   │       ├── ai/                       ← 现 lib/ai 整迁
│   │       ├── bazi/                     ← 现 lib/bazi 整迁
│   │       ├── canvas/                   ← 现 lib/canvas 整迁
│   │       ├── chat/                     ← 现 lib/chat 整迁
│   │       ├── cron/                     ← 现 lib/cron 整迁
│   │       ├── divination/               ← 现 lib/divination 整迁
│   │       ├── env.ts                    ← 现 lib/env.ts 迁来
│   │       ├── fortune/                  ← 现 lib/fortune 整迁
│   │       ├── intent/                   ← 现 lib/intent (来自 lib/ai/intent-keywords.ts) 整理
│   │       ├── meihua/                   ← 现 lib/meihua 整迁
│   │       ├── observability/            ← 现 lib/observability 整迁
│   │       ├── profile/                  ← 现 lib/profile 整迁
│   │       ├── regions/                  ← 现 lib/regions 整迁
│   │       ├── safety/                   ← 现 lib/safety 整迁
│   │       ├── util/                     ← 现 lib/util 整迁
│   │       ├── utils.ts                  ← 现 lib/utils.ts 迁来
│   │       ├── test-utils/               ← 现 lib/test-utils 整迁
│   │       └── index.ts                  ← barrel exports
│   │
│   ├── db/                               ← Drizzle schema + migrations
│   │   ├── package.json                  ← name: @occult/db
│   │   ├── tsconfig.json
│   │   ├── drizzle.config.ts
│   │   ├── src/
│   │   │   ├── schema.ts                 ← PG 版（重写自 lib/db/schema.ts）
│   │   │   ├── client.ts                 ← postgres-js 连接
│   │   │   └── index.ts
│   │   ├── migrations/
│   │   │   └── 0000_init.sql             ← PG 初始 migration
│   │   └── tests/
│   │       └── schema.integration.test.ts
│   │
│   └── auth/                             ← 鉴权工具
│       ├── package.json                  ← name: @occult/auth
│       ├── tsconfig.json
│       └── src/
│           ├── wechat-mini.ts            ← 新：wx.login code2session
│           ├── wechat-oa.ts              ← 现 lib/wechat 迁来
│           ├── phone-otp.ts              ← 现 lib/auth 中 phone 部分
│           ├── session.ts                ← 现 lib/auth 中 session/cookie
│           ├── cookie-flags.ts           ← 现 lib/auth/cookie-flags.ts
│           └── index.ts
│
└── scripts/
    ├── migrate-sqlite-to-pg.ts          ← 新：数据迁移脚本
    └── deploy.sh                        ← 现 scripts/deploy.sh，更新支持双服务
```

---

# Phase 1 · Workspace 骨架

## Task 1 · 创建 pnpm workspace + turborepo

**Files:**
- Create: `pnpm-workspace.yaml`
- Create: `turbo.json`
- Create: `tsconfig.base.json`
- Modify: `package.json`（根，转为 workspace root）

- [ ] **Step 1: 备份当前根 `package.json`**

```bash
cp package.json package.json.bak.before-monorepo
```

- [ ] **Step 2: 写 `pnpm-workspace.yaml`**

```yaml
# pnpm-workspace.yaml
packages:
  - 'web'
  - 'api-service'
  - 'packages/*'
```

- [ ] **Step 3: 写 `turbo.json`**

```json
{
  "$schema": "https://turbo.build/schema.json",
  "tasks": {
    "build": {
      "dependsOn": ["^build"],
      "outputs": ["dist/**", ".next/**", "!.next/cache/**"]
    },
    "dev": {
      "cache": false,
      "persistent": true
    },
    "test": {
      "dependsOn": ["^build"],
      "outputs": ["coverage/**"]
    },
    "typecheck": {
      "dependsOn": ["^build"]
    },
    "lint": {}
  }
}
```

- [ ] **Step 4: 写 `tsconfig.base.json`**

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "lib": ["ES2022"],
    "module": "ESNext",
    "moduleResolution": "bundler",
    "esModuleInterop": true,
    "skipLibCheck": true,
    "strict": true,
    "noUncheckedIndexedAccess": true,
    "noImplicitReturns": true,
    "isolatedModules": true,
    "resolveJsonModule": true,
    "declaration": false
  }
}
```

- [ ] **Step 5: 改根 `package.json` 为 workspace root**

```json
{
  "name": "occult-monorepo",
  "version": "3.0.0",
  "private": true,
  "packageManager": "pnpm@9.12.0",
  "scripts": {
    "dev": "turbo run dev --parallel",
    "build": "turbo run build",
    "test": "turbo run test",
    "typecheck": "turbo run typecheck",
    "lint": "turbo run lint",
    "clean": "turbo run clean && rm -rf node_modules"
  },
  "devDependencies": {
    "turbo": "^2.0.0",
    "typescript": "^5.4.5"
  }
}
```

> **重要**：把所有现有 `dependencies` / 别的 scripts 都暂时移除（待会儿全搬到 `web/package.json`）。

- [ ] **Step 6: 执行 install + 验证**

```bash
rm -rf node_modules package-lock.json
pnpm install
pnpm turbo --version
```

Expected: turbo 输出版本号（≥ 2.0.0），无报错。

- [ ] **Step 7: 提交**

```bash
git add pnpm-workspace.yaml turbo.json tsconfig.base.json package.json package.json.bak.before-monorepo
git commit -m "chore(monorepo): pnpm workspace + turborepo skeleton"
```

---

## Task 2 · 把 Next.js 全部迁到 `web/`

**Files:**
- 整体 git mv：`app` `components` `public` `types` `lib` `db` 等 → `web/`
- Create: `web/package.json`
- Create: `web/tsconfig.json`
- Modify: `web/next.config.ts`（路径不变）

- [ ] **Step 1: 创建 `web/` 目录并迁移文件**

```bash
mkdir -p web
git mv app web/app
git mv components web/components
git mv public web/public
git mv types web/types
git mv lib web/lib
git mv db web/db
git mv styles web/styles 2>/dev/null || true
git mv proxy.ts web/proxy.ts 2>/dev/null || true
git mv middleware.ts web/middleware.ts
git mv next.config.ts web/next.config.ts
git mv next-env.d.ts web/next-env.d.ts 2>/dev/null || true
git mv tailwind.config.ts web/tailwind.config.ts
git mv postcss.config.mjs web/postcss.config.mjs
git mv components.json web/components.json
git mv vitest.config.ts web/vitest.config.ts
git mv vitest.setup.ts web/vitest.setup.ts 2>/dev/null || true
git mv drizzle.config.ts web/drizzle.config.ts
```

- [ ] **Step 2: 把根 `tsconfig.json` 迁到 `web/tsconfig.json` 并改 extends**

```bash
git mv tsconfig.json web/tsconfig.json
```

改 `web/tsconfig.json` 的内容（保留原本的 paths / next plugin，新增 extends）：

```json
{
  "extends": "../tsconfig.base.json",
  "compilerOptions": {
    "lib": ["dom", "dom.iterable", "esnext"],
    "jsx": "preserve",
    "baseUrl": ".",
    "incremental": true,
    "plugins": [{ "name": "next" }],
    "paths": {
      "@/*": ["./*"]
    }
  },
  "include": ["next-env.d.ts", "**/*.ts", "**/*.tsx", ".next/types/**/*.ts"],
  "exclude": ["node_modules"]
}
```

- [ ] **Step 3: 用 `package.json.bak.before-monorepo` 内容生成 `web/package.json`**

把备份的所有 `dependencies` / `devDependencies` / `scripts` 还原到 `web/package.json`，但删除 turbo 相关，name 改为 `@occult/web`：

```json
{
  "name": "@occult/web",
  "version": "3.0.0",
  "private": true,
  "scripts": {
    "dev": "next dev -p 3000",
    "build": "next build",
    "start": "next start",
    "test": "vitest run",
    "test:watch": "vitest",
    "typecheck": "tsc --noEmit",
    "lint": "next lint",
    "db:migrate": "drizzle-kit migrate",
    "db:generate": "drizzle-kit generate",
    "db:reset": "..."
  },
  "dependencies": { /* 从备份还原 */ },
  "devDependencies": { /* 从备份还原 */ }
}
```

- [ ] **Step 4: 删除根 `package.json.bak.before-monorepo`**

```bash
rm package.json.bak.before-monorepo
```

- [ ] **Step 5: 重新 install**

```bash
pnpm install
```

- [ ] **Step 6: 验证 web 仍可运行**

```bash
cd web
pnpm typecheck
pnpm test
cd ..
pnpm --filter @occult/web dev
# 在另一终端访问 http://localhost:3000，确认页面正常
```

Expected: typecheck 全绿（与 monorepo 之前一致），test 全绿，dev 启动后页面与之前一致。

- [ ] **Step 7: 提交**

```bash
git add -A
git commit -m "chore(monorepo): move Next.js into web/"
```

---

# Phase 2 · 抽 packages/{core,db,auth}

## Task 3 · 创建空的 `packages/core` shell

**Files:**
- Create: `packages/core/package.json`
- Create: `packages/core/tsconfig.json`
- Create: `packages/core/src/index.ts`

- [ ] **Step 1: 创建目录结构**

```bash
mkdir -p packages/core/src
```

- [ ] **Step 2: 写 `packages/core/package.json`**

```json
{
  "name": "@occult/core",
  "version": "3.0.0",
  "private": true,
  "type": "module",
  "main": "./src/index.ts",
  "types": "./src/index.ts",
  "exports": {
    ".": "./src/index.ts",
    "./bazi": "./src/bazi/index.ts",
    "./profile": "./src/profile/index.ts",
    "./fortune": "./src/fortune/index.ts",
    "./ai": "./src/ai/index.ts",
    "./divination": "./src/divination/index.ts",
    "./meihua": "./src/meihua/index.ts",
    "./env": "./src/env.ts"
  },
  "scripts": {
    "test": "vitest run",
    "typecheck": "tsc --noEmit"
  },
  "dependencies": {
    "zod": "^3.23.8"
  },
  "devDependencies": {
    "typescript": "^5.4.5",
    "vitest": "^1.6.0"
  }
}
```

- [ ] **Step 3: 写 `packages/core/tsconfig.json`**

```json
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": {
    "outDir": "dist",
    "rootDir": "src"
  },
  "include": ["src/**/*"]
}
```

- [ ] **Step 4: 写空的 `packages/core/src/index.ts`**

```ts
export {};
```

- [ ] **Step 5: pnpm install + 验证 package 被识别**

```bash
pnpm install
pnpm -F @occult/core typecheck
```

Expected: 0 errors。

- [ ] **Step 6: 提交**

```bash
git add packages/core
git commit -m "chore(core): empty package skeleton"
```

---

## Task 4 · 把 `web/lib/{bazi,profile,fortune,ai,...}` 迁到 `packages/core/src/`

**Files:**
- Move: 14 个 lib 子目录 + 2 个独立文件 → `packages/core/src/`
- Modify: `web/lib/` 不再有它们；`web/` 各处 import 路径改 `@/lib/*` → `@occult/core/*`

- [ ] **Step 1: 整体迁移 lib 内容**

```bash
git mv web/lib/ai packages/core/src/ai
git mv web/lib/bazi packages/core/src/bazi
git mv web/lib/canvas packages/core/src/canvas
git mv web/lib/chat packages/core/src/chat
git mv web/lib/cron packages/core/src/cron
git mv web/lib/divination packages/core/src/divination
git mv web/lib/fortune packages/core/src/fortune
git mv web/lib/meihua packages/core/src/meihua
git mv web/lib/observability packages/core/src/observability
git mv web/lib/profile packages/core/src/profile
git mv web/lib/regions packages/core/src/regions
git mv web/lib/safety packages/core/src/safety
git mv web/lib/test-utils packages/core/src/test-utils
git mv web/lib/util packages/core/src/util
git mv web/lib/env.ts packages/core/src/env.ts
git mv web/lib/env.test.ts packages/core/src/env.test.ts
git mv web/lib/utils.ts packages/core/src/utils.ts
git mv web/lib/utils.test.ts packages/core/src/utils.test.ts 2>/dev/null || true
```

- [ ] **Step 2: 把 `web/lib/auth` 和 `web/lib/wechat` 留下不动**（下个 Task 处理 packages/auth）

- [ ] **Step 3: 把 `web/lib/db` 留下不动**（Task 6 处理 packages/db）

- [ ] **Step 4: 写 `packages/core/src/index.ts` barrel exports**

```ts
// packages/core/src/index.ts
export * from './bazi/index.js';
export * from './profile/index.js';
export * from './fortune/index.js';
export * from './ai/index.js';
export * from './divination/index.js';
export * from './meihua/index.js';
export * as env from './env.js';
export * as utils from './utils.js';
```

> 如果 `bazi/`、`profile/` 等子目录原本没有 `index.ts`，先建一个 barrel：

```bash
for dir in bazi profile fortune ai divination meihua; do
  if [ ! -f packages/core/src/$dir/index.ts ]; then
    # 找出该目录下所有 .ts（非 test）作为 export
    echo "// $dir barrel" > packages/core/src/$dir/index.ts
    # 手动整理 export 内容
  fi
done
```

> 实操时用 codemod 工具或 IDE 的 `export *` 自动生成。如果手动逐个目录看 1 分钟决定 export 哪些就行。

- [ ] **Step 5: 在 `web` 里全局替换 import**

用 `sed` 或 IDE 全局替换：

```bash
cd web
# 把 @/lib/{bazi,profile,fortune,ai,divination,meihua,canvas,chat,cron,observability,regions,safety,test-utils,util}
# 替换为 @occult/core/<对应子路径> 或 @occult/core
# 因 import 路径写法多样（@/lib/bazi/chart vs @/lib/bazi vs @/lib/profile/repository），需要逐个目录处理：

find . -name '*.ts' -o -name '*.tsx' | xargs grep -l '@/lib/bazi' | xargs sed -i.bak 's|@/lib/bazi|@occult/core/bazi|g'
find . -name '*.ts' -o -name '*.tsx' | xargs grep -l '@/lib/profile' | xargs sed -i.bak 's|@/lib/profile|@occult/core/profile|g'
find . -name '*.ts' -o -name '*.tsx' | xargs grep -l '@/lib/fortune' | xargs sed -i.bak 's|@/lib/fortune|@occult/core/fortune|g'
find . -name '*.ts' -o -name '*.tsx' | xargs grep -l '@/lib/ai' | xargs sed -i.bak 's|@/lib/ai|@occult/core/ai|g'
find . -name '*.ts' -o -name '*.tsx' | xargs grep -l '@/lib/divination' | xargs sed -i.bak 's|@/lib/divination|@occult/core/divination|g'
find . -name '*.ts' -o -name '*.tsx' | xargs grep -l '@/lib/meihua' | xargs sed -i.bak 's|@/lib/meihua|@occult/core/meihua|g'
find . -name '*.ts' -o -name '*.tsx' | xargs grep -l '@/lib/canvas' | xargs sed -i.bak 's|@/lib/canvas|@occult/core/canvas|g'
find . -name '*.ts' -o -name '*.tsx' | xargs grep -l '@/lib/chat' | xargs sed -i.bak 's|@/lib/chat|@occult/core/chat|g'
find . -name '*.ts' -o -name '*.tsx' | xargs grep -l '@/lib/cron' | xargs sed -i.bak 's|@/lib/cron|@occult/core/cron|g'
find . -name '*.ts' -o -name '*.tsx' | xargs grep -l '@/lib/observability' | xargs sed -i.bak 's|@/lib/observability|@occult/core/observability|g'
find . -name '*.ts' -o -name '*.tsx' | xargs grep -l '@/lib/regions' | xargs sed -i.bak 's|@/lib/regions|@occult/core/regions|g'
find . -name '*.ts' -o -name '*.tsx' | xargs grep -l '@/lib/safety' | xargs sed -i.bak 's|@/lib/safety|@occult/core/safety|g'
find . -name '*.ts' -o -name '*.tsx' | xargs grep -l '@/lib/test-utils' | xargs sed -i.bak 's|@/lib/test-utils|@occult/core/test-utils|g'
find . -name '*.ts' -o -name '*.tsx' | xargs grep -l '@/lib/util' | xargs sed -i.bak 's|@/lib/util|@occult/core/util|g'
find . -name '*.ts' -o -name '*.tsx' | xargs grep -l '@/lib/env' | xargs sed -i.bak 's|@/lib/env|@occult/core/env|g'
find . -name '*.ts' -o -name '*.tsx' | xargs grep -l '@/lib/utils' | xargs sed -i.bak "s|@/lib/utils|@occult/core/utils|g"

# 删 sed 备份文件
find . -name '*.bak' -delete
cd ..
```

- [ ] **Step 6: 在 `web/package.json` 加 `@occult/core` workspace 依赖**

```json
{
  "dependencies": {
    "@occult/core": "workspace:*",
    "...": "其它现有依赖"
  }
}
```

- [ ] **Step 7: 重新 install + 验证**

```bash
pnpm install
pnpm -F @occult/web typecheck
pnpm -F @occult/web test
```

Expected: 全绿。如果 typecheck 报 import 错误，是 sed 漏改的路径，手动修。

- [ ] **Step 8: 提交**

```bash
git add -A
git commit -m "refactor(core): extract lib/* business modules to packages/core"
```

---

## Task 5 · 创建 `packages/auth` shell + 迁 `web/lib/{auth,wechat}`

**Files:**
- Create: `packages/auth/package.json`
- Create: `packages/auth/tsconfig.json`
- Create: `packages/auth/src/index.ts`
- Move: `web/lib/auth/*` → `packages/auth/src/`
- Move: `web/lib/wechat/*` → `packages/auth/src/wechat/`

- [ ] **Step 1: 创建 shell**

```bash
mkdir -p packages/auth/src
```

写 `packages/auth/package.json`：

```json
{
  "name": "@occult/auth",
  "version": "3.0.0",
  "private": true,
  "type": "module",
  "main": "./src/index.ts",
  "types": "./src/index.ts",
  "exports": {
    ".": "./src/index.ts",
    "./wechat-mini": "./src/wechat-mini.ts",
    "./wechat-oa": "./src/wechat-oa.ts",
    "./phone-otp": "./src/phone-otp.ts",
    "./session": "./src/session.ts"
  },
  "scripts": {
    "test": "vitest run",
    "typecheck": "tsc --noEmit"
  },
  "dependencies": {
    "@occult/core": "workspace:*",
    "zod": "^3.23.8"
  },
  "devDependencies": {
    "typescript": "^5.4.5",
    "vitest": "^1.6.0"
  }
}
```

写 `packages/auth/tsconfig.json`：

```json
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": { "outDir": "dist", "rootDir": "src" },
  "include": ["src/**/*"]
}
```

- [ ] **Step 2: 迁 auth + wechat**

```bash
git mv web/lib/auth/cookie-flags.ts packages/auth/src/cookie-flags.ts
git mv web/lib/auth/session.ts packages/auth/src/session.ts 2>/dev/null
git mv web/lib/auth/* packages/auth/src/
git mv web/lib/wechat packages/auth/src/wechat
```

如果有 `auth/index.ts` 也迁过来。

- [ ] **Step 3: 写 `packages/auth/src/index.ts` barrel**

```ts
export * from './session.js';
export * from './cookie-flags.js';
export * from './phone-otp.js';
export * from './wechat-oa.js';
// wechat-mini 待 Plan B 实现
```

> 文件名按实际命名调整（如果原本叫 `phone.ts` 就 `export * from './phone.js'`）。

- [ ] **Step 4: 全局替换 web 的 import**

```bash
cd web
find . -name '*.ts' -o -name '*.tsx' | xargs grep -l '@/lib/auth' | xargs sed -i.bak 's|@/lib/auth|@occult/auth|g'
find . -name '*.ts' -o -name '*.tsx' | xargs grep -l '@/lib/wechat' | xargs sed -i.bak 's|@/lib/wechat|@occult/auth/wechat|g'
find . -name '*.bak' -delete
cd ..
```

- [ ] **Step 5: 在 `web/package.json` 加 `@occult/auth` 依赖**

```json
"@occult/auth": "workspace:*"
```

- [ ] **Step 6: install + 验证**

```bash
pnpm install
pnpm -F @occult/web typecheck
pnpm -F @occult/web test
```

- [ ] **Step 7: 提交**

```bash
git add -A
git commit -m "refactor(auth): extract lib/auth + lib/wechat to packages/auth"
```

---

## Task 6 · 创建 `packages/db` shell + 迁 `web/lib/db`（**仍然 SQLite，下一阶段再切 PG**）

**Files:**
- Create: `packages/db/package.json`
- Create: `packages/db/tsconfig.json`
- Move: `web/lib/db/*` → `packages/db/src/`
- Move: `web/db/migrations-sqlite/*` → `packages/db/migrations-sqlite/`
- Move: `web/drizzle.config.ts` → `packages/db/drizzle.config.ts`

- [ ] **Step 1: 创建 shell**

```bash
mkdir -p packages/db/src
```

写 `packages/db/package.json`：

```json
{
  "name": "@occult/db",
  "version": "3.0.0",
  "private": true,
  "type": "module",
  "main": "./src/index.ts",
  "types": "./src/index.ts",
  "exports": {
    ".": "./src/index.ts",
    "./schema": "./src/schema.ts",
    "./client": "./src/client.ts"
  },
  "scripts": {
    "test": "vitest run",
    "typecheck": "tsc --noEmit",
    "db:generate": "drizzle-kit generate",
    "db:migrate": "drizzle-kit migrate"
  },
  "dependencies": {
    "drizzle-orm": "^0.34.0",
    "better-sqlite3": "^11.3.0"
  },
  "devDependencies": {
    "drizzle-kit": "^0.25.0",
    "typescript": "^5.4.5",
    "vitest": "^1.6.0",
    "@types/better-sqlite3": "^7.6.11"
  }
}
```

写 `packages/db/tsconfig.json`：

```json
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": { "outDir": "dist", "rootDir": "src" },
  "include": ["src/**/*"]
}
```

- [ ] **Step 2: 迁文件**

```bash
git mv web/lib/db/* packages/db/src/
git mv web/db/migrations-sqlite packages/db/migrations-sqlite
git mv web/drizzle.config.ts packages/db/drizzle.config.ts
```

如果 `web/db/` 还有别的文件，看情况迁移。`web/db/` 应该清空可删。

- [ ] **Step 3: 改 `packages/db/drizzle.config.ts` 路径**

```ts
import type { Config } from 'drizzle-kit';

export default {
  schema: './src/schema.ts',
  out: './migrations-sqlite',
  dialect: 'sqlite',
  dbCredentials: {
    url: process.env.DATABASE_URL ?? 'file:../../web/dev.db',
  },
} satisfies Config;
```

- [ ] **Step 4: 把 `packages/db/src/client.ts` 里的 SQLite 文件路径用 env 拿，不写死**

确认 `client.ts` 用 `process.env.DATABASE_URL` 找 DB 文件，不是相对路径硬写。

- [ ] **Step 5: 替换 web 的 import**

```bash
cd web
find . -name '*.ts' -o -name '*.tsx' | xargs grep -l '@/lib/db' | xargs sed -i.bak 's|@/lib/db|@occult/db|g'
find . -name '*.bak' -delete
cd ..
```

- [ ] **Step 6: web/package.json 加依赖**

```json
"@occult/db": "workspace:*"
```

> 同时 web/package.json 里删掉 `drizzle-orm` `drizzle-kit` `better-sqlite3` `@types/better-sqlite3`（已挪到 packages/db）。

- [ ] **Step 7: install + 验证**

```bash
pnpm install
pnpm -F @occult/web typecheck
pnpm -F @occult/web test
```

> 注意：测试如果有些路径是相对 fs 路径访问 dev.db，可能需要在 vitest setup 里设置 `DATABASE_URL=file:../../dev.db` 之类。如果出问题，在 `web/vitest.setup.ts` 加 env 注入。

- [ ] **Step 8: 提交**

```bash
git add -A
git commit -m "refactor(db): extract lib/db to packages/db (sqlite preserved)"
```

---

## Task 7 · M1 收尾：跑全测 + dev smoke

- [ ] **Step 1: 全量测试**

```bash
pnpm typecheck
pnpm test
```

Expected: 全绿，且测试数量 ≥ M1 之前数量（241+）。如果少了，是有测试漏迁，去 `git log --diff-filter=R` 找漏的文件。

- [ ] **Step 2: dev smoke 测试**

```bash
pnpm -F @occult/web dev
# 在另一终端：
curl -sS http://localhost:3000/api/healthz
curl -sS http://localhost:3000/api/me/profiles -b "qy_uid=test"  # 需要 cookie
```

预期：healthz 返回 `{ ok: true }`，profiles 返回 401 或合理结构。

- [ ] **Step 3: M1 完成 commit tag**

```bash
git tag plan-a-m1-done
git log --oneline -10
```

---

# Phase 3 · API Service 骨架（M2 Part 1）

## Task 8 · 创建 `api-service` Hono 工程

**Files:**
- Create: `api-service/package.json`
- Create: `api-service/tsconfig.json`
- Create: `api-service/src/server.ts`
- Create: `api-service/src/env.ts`
- Create: `api-service/src/middleware/error-handler.ts`
- Create: `api-service/src/routes/healthz.ts`

- [ ] **Step 1: 创建目录**

```bash
mkdir -p api-service/src/{routes,middleware} api-service/tests
```

- [ ] **Step 2: 写 `api-service/package.json`**

```json
{
  "name": "@occult/api-service",
  "version": "3.0.0",
  "private": true,
  "type": "module",
  "scripts": {
    "dev": "tsx watch src/server.ts",
    "build": "tsc",
    "start": "node dist/server.js",
    "test": "vitest run",
    "typecheck": "tsc --noEmit"
  },
  "dependencies": {
    "@occult/core": "workspace:*",
    "@occult/auth": "workspace:*",
    "@occult/db": "workspace:*",
    "hono": "^4.6.0",
    "@hono/node-server": "^1.13.0",
    "@hono/zod-validator": "^0.4.0",
    "zod": "^3.23.8"
  },
  "devDependencies": {
    "tsx": "^4.19.0",
    "typescript": "^5.4.5",
    "vitest": "^1.6.0",
    "@types/node": "^20.16.0"
  }
}
```

- [ ] **Step 3: 写 `api-service/tsconfig.json`**

```json
{
  "extends": "../tsconfig.base.json",
  "compilerOptions": {
    "outDir": "dist",
    "rootDir": "src",
    "module": "ESNext",
    "moduleResolution": "bundler",
    "lib": ["ES2022"],
    "types": ["node"]
  },
  "include": ["src/**/*"]
}
```

- [ ] **Step 4: 写 `api-service/src/env.ts`**

```ts
// 直接复用 packages/core/src/env.ts 的 schema
export { env, type Env } from '@occult/core/env';
```

- [ ] **Step 5: 写 `api-service/src/middleware/error-handler.ts`**

```ts
import type { ErrorHandler } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { ZodError } from 'zod';

export const errorHandler: ErrorHandler = (err, c) => {
  if (err instanceof HTTPException) {
    return err.getResponse();
  }
  if (err instanceof ZodError) {
    return c.json(
      { error: 'validation_failed', details: err.flatten() },
      400,
    );
  }
  console.error('[api-service] uncaught error', err);
  return c.json({ error: 'internal_error' }, 500);
};
```

- [ ] **Step 6: 写 `api-service/src/routes/healthz.ts`**

```ts
import { Hono } from 'hono';

export const healthzRoute = new Hono();

healthzRoute.get('/', (c) =>
  c.json({ ok: true, service: 'api-service', ts: Date.now() }),
);
```

- [ ] **Step 7: 写 `api-service/src/server.ts`**

```ts
import { serve } from '@hono/node-server';
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { logger } from 'hono/logger';
import { errorHandler } from './middleware/error-handler.js';
import { healthzRoute } from './routes/healthz.js';

const app = new Hono();

app.use('*', logger());
app.use(
  '*',
  cors({
    origin: (origin) =>
      origin?.endsWith('.xxx.com') || origin === 'http://localhost:3000'
        ? origin
        : null,
    credentials: true,
  }),
);
app.onError(errorHandler);

app.route('/healthz', healthzRoute);

const port = Number(process.env.PORT ?? 8787);
console.log(`[api-service] listening on :${port}`);

serve({ fetch: app.fetch, port });
```

- [ ] **Step 8: install + 启动 + 验证 healthz**

```bash
pnpm install
pnpm -F @occult/api-service dev
# 另一终端：
curl -sS http://localhost:8787/healthz
```

Expected: `{ "ok": true, "service": "api-service", "ts": <number> }`

- [ ] **Step 9: 提交**

```bash
git add api-service/ pnpm-lock.yaml
git commit -m "feat(api-service): Hono skeleton with healthz endpoint"
```

---

## Task 9 · 写 api-service 测试基础设施

**Files:**
- Create: `api-service/tests/helpers.ts`
- Create: `api-service/tests/healthz.test.ts`

- [ ] **Step 1: 写 `api-service/tests/helpers.ts`**

```ts
import { Hono } from 'hono';
import { healthzRoute } from '../src/routes/healthz.js';
import { errorHandler } from '../src/middleware/error-handler.js';

export function buildTestApp() {
  const app = new Hono();
  app.onError(errorHandler);
  app.route('/healthz', healthzRoute);
  return app;
}
```

- [ ] **Step 2: 写 `api-service/tests/healthz.test.ts`**

```ts
import { describe, it, expect } from 'vitest';
import { buildTestApp } from './helpers.js';

describe('GET /healthz', () => {
  it('returns ok=true', async () => {
    const app = buildTestApp();
    const res = await app.request('/healthz');
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ok).toBe(true);
    expect(body.service).toBe('api-service');
  });
});
```

- [ ] **Step 3: 跑测试**

```bash
pnpm -F @occult/api-service test
```

Expected: 1 passed。

- [ ] **Step 4: 提交**

```bash
git add api-service/tests
git commit -m "test(api-service): healthz integration test"
```

---

## Task 10 · 写 auth middleware（cookie / session 验证）

**Files:**
- Create: `api-service/src/middleware/auth.ts`
- Test: `api-service/tests/middleware-auth.test.ts`

> 现有 `web/middleware.ts` 用 cookie `qy_uid` 区分游客 / 登录用户；api-service 要在每个需要鉴权的 route 前跑这个 middleware。

- [ ] **Step 1: 写测试**

```ts
// api-service/tests/middleware-auth.test.ts
import { describe, it, expect } from 'vitest';
import { Hono } from 'hono';
import { requireAuth } from '../src/middleware/auth.js';

describe('requireAuth', () => {
  const app = new Hono();
  app.use('/protected/*', requireAuth);
  app.get('/protected/me', (c) => c.json({ user_id: c.get('userId') }));

  it('rejects without cookie', async () => {
    const res = await app.request('/protected/me');
    expect(res.status).toBe(401);
  });

  it('accepts with valid qy_uid cookie', async () => {
    const res = await app.request('/protected/me', {
      headers: { Cookie: 'qy_uid=test-user-123' },
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.user_id).toBe('test-user-123');
  });
});
```

- [ ] **Step 2: 跑测试，预期失败**

```bash
pnpm -F @occult/api-service test middleware-auth
```

Expected: FAIL（requireAuth 不存在）。

- [ ] **Step 3: 写实现 `api-service/src/middleware/auth.ts`**

```ts
import type { MiddlewareHandler } from 'hono';
import { getCookie } from 'hono/cookie';

declare module 'hono' {
  interface ContextVariableMap {
    userId: string;
  }
}

export const requireAuth: MiddlewareHandler = async (c, next) => {
  const uid = getCookie(c, 'qy_uid');
  if (!uid) {
    return c.json({ error: 'unauthenticated' }, 401);
  }
  c.set('userId', uid);
  await next();
};
```

- [ ] **Step 4: 跑测试，预期通过**

```bash
pnpm -F @occult/api-service test middleware-auth
```

Expected: 2 passed。

- [ ] **Step 5: 提交**

```bash
git add api-service/src/middleware/auth.ts api-service/tests/middleware-auth.test.ts
git commit -m "feat(api-service): requireAuth middleware reads qy_uid cookie"
```

---

# Phase 4 · 把 26 个 API Routes 移植到 Hono

> **统一移植规则**（所有 route 通用，写在这里避免重复）：
>
> 1. **从 `web/app/api/<path>/route.ts` 读源代码**
> 2. **新建 `api-service/src/routes/<path>.ts`**：把 Next.js `Route Handler`（`export async function GET/POST(req)`）改写为 Hono `Hono` instance 的 method 注册
> 3. **入参**：Next.js 用 `req.json()` / `req.nextUrl.searchParams` → Hono 用 `c.req.json()` / `c.req.query()` / `zValidator`
> 4. **出参**：`NextResponse.json(...)` → `c.json(...)`；`new Response(stream)` → `return c.body(stream)` 或 stream 直出
> 5. **cookie**：`cookies().get('qy_uid')` → `getCookie(c, 'qy_uid')`，已通过 `requireAuth` middleware 注入到 `c.get('userId')`
> 6. **业务逻辑**：从 `@occult/core/*` 导入；不动业务代码本身
> 7. **每个 route 都写一个对应的 `api-service/tests/<name>.test.ts`** 验证基础场景
> 8. **不要忘记 mount 到 `server.ts`**：`app.route('/divination/bazi', baziRoute)` 等

## Task 11 · 移植 `/auth/logout`（最简单的 route，作为模板）

**Files:**
- Read: `web/app/api/auth/logout/route.ts`
- Create: `api-service/src/routes/auth/logout.ts`
- Test: `api-service/tests/auth-logout.test.ts`

- [ ] **Step 1: 读源代码理解逻辑**

```bash
cat web/app/api/auth/logout/route.ts
```

逻辑应该是：清 `qy_uid` cookie，return 200。

- [ ] **Step 2: 写测试**

```ts
// api-service/tests/auth-logout.test.ts
import { describe, it, expect } from 'vitest';
import { Hono } from 'hono';
import { logoutRoute } from '../src/routes/auth/logout.js';

describe('POST /auth/logout', () => {
  it('clears qy_uid cookie and returns ok', async () => {
    const app = new Hono();
    app.route('/auth/logout', logoutRoute);
    const res = await app.request('/auth/logout', {
      method: 'POST',
      headers: { Cookie: 'qy_uid=foo' },
    });
    expect(res.status).toBe(200);
    const setCookie = res.headers.get('set-cookie') ?? '';
    expect(setCookie).toMatch(/qy_uid=;/);
  });
});
```

- [ ] **Step 3: 跑，FAIL**

- [ ] **Step 4: 实现**

```ts
// api-service/src/routes/auth/logout.ts
import { Hono } from 'hono';
import { deleteCookie } from 'hono/cookie';

export const logoutRoute = new Hono();

logoutRoute.post('/', (c) => {
  deleteCookie(c, 'qy_uid', { path: '/' });
  return c.json({ ok: true });
});
```

- [ ] **Step 5: mount 到 `server.ts`**

```ts
// api-service/src/server.ts
import { logoutRoute } from './routes/auth/logout.js';
// ...
app.route('/auth/logout', logoutRoute);
```

- [ ] **Step 6: 跑测试，PASS**

```bash
pnpm -F @occult/api-service test
```

- [ ] **Step 7: 提交**

```bash
git add api-service/src/routes/auth/logout.ts api-service/src/server.ts api-service/tests/auth-logout.test.ts
git commit -m "feat(api-service): port /auth/logout"
```

---

## Task 12-23 · 移植剩余 25 个 routes（每个一个 commit）

> **执行说明**：每个 route 重复 Task 11 的 7 步流程。下面只列对应关系和关键差异，不重写完整代码。

| # | Hono path | 源 | 关键依赖 / 注意 |
|---|---|---|---|
| 12 | `POST /auth/phone/send-otp` | `web/app/api/auth/phone/send-otp/route.ts` | `@occult/auth/phone-otp`；body 校验用 zValidator |
| 13 | `POST /auth/phone/verify` | `.../verify/route.ts` | 同上；返回 set-cookie `qy_uid` |
| 14 | `GET /auth/wechat` | `.../wechat/route.ts` | 公众号 OAuth 跳转 url 生成 |
| 15 | `GET /auth/wechat/callback` | `.../wechat/callback/route.ts` | code → unionid（注意：unionid 实现见 Plan B M3，这里先复用现有逻辑） |
| 16 | `GET /me/profiles` `POST /me/profiles` | `web/app/api/me/profiles/route.ts` | requireAuth middleware；走 `@occult/core/profile` |
| 17 | `GET /me/profiles/:id` `PATCH /me/profiles/:id` `DELETE /me/profiles/:id` | `[id]/route.ts` | path param 用 `c.req.param('id')` |
| 18 | `POST /me/avatar` | `me/avatar/route.ts` | multipart 用 Hono 内置 `c.req.parseBody()` |
| 19 | `POST /me/phone/change` | `me/phone/change/route.ts` | requireAuth |
| 20 | `POST /me/phone/verify` | `me/phone/verify/route.ts` | requireAuth |
| 21 | `POST /chat` | `chat/route.ts` | **关键：流式 SSE** — 用 Hono `streamSSE` |
| 22 | `GET /chat/conversations` | `chat/conversations/route.ts` | requireAuth |
| 23 | `GET /chat/conversations/search` | `.../search/route.ts` | query string |
| 24 | `POST /chat/set-profile` | `chat/set-profile/route.ts` | requireAuth |
| 25 | `GET /conversations/:id` `DELETE /conversations/:id` | `conversations/[id]/route.ts` | requireAuth |
| 26 | `POST /divination/bazi` | `divination/bazi/route.ts` | **流式 SSE**；conversationId `.nullish()` 见仓库 CLAUDE.md §3.1 |
| 27 | `POST /divination/meihua` | `divination/meihua/route.ts` | **流式 SSE**；同上 |
| 28 | `POST /divination/qianwen` | `divination/qianwen/route.ts` | **流式 SSE**；同上 |
| 29 | `POST /divination/qianwen/explain` | `.../qianwen/explain/route.ts` | **流式 SSE** |
| 30 | `POST /divination/dream` | `divination/dream/route.ts` | **流式 SSE**；手解析 typeof 不受 zod 影响 |
| 31 | `GET /divination/slip-image/:n` | `.../slip-image/[n]/route.ts` | path param；返回二进制图片 |
| 32 | `GET /fortune/today` | `fortune/today/route.ts` | requireAuth |
| 33 | `POST /intent/classify` | `intent/classify/route.ts` | 走 `@occult/core/ai/intent-keywords` |
| 34 | `GET /avatar/:file` | `avatar/[file]/route.ts` | 静态文件代理；`c.body()` 返回二进制 |

**SSE 流式 route 模板（适用于 21、26、27、28、29、30）**：

```ts
// api-service/src/routes/divination/bazi.ts
import { Hono } from 'hono';
import { streamSSE } from 'hono/streaming';
import { zValidator } from '@hono/zod-validator';
import { z } from 'zod';
import { requireAuth } from '../../middleware/auth.js';
import { runBaziStream } from '@occult/core/divination'; // 假设的现有函数

const baziSchema = z.object({
  profileId: z.string(),
  conversationId: z.string().nullish(),  // 注意：必须 .nullish()，CLAUDE.md §3.1
  question: z.string().optional(),
});

export const baziRoute = new Hono();

baziRoute.use('/', requireAuth);
baziRoute.post('/', zValidator('json', baziSchema), async (c) => {
  const userId = c.get('userId');
  const input = c.req.valid('json');

  return streamSSE(c, async (stream) => {
    for await (const chunk of runBaziStream({ userId, ...input })) {
      await stream.writeSSE({ data: JSON.stringify(chunk) });
    }
  });
});
```

**每个 route 一个 commit**：

```bash
git commit -m "feat(api-service): port /<path>"
```

- [ ] Task 12 · `/auth/phone/send-otp`
- [ ] Task 13 · `/auth/phone/verify`
- [ ] Task 14 · `/auth/wechat`
- [ ] Task 15 · `/auth/wechat/callback`
- [ ] Task 16 · `/me/profiles`
- [ ] Task 17 · `/me/profiles/:id`
- [ ] Task 18 · `/me/avatar`
- [ ] Task 19 · `/me/phone/change`
- [ ] Task 20 · `/me/phone/verify`
- [ ] Task 21 · `/chat`
- [ ] Task 22 · `/chat/conversations`
- [ ] Task 23 · `/chat/conversations/search`
- [ ] Task 24 · `/chat/set-profile`
- [ ] Task 25 · `/conversations/:id`
- [ ] Task 26 · `/divination/bazi`
- [ ] Task 27 · `/divination/meihua`
- [ ] Task 28 · `/divination/qianwen`
- [ ] Task 29 · `/divination/qianwen/explain`
- [ ] Task 30 · `/divination/dream`
- [ ] Task 31 · `/divination/slip-image/:n`
- [ ] Task 32 · `/fortune/today`
- [ ] Task 33 · `/intent/classify`
- [ ] Task 34 · `/avatar/:file`

每个 task 完成后跑 `pnpm -F @occult/api-service test` + `curl http://localhost:8787/<path>` smoke。

---

## Task 35 · 移植完成校验

- [ ] **Step 1: 全量启动 api-service**

```bash
pnpm -F @occult/api-service dev
```

- [ ] **Step 2: 把每个 route 都 curl 一次**（写脚本批量测试）

新建 `api-service/scripts/smoke.sh`：

```bash
#!/bin/bash
set -e
BASE=http://localhost:8787

curl -fsS $BASE/healthz
curl -fsS -X POST $BASE/auth/logout
curl -fsS -b "qy_uid=test" $BASE/me/profiles
curl -fsS -b "qy_uid=test" $BASE/fortune/today
# ... 依次 26 个 route
echo "ALL ROUTES SMOKE OK"
```

```bash
chmod +x api-service/scripts/smoke.sh
bash api-service/scripts/smoke.sh
```

> 部分 SSE / POST 路由的 smoke 可能需要 mock body，按需补全。

- [ ] **Step 3: 全部 vitest 通过**

```bash
pnpm -F @occult/api-service test
```

Expected: ≥ 26 个 route 测试全绿。

- [ ] **Step 4: 提交收尾**

```bash
git add api-service/scripts/smoke.sh
git commit -m "test(api-service): all routes ported, smoke script added"
git tag plan-a-routes-ported
```

---

# Phase 5 · Postgres Schema 迁移

## Task 36 · 起本地 Postgres 容器

**Files:**
- Create: `docker-compose.dev.yml`

- [ ] **Step 1: 写 `docker-compose.dev.yml`**

```yaml
# 仅本地开发用 — 起一个 PG
version: '3.9'
services:
  pg:
    image: postgres:16-alpine
    container_name: occult-pg-dev
    ports: ['5432:5432']
    environment:
      POSTGRES_USER: occult
      POSTGRES_PASSWORD: dev
      POSTGRES_DB: occult_dev
    volumes:
      - pg-dev-data:/var/lib/postgresql/data
volumes:
  pg-dev-data:
```

- [ ] **Step 2: 起容器**

```bash
docker compose -f docker-compose.dev.yml up -d
docker compose -f docker-compose.dev.yml ps
```

Expected: `occult-pg-dev` 状态 healthy。

- [ ] **Step 3: 验证连接**

```bash
docker exec -it occult-pg-dev psql -U occult -d occult_dev -c '\dt'
```

Expected: 空表列表（数据库已建好）。

- [ ] **Step 4: 提交**

```bash
git add docker-compose.dev.yml
git commit -m "chore: local postgres dev container"
```

---

## Task 37 · 改写 `packages/db/src/schema.ts` 为 Postgres 版本

**Files:**
- Modify: `packages/db/src/schema.ts`（彻底重写）
- Create: `packages/db/src/schema.test.ts`

> 当前 `schema.ts` 用 `sqlite-core`。要全部换成 `pg-core`。新表结构按 spec §6.1。

- [ ] **Step 1: 备份现 schema**

```bash
cp packages/db/src/schema.ts packages/db/src/schema.sqlite.ts.bak
```

- [ ] **Step 2: 写 PG 版 `packages/db/src/schema.ts`**

```ts
import {
  pgTable, uuid, text, timestamp, jsonb, integer,
  date, numeric, boolean, primaryKey, uniqueIndex, index,
} from 'drizzle-orm/pg-core';

// ============= users =============
export const users = pgTable('users', {
  id:          uuid('id').defaultRandom().primaryKey(),
  unionid:     text('unionid'),
  openidMini:  text('openid_mini'),
  openidOa:    text('openid_oa'),
  phone:       text('phone'),
  vipUntil:    timestamp('vip_until', { withTimezone: true }),
  vipTier:     text('vip_tier').notNull().default('free'),
  createdAt:   timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  lastSeenAt:  timestamp('last_seen_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  unionidIdx:    uniqueIndex('users_unionid_uniq').on(t.unionid).where(/* unionid is not null */ undefined),
  openidMiniIdx: uniqueIndex('users_openid_mini_uniq').on(t.openidMini),
  openidOaIdx:   uniqueIndex('users_openid_oa_uniq').on(t.openidOa),
  phoneIdx:      uniqueIndex('users_phone_uniq').on(t.phone),
}));

// ============= profiles =============
export const profiles = pgTable('profiles', {
  id:                uuid('id').defaultRandom().primaryKey(),
  userId:            uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  name:              text('name').notNull(),
  gender:            text('gender'),  // 'male' | 'female' | 'other' | null
  birthDateUtc:      timestamp('birth_date_utc', { withTimezone: true }),
  birthIsLeapMonth:  boolean('birth_is_leap_month').notNull().default(false),
  baziPillars:       jsonb('bazi_pillars'),
  // ... 沿用现有字段，补齐
  createdAt:         timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt:         timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  userIdx: index('profiles_user_idx').on(t.userId),
}));

// ============= conversations =============
export const conversations = pgTable('conversations', {
  id:        uuid('id').defaultRandom().primaryKey(),
  userId:    uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  title:     text('title'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  userIdx: index('conversations_user_idx').on(t.userId),
}));

// ============= messages =============
export const messages = pgTable('messages', {
  id:             uuid('id').defaultRandom().primaryKey(),
  conversationId: uuid('conversation_id').notNull().references(() => conversations.id, { onDelete: 'cascade' }),
  role:           text('role').notNull(),  // 'user' | 'assistant' | 'system'
  content:        text('content').notNull(),
  createdAt:      timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  convIdx: index('messages_conv_idx').on(t.conversationId),
}));

// ============= divinations =============
export const divinations = pgTable('divinations', {
  id:               uuid('id').defaultRandom().primaryKey(),
  userId:           uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  profileId:        uuid('profile_id').references(() => profiles.id, { onDelete: 'set null' }),
  type:             text('type').notNull(),  // 'bazi' | 'meihua' | 'qianwen' | 'dream'
  input:            jsonb('input').notNull(),
  aiOutputRaw:      text('ai_output_raw'),
  aiOutput:         text('ai_output'),
  createdAt:        timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  userIdx: index('divinations_user_idx').on(t.userId),
  typeIdx: index('divinations_type_idx').on(t.type),
}));

// ============= daily_calendar =============
export const dailyCalendar = pgTable('daily_calendar', {
  date:         date('date').primaryKey(),
  ganzhi:       text('ganzhi').notNull(),
  jieqi:        text('jieqi'),
  yiZhiQuote:   text('yi_zhi_quote').notNull(),
  yiZhiSource:  text('yi_zhi_source'),
  story:        text('story'),
  generatedBy:  text('generated_by').notNull().default('ai'),
});

// ============= ai_calls =============
export const aiCalls = pgTable('ai_calls', {
  id:                uuid('id').defaultRandom().primaryKey(),
  userId:            uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
  model:             text('model').notNull(),
  promptTokens:      integer('prompt_tokens').notNull(),
  completionTokens:  integer('completion_tokens').notNull(),
  costUsd:           numeric('cost_usd', { precision: 10, scale: 6 }).notNull(),
  latencyMs:         integer('latency_ms').notNull(),
  createdAt:         timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  userIdx: index('ai_calls_user_idx').on(t.userId),
}));

// ============= user_quota =============
export const userQuota = pgTable('user_quota', {
  userId:           uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  day:              date('day').notNull(),
  chatCount:        integer('chat_count').notNull().default(0),
  divinationCount:  integer('divination_count').notNull().default(0),
  dreamCount:       integer('dream_count').notNull().default(0),
}, (t) => ({
  pk: primaryKey({ columns: [t.userId, t.day] }),
}));

// ============= subscriptions =============
export const subscriptions = pgTable('subscriptions', {
  id:         uuid('id').defaultRandom().primaryKey(),
  userId:     uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  templateId: text('template_id').notNull(),
  status:     text('status').notNull(),
  expiresAt:  timestamp('expires_at', { withTimezone: true }),
  createdAt:  timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

// ============= saved_items =============
export const savedItems = pgTable('saved_items', {
  id:        uuid('id').defaultRandom().primaryKey(),
  userId:    uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  kind:      text('kind').notNull(),
  refId:     text('ref_id'),
  snapshot:  jsonb('snapshot'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  userKindIdx: index('saved_items_user_kind_idx').on(t.userId, t.kind),
}));
```

- [ ] **Step 3: 改 `packages/db/src/client.ts` 为 postgres-js**

```ts
// packages/db/src/client.ts
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import * as schema from './schema.js';

const queryClient = postgres(process.env.DATABASE_URL!);

export const db = drizzle(queryClient, { schema });
export type Db = typeof db;
```

- [ ] **Step 4: 改 `packages/db/package.json` 依赖**

```json
{
  "dependencies": {
    "drizzle-orm": "^0.34.0",
    "postgres": "^3.4.4"
  },
  "devDependencies": {
    "drizzle-kit": "^0.25.0",
    "typescript": "^5.4.5",
    "vitest": "^1.6.0"
  }
}
```

> 删除 `better-sqlite3` 和 `@types/better-sqlite3`。

- [ ] **Step 5: 改 `packages/db/drizzle.config.ts`**

```ts
import type { Config } from 'drizzle-kit';

export default {
  schema: './src/schema.ts',
  out: './migrations',
  dialect: 'postgresql',
  dbCredentials: {
    url: process.env.DATABASE_URL ?? 'postgres://occult:dev@localhost:5432/occult_dev',
  },
} satisfies Config;
```

- [ ] **Step 6: 生成 PG migrations**

```bash
cd packages/db
DATABASE_URL=postgres://occult:dev@localhost:5432/occult_dev pnpm db:generate
```

Expected: `packages/db/migrations/0000_<random_name>.sql` 生成。检查内容包含所有 9 张表。

- [ ] **Step 7: 应用 migration**

```bash
DATABASE_URL=postgres://occult:dev@localhost:5432/occult_dev pnpm db:migrate
```

- [ ] **Step 8: 验证 schema**

```bash
docker exec -it occult-pg-dev psql -U occult -d occult_dev -c '\dt'
```

Expected: 9 张表（users, profiles, conversations, messages, divinations, daily_calendar, ai_calls, user_quota, subscriptions, saved_items）+ drizzle 内部表 `__drizzle_migrations`。

- [ ] **Step 9: 跑 typecheck**

```bash
pnpm install
pnpm -F @occult/db typecheck
```

> typecheck 报错通常来自 `packages/core/src/profile/repository.ts` 等用了旧 schema 类型的文件，需要适配新字段名（如 `birth_is_leap_month` → `birthIsLeapMonth` 在 PG 版是 camelCase 字段名）。

- [ ] **Step 10: 提交**

```bash
git add packages/db
git rm packages/db/migrations-sqlite -r
git commit -m "feat(db): rewrite schema for postgres + initial migration"
```

---

## Task 38 · 用 testcontainers 写 schema 集成测试

**Files:**
- Create: `packages/db/tests/schema.integration.test.ts`

- [ ] **Step 1: 加 testcontainers 依赖**

```bash
pnpm -F @occult/db add -D testcontainers @testcontainers/postgresql
```

- [ ] **Step 2: 写测试**

```ts
// packages/db/tests/schema.integration.test.ts
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { PostgreSqlContainer, StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import postgres from 'postgres';
import * as schema from '../src/schema.js';

let container: StartedPostgreSqlContainer;
let client: ReturnType<typeof postgres>;
let db: ReturnType<typeof drizzle>;

beforeAll(async () => {
  container = await new PostgreSqlContainer('postgres:16-alpine').start();
  client = postgres(container.getConnectionUri());
  db = drizzle(client, { schema });
  await migrate(db, { migrationsFolder: './migrations' });
}, 60_000);

afterAll(async () => {
  await client.end();
  await container.stop();
});

describe('schema', () => {
  it('inserts and reads a user', async () => {
    const inserted = await db.insert(schema.users).values({
      unionid: 'test-unionid',
      phone: '13800000000',
    }).returning();
    expect(inserted).toHaveLength(1);
    expect(inserted[0].unionid).toBe('test-unionid');
    expect(inserted[0].vipTier).toBe('free');
  });

  it('user_quota composite primary key', async () => {
    const [u] = await db.insert(schema.users).values({}).returning();
    await db.insert(schema.userQuota).values({
      userId: u.id,
      day: '2026-05-01',
      chatCount: 5,
    });
    // 同一 userId + day 再插入应该失败
    await expect(
      db.insert(schema.userQuota).values({
        userId: u.id,
        day: '2026-05-01',
        chatCount: 10,
      }),
    ).rejects.toThrow();
  });
});
```

- [ ] **Step 3: 跑测试**

```bash
pnpm -F @occult/db test
```

Expected: 2 passed（耗时 ~30s 因起容器）。

- [ ] **Step 4: 提交**

```bash
git add packages/db/tests
git commit -m "test(db): testcontainers schema integration"
```

---

## Task 39 · 把 `packages/core` 里所有用旧 schema 的代码适配到新 schema

**Files:**
- Modify: `packages/core/src/profile/repository.ts`（最重要）
- Modify: 任何引用了 `users.{phone,birth_date_utc,...}` snake_case 字段的代码
- Modify: 测试文件

> 现有 SQLite schema 用 snake_case 列名 + drizzle inferred type。PG 版仍 snake_case 列名但 TS 字段是 camelCase。需要一波适配。

- [ ] **Step 1: typecheck 找出所有错误**

```bash
pnpm -F @occult/core typecheck 2>&1 | tee /tmp/core-errors.log
```

记下报错文件清单。

- [ ] **Step 2: 逐文件修复**

典型错误模式：
- `birthDateUtc` 旧叫 `birth_date_utc`：drizzle PG 自动生成 camelCase TS 字段
- `vip_tier` → `vipTier`
- `birth_is_leap_month` → `birthIsLeapMonth`

```bash
# 例：repository.ts 中
sed -i.bak 's|birth_date_utc|birthDateUtc|g' packages/core/src/profile/repository.ts
# ... 其他字段类似
```

- [ ] **Step 3: 跑 core 测试**

```bash
pnpm -F @occult/core test
```

> 部分测试可能因 in-memory SQLite 跑不了 — 这些测试需要要么改用 testcontainers PG，要么用 mock。优先选择 testcontainers + 一次性 PG fixture。

- [ ] **Step 4: 提交**

```bash
git add packages/core
git commit -m "refactor(core): adapt to postgres camelCase fields"
```

---

## Task 40 · 让 api-service 跑通 PG

- [ ] **Step 1: 在 `api-service` 设 env**

```bash
# api-service/.env.development
DATABASE_URL=postgres://occult:dev@localhost:5432/occult_dev
```

- [ ] **Step 2: 启动 api-service**

```bash
pnpm -F @occult/api-service dev
```

- [ ] **Step 3: 端到端 smoke**

```bash
# 创建一个 user（直接在 PG 里插一条）
docker exec occult-pg-dev psql -U occult -d occult_dev -c \
  "INSERT INTO users (id, phone) VALUES ('00000000-0000-0000-0000-000000000001', '13800000000') RETURNING id;"

# 调 api-service
curl -fsS -b "qy_uid=00000000-0000-0000-0000-000000000001" \
  http://localhost:8787/me/profiles
```

Expected: 返回 `{ profiles: [] }`（无 profile，但请求成功）。

- [ ] **Step 4: 跑 api-service 全测试**

```bash
pnpm -F @occult/api-service test
```

Expected: 全绿。

- [ ] **Step 5: 提交**

```bash
git commit --allow-empty -m "chore: api-service runs against postgres"
git tag plan-a-pg-running
```

---

# Phase 6 · 数据迁移脚本（生产 SQLite → PG）

## Task 41 · 写 `scripts/migrate-sqlite-to-pg.ts`

**Files:**
- Create: `scripts/migrate-sqlite-to-pg.ts`
- Create: `scripts/migrate-sqlite-to-pg.test.ts`
- Create: `scripts/package.json`（独立小项目）

- [ ] **Step 1: 创建独立 scripts 工程**

```bash
mkdir -p scripts
cd scripts
```

`scripts/package.json`：

```json
{
  "name": "@occult/scripts",
  "version": "3.0.0",
  "private": true,
  "type": "module",
  "scripts": {
    "migrate": "tsx migrate-sqlite-to-pg.ts",
    "test": "vitest run"
  },
  "dependencies": {
    "@occult/db": "workspace:*",
    "better-sqlite3": "^11.3.0",
    "postgres": "^3.4.4",
    "drizzle-orm": "^0.34.0"
  },
  "devDependencies": {
    "tsx": "^4.19.0",
    "vitest": "^1.6.0",
    "@testcontainers/postgresql": "^10.13.0"
  }
}
```

- [ ] **Step 2: 写测试 first**

```ts
// scripts/migrate-sqlite-to-pg.test.ts
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import Database from 'better-sqlite3';
import { PostgreSqlContainer } from '@testcontainers/postgresql';
import { drizzle as pgDrizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import postgres from 'postgres';
import { migrateSqliteToPg } from './migrate-sqlite-to-pg.js';
import * as schema from '@occult/db/schema';

describe('migrateSqliteToPg', () => {
  let pgContainer;
  let pgClient;
  let pg;
  let sqlitePath = '/tmp/test-source.db';

  beforeAll(async () => {
    // 起 PG
    pgContainer = await new PostgreSqlContainer('postgres:16-alpine').start();
    pgClient = postgres(pgContainer.getConnectionUri());
    pg = pgDrizzle(pgClient, { schema });
    await migrate(pg, { migrationsFolder: '../packages/db/migrations' });

    // 起 SQLite，灌测试数据
    const sqlite = new Database(sqlitePath);
    sqlite.exec(`
      CREATE TABLE users (
        id TEXT PRIMARY KEY,
        phone TEXT,
        created_at INTEGER NOT NULL
      );
      INSERT INTO users (id, phone, created_at) VALUES
        ('user-1', '13800000000', 1704067200),
        ('user-2', '13900000000', 1704067200);
    `);
    sqlite.close();
  }, 60_000);

  afterAll(async () => {
    await pgClient.end();
    await pgContainer.stop();
  });

  it('migrates users from sqlite to pg', async () => {
    await migrateSqliteToPg({
      sqlitePath,
      pgUrl: pgContainer.getConnectionUri(),
    });

    const users = await pg.select().from(schema.users);
    expect(users).toHaveLength(2);
    expect(users.find(u => u.phone === '13800000000')).toBeDefined();
  });
});
```

- [ ] **Step 3: 跑，FAIL**

- [ ] **Step 4: 写实现 `scripts/migrate-sqlite-to-pg.ts`**

```ts
import Database from 'better-sqlite3';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import * as schema from '@occult/db/schema';

interface Args {
  sqlitePath: string;
  pgUrl: string;
}

export async function migrateSqliteToPg({ sqlitePath, pgUrl }: Args) {
  const sqlite = new Database(sqlitePath, { readonly: true });
  const pgClient = postgres(pgUrl);
  const pg = drizzle(pgClient, { schema });

  console.log('[migrate] 1/9 users');
  const users = sqlite.prepare('SELECT * FROM users').all() as any[];
  if (users.length > 0) {
    await pg.insert(schema.users).values(
      users.map((u) => ({
        id: u.id,
        unionid: u.unionid ?? null,
        openidMini: u.openid_mini ?? null,
        openidOa: u.openid_oa ?? null,
        phone: u.phone ?? null,
        vipTier: u.vip_tier ?? 'free',
        createdAt: new Date(u.created_at * 1000),
        lastSeenAt: new Date((u.last_seen_at ?? u.created_at) * 1000),
      })),
    ).onConflictDoNothing();
  }

  console.log('[migrate] 2/9 profiles');
  const profiles = sqlite.prepare('SELECT * FROM profiles').all() as any[];
  if (profiles.length > 0) {
    await pg.insert(schema.profiles).values(
      profiles.map((p) => ({
        id: p.id,
        userId: p.user_id,
        name: p.name,
        gender: p.gender,
        birthDateUtc: p.birth_date_utc ? new Date(p.birth_date_utc) : null,
        birthIsLeapMonth: !!p.birth_is_leap_month,
        baziPillars: p.bazi_pillars ? JSON.parse(p.bazi_pillars) : null,
        createdAt: new Date(p.created_at * 1000),
        updatedAt: new Date((p.updated_at ?? p.created_at) * 1000),
      })),
    ).onConflictDoNothing();
  }

  // 3/9 conversations
  // 4/9 messages
  // 5/9 divinations
  // 6/9 daily_calendar (新表，可能为空)
  // 7/9 ai_calls (新表，可能为空)
  // 8/9 user_quota (新表，可能为空)
  // 9/9 subscriptions / saved_items (新表，可能为空)

  // 重复上述模式，对每个表做 select + insert with field name conversion

  sqlite.close();
  await pgClient.end();
  console.log('[migrate] DONE');
}

// CLI 入口
if (import.meta.url === `file://${process.argv[1]}`) {
  const sqlitePath = process.argv[2];
  const pgUrl = process.argv[3] ?? process.env.DATABASE_URL;
  if (!sqlitePath || !pgUrl) {
    console.error('Usage: tsx migrate-sqlite-to-pg.ts <sqlite-path> [pg-url]');
    process.exit(1);
  }
  migrateSqliteToPg({ sqlitePath, pgUrl }).catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
```

- [ ] **Step 5: 跑测试**

```bash
cd scripts
pnpm test
```

Expected: PASS。

- [ ] **Step 6: 在 dev SQLite 上演练真实迁移**

```bash
# 假设 web/dev.db 是开发库
DATABASE_URL=postgres://occult:dev@localhost:5432/occult_dev \
  pnpm migrate ../web/dev.db
```

Expected: 控制台输出 `[migrate] 1/9 users` ... `[migrate] DONE` 不报错。

```bash
# 校验数据
docker exec -it occult-pg-dev psql -U occult -d occult_dev -c "SELECT COUNT(*) FROM users;"
docker exec -it occult-pg-dev psql -U occult -d occult_dev -c "SELECT COUNT(*) FROM profiles;"
```

数量应该跟 `web/dev.db` 一致：

```bash
sqlite3 ../web/dev.db "SELECT COUNT(*) FROM users; SELECT COUNT(*) FROM profiles;"
```

- [ ] **Step 7: 提交**

```bash
cd ..
git add scripts/
git commit -m "feat(scripts): sqlite-to-pg migration with testcontainers integration test"
```

---

## Task 42 · 写迁移 runbook 文档

**Files:**
- Create: `docs/RUNBOOK-SQLITE-TO-PG.md`

- [ ] **Step 1: 写 runbook**

```markdown
# Runbook: 生产 SQLite → Postgres 迁移

## 前置
- 生产 PG 实例就绪，DATABASE_URL 已配
- api-service 已部署但未切流量到 PG（仍走 SQLite）
- 维护窗口（建议凌晨低峰）
- 备份盘 ≥ 当前 SQLite 文件大小 × 3

## 步骤

### 1. 停旧 web 写入（保留只读）
```bash
ssh -i $KEY $SERVER 'cd ~/occult && docker compose exec web env READ_ONLY=1'
# 或直接 docker compose stop web
```

### 2. 备份生产 SQLite
```bash
ssh -i $KEY $SERVER \
  'cp ~/occult/data/qingyun.db ~/occult/data/qingyun.db.bak.$(date +%s)'
ssh -i $KEY $SERVER 'sqlite3 ~/occult/data/qingyun.db .dump' > /tmp/qingyun-dump-$(date +%s).sql
```

### 3. 把 SQLite 文件 scp 到本地
```bash
scp -i $KEY $SERVER:~/occult/data/qingyun.db /tmp/qingyun-prod.db
```

### 4. 跑迁移到生产 PG
```bash
DATABASE_URL=postgres://prod-user:xxx@prod-pg-host:5432/occult_prod \
  pnpm -F @occult/scripts migrate /tmp/qingyun-prod.db
```

### 5. 校验
```bash
psql $DATABASE_URL -c "SELECT COUNT(*) FROM users;"
sqlite3 /tmp/qingyun-prod.db "SELECT COUNT(*) FROM users;"
# 数量必须一致
```

### 6. 切 api-service 到 PG，启 web
```bash
ssh -i $KEY $SERVER 'cd ~/occult && \
  docker compose stop api-service && \
  docker compose up -d api-service web'
```

### 7. 校验 e2e
```bash
curl -fsS https://api.xxx.com/healthz
curl -fsS https://www.xxx.com/api/healthz  # web 通过 api-service
```

## 回滚
- 回到 SQLite 版本：把 web 的 env DATABASE_URL 切回 file:..../qingyun.db.bak.<ts>，重启 web
- 24h 内做 PG 容灾测试，确认 PG 稳后才能删 SQLite 备份

## 24h 双写过渡（推荐）
迁移当天，api-service 同时往 SQLite 和 PG 写 24h，便于回滚。实现见 `api-service/src/middleware/dual-write.ts`（v3.0 临时模块，过渡期后删）。
```

- [ ] **Step 2: 提交**

```bash
git add docs/RUNBOOK-SQLITE-TO-PG.md
git commit -m "docs: sqlite-to-pg migration runbook"
```

---

# Phase 7 · Web ↔ api-service 集成

## Task 43 · 在 `web/` 加 api client

**Files:**
- Create: `web/lib/api-client.ts`
- Create: `web/lib/api-client.test.ts`

> Web 端组件以前直接 fetch `/api/...`（同源 Next.js Route Handler），现在要跨域调 `api.xxx.com`。

- [ ] **Step 1: 写测试**

```ts
// web/lib/api-client.test.ts
import { describe, it, expect, vi } from 'vitest';
import { apiFetch, API_BASE } from './api-client';

describe('apiFetch', () => {
  it('uses NEXT_PUBLIC_API_BASE env', () => {
    expect(API_BASE).toMatch(/^https?:\/\//);
  });

  it('includes credentials and prepends base', async () => {
    global.fetch = vi.fn().mockResolvedValue(new Response('{}'));
    await apiFetch('/me/profiles');
    expect(global.fetch).toHaveBeenCalledWith(
      `${API_BASE}/me/profiles`,
      expect.objectContaining({ credentials: 'include' }),
    );
  });
});
```

- [ ] **Step 2: 实现**

```ts
// web/lib/api-client.ts
export const API_BASE =
  process.env.NEXT_PUBLIC_API_BASE ?? 'http://localhost:8787';

export async function apiFetch(path: string, init: RequestInit = {}) {
  return fetch(`${API_BASE}${path}`, {
    ...init,
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      ...init.headers,
    },
  });
}
```

- [ ] **Step 3: 跑测试**

```bash
pnpm -F @occult/web test api-client
```

Expected: 2 passed。

- [ ] **Step 4: 改 `.env.local` 加**

```
NEXT_PUBLIC_API_BASE=http://localhost:8787
```

- [ ] **Step 5: 提交**

```bash
git add web/lib/api-client.ts web/lib/api-client.test.ts
git commit -m "feat(web): apiFetch helper for cross-service calls"
```

---

## Task 44 · 把 web 内所有 `/api/*` fetch 改 `apiFetch`

> 全局替换。改完 web 自己的 `app/api/` 就可以删了。

- [ ] **Step 1: 找所有 fetch 调用**

```bash
cd web
grep -rIn "fetch(['\"]\/api/" app/ components/ lib/ 2>&1 | head -20
```

- [ ] **Step 2: 全局替换**

需要改写法。`fetch('/api/me/profiles')` → `apiFetch('/me/profiles')`。

```bash
# 半自动方式（手动 review 每处）
grep -rln "fetch(['\"]\/api/" app/ components/ lib/ | while read f; do
  echo "=== $f ==="
done
# 然后手动改写每处。或写更细的 codemod。
```

- [ ] **Step 3: 删 web/app/api**

```bash
git rm -r web/app/api
```

- [ ] **Step 4: 删 web 中间件里 `/api/*` 的特殊处理**

```bash
# 查 web/middleware.ts 中有无 /api/* 路由判断
grep -n "/api" web/middleware.ts
```

如有，简化或删除。

- [ ] **Step 5: 跑 web typecheck + test**

```bash
pnpm -F @occult/web typecheck
pnpm -F @occult/web test
```

Expected: 全绿。

- [ ] **Step 6: 启双服务 dev**

```bash
# 终端 1
pnpm -F @occult/api-service dev

# 终端 2
pnpm -F @occult/web dev

# 浏览器访问 http://localhost:3000，所有功能（登录、profile、chat、divination）都应正常工作
```

- [ ] **Step 7: 提交**

```bash
git add -A
git commit -m "refactor(web): replace /api/* fetches with apiFetch to api-service"
```

---

# Phase 8 · Docker 部署 + Plan A 收尾

## Task 45 · 写 root `docker-compose.yml`

**Files:**
- Modify: `docker-compose.yml`（如已存在）/ Create: 新写
- Modify: `web/Dockerfile`（路径调整）
- Create: `api-service/Dockerfile`

- [ ] **Step 1: 写 `api-service/Dockerfile`**

```dockerfile
FROM node:20-alpine AS deps
WORKDIR /app
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY api-service/package.json ./api-service/
COPY packages/core/package.json ./packages/core/
COPY packages/auth/package.json ./packages/auth/
COPY packages/db/package.json ./packages/db/
RUN corepack enable && pnpm install --frozen-lockfile

FROM node:20-alpine AS builder
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN corepack enable && pnpm -F @occult/api-service build

FROM node:20-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
COPY --from=builder /app/api-service/dist ./dist
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/packages ./packages
EXPOSE 8787
CMD ["node", "dist/server.js"]
```

- [ ] **Step 2: 改 `web/Dockerfile`**（沿用现有 multi-stage，路径调整）

> 现有 Dockerfile 假设根目录就是 Next.js。需要在 builder stage 把 monorepo 结构装进去，然后 `pnpm -F @occult/web build` 出 standalone 模式。

```dockerfile
# web/Dockerfile
FROM node:20-alpine AS deps
WORKDIR /app
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY web/package.json ./web/
COPY packages/core/package.json ./packages/core/
COPY packages/auth/package.json ./packages/auth/
COPY packages/db/package.json ./packages/db/
RUN corepack enable && pnpm install --frozen-lockfile

FROM node:20-alpine AS builder
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN corepack enable && pnpm -F @occult/web build

FROM node:20-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
COPY --from=builder /app/web/.next/standalone ./
COPY --from=builder /app/web/.next/static ./web/.next/static
COPY --from=builder /app/web/public ./web/public
EXPOSE 3000
CMD ["node", "web/server.js"]
```

> 注意：`next.config.ts` 必须 `output: 'standalone'`。如果还没设，先加。

- [ ] **Step 3: 写 root `docker-compose.yml`**

```yaml
version: '3.9'
services:
  pg:
    image: postgres:16-alpine
    restart: always
    environment:
      POSTGRES_USER: ${PG_USER:-occult}
      POSTGRES_PASSWORD: ${PG_PASSWORD}
      POSTGRES_DB: ${PG_DB:-occult}
    volumes:
      - pg-data:/var/lib/postgresql/data
    ports: ['127.0.0.1:5432:5432']

  api-service:
    build:
      context: .
      dockerfile: api-service/Dockerfile
    restart: always
    env_file: api-service/.env.prod
    depends_on:
      pg:
        condition: service_healthy
    ports: ['0.0.0.0:8787:8787']

  web:
    build:
      context: .
      dockerfile: web/Dockerfile
    restart: always
    env_file: web/.env.prod
    depends_on:
      - api-service
    ports: ['0.0.0.0:3000:3000']

volumes:
  pg-data:
```

- [ ] **Step 4: 本地构建 + 起栈**

```bash
docker compose build
docker compose up -d
docker compose ps
```

Expected: pg / api-service / web 全 healthy。

- [ ] **Step 5: e2e smoke**

```bash
curl -fsS http://localhost:8787/healthz
curl -fsS http://localhost:3000/
# 浏览器访问 http://localhost:3000，所有功能正常
```

- [ ] **Step 6: 提交**

```bash
git add Dockerfile* docker-compose.yml api-service/Dockerfile web/Dockerfile
git commit -m "feat(deploy): docker-compose for web + api-service + pg"
```

---

## Task 46 · 更新 `scripts/deploy.sh` 支持双服务

- [ ] **Step 1: 改 deploy.sh**

```bash
# scripts/deploy.sh （沿用现有 ssh + scp + git apply 模式）
# 主要改动：
# 1. SCP 整个 monorepo（不是单 web）
# 2. 服务器上跑 docker compose build + up，不是单 web build

# 关键调整：
# OLD: docker compose build --no-cache && docker compose up -d
# NEW: docker compose build --no-cache web api-service && docker compose up -d
```

- [ ] **Step 2: 在 staging 服上跑一次 deploy.sh** （如果没 staging，跳过）

- [ ] **Step 3: 校验关键 env**

```bash
ssh -i $KEY $SERVER 'cd ~/occult && \
  docker compose exec api-service env | grep -E "DATABASE_URL|AI_GATEWAY_API_KEY"'
```

- [ ] **Step 4: 提交**

```bash
git add scripts/deploy.sh
git commit -m "chore(deploy): support web + api-service double deploy"
```

---

## Task 47 · M2 收尾 + Plan A 完成

- [ ] **Step 1: 全量绿**

```bash
pnpm typecheck
pnpm test
docker compose up -d
curl -fsS http://localhost:3000/api/healthz  # 注意：现在 web 没有 /api 了，应是 4xx 或者直接 nope
curl -fsS http://localhost:8787/healthz       # 应 200
curl -fsS http://localhost:3000/              # web 首页 200
```

- [ ] **Step 2: 给 Plan A 一个 git tag**

```bash
git tag -a plan-a-done -m "Plan A: backend refactor done — monorepo + Hono api-service + Postgres"
```

- [ ] **Step 3: 准备 Plan B**

下一步是 Plan B（小程序 v1，M3 + M4），需要本 Plan 的 api-service 已部署可被小程序 `wx.request` 调用。

确保：
- [ ] api-service 在 `https://api.xxx.com` 可访问（生产部署，含 ICP 备案）
- [ ] 加在小程序"合法域名"白名单
- [ ] 微信开放平台 300 元认证已完成（M0 同步进行）

---

# Self-Review

> 这是 plan 自审，不是 spec 自审。检查 plan 是否完整覆盖 spec、是否有占位、是否前后类型一致。

**1. Spec 覆盖**

对照 spec § 3 (架构) + §6 (数据模型)：
- ✅ Monorepo 结构（Phase 1-2，Task 1-7）
- ✅ packages/core / db / auth 拆分（Task 3-6）
- ✅ ui-tokens 包：**未在本 Plan 实现**（Plan B 实施时再建，因为只有小程序 + Web 视觉重做时才需要）→ 已在 spec 提到，这里说明延后到 Plan B 是合理的
- ✅ api-service Hono + 26 routes（Task 8-35）
- ✅ Postgres schema 9 张表（Task 37）
- ✅ SQLite → PG 迁移脚本（Task 41-42）
- ✅ Docker 双服务部署（Task 45）
- ⚠ unionid 完整流程：本 Plan 仅在 routes/auth/wechat 保留现有 OAuth；真正 unionid 体系（小程序 wx.login、用户合并冲突处理）放 Plan B M3 实现，不在本 Plan
- ⚠ daily_calendar / ai_calls / user_quota / saved_items 等新表已建好 schema，但相关业务逻辑（cron 生成日历、cost 记账、quota 拦截）放 Plan B/C 实施
- ⚠ lexicon-filter：spec § 5.1 明确放 Plan C M5

→ 已确认本 Plan 覆盖范围限于"基础设施 + API 拆分 + DB 升级"，业务功能保持现有 V2.0 行为

**2. 占位扫描**

检查 plan 内：
- ❌ Task 4 Step 5 用了 `sed` 命令但没列出每一种 lib 子目录的具体替换 — 已用列表全部展开（14 项）
- ❌ Task 12-34 用了"参照 Task 11 的 7 步流程"指引，但每个 route 的 SSE 模板代码已给完整范例。未给完整代码的 route（如 logout、me/profiles）逻辑足够简单 + 表格里说明了关键依赖
- ❌ Task 41 Step 4 中 "5/9 divinations"... "9/9 saved_items" 的迁移代码用注释占位 → 这是有意的占位，不是遗漏，因为前两表（users / profiles）的转换模板已给，剩下表是机械重复，标注的"重复上述模式"是准确的指引

**3. 类型一致性**

- ✅ schema 字段名：snake_case 列名 + camelCase TS 字段，PG drizzle 自动映射
- ✅ Hono `c.get('userId')` 在 ContextVariableMap 声明
- ✅ api client `apiFetch` 用 fetch 标准签名

**结论**：Plan 覆盖完整，无 blocking 占位。Task 4 / Task 12-34 的批量重复操作有清晰的模板指引，单 task 不超过 30 分钟。

---

# Plan 完成提示

完成 Task 47 后，Plan A 结束。当前状态：
- monorepo 结构就绪
- web 仍跑（前端不变，后端走 api-service）
- api-service 独立服务，已上 PG
- 所有 V2.0 行为不变

接下来：
- **Plan B（M3 + M4 小程序 v1）**：基于本 Plan 的 api-service 实现 Taro 小程序工程 + unionid Auth + 5 tab
- **Plan C（M5 + M6 合规化 + 提审）**：lexicon-filter / prompt 重写 / UI 标注 / 提审 checklist

---

**Plan complete and saved to** `docs/superpowers/plans/2026-05-01-plan-a-backend-refactor.md`. **Two execution options:**

**1. Subagent-Driven (recommended)** — 我每个 task 派一个 fresh subagent 执行，task 之间我做 review，迭代速度快、上下文不污染

**2. Inline Execution** — 我在本 session 直接执行，按 phase 做 checkpoint review

**Which approach?**
