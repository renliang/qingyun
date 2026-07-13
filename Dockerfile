# syntax=docker/dockerfile:1.6
#
# 轻运 AI · Next.js 16 + SQLite Docker 镜像
# 多阶段构建：deps → builder → runner
#
# 构建：docker compose build
# 体积：~250 MB（standalone 输出 + alpine 基底）

# ─────────────────────────────────────────
# Stage 1: 装依赖（含 better-sqlite3 native 编译）
# ─────────────────────────────────────────
FROM node:20-alpine AS deps
WORKDIR /app

# 切阿里云 alpine 镜像（默认 dl-cdn.alpinelinux.org 在国内 ~10KB/s 拖死 gcc 安装）
RUN sed -i 's|dl-cdn.alpinelinux.org|mirrors.tencent.com|g' /etc/apk/repositories

# better-sqlite3 native 编译需要 python + build-base
RUN apk add --no-cache python3 make g++ libc6-compat

# pnpm via corepack —— COREPACK_NPM_REGISTRY 必设，corepack 默认直连
# registry.npmjs.org 下载 pnpm 本体，国内机随机被墙（2026-07-09 构建失败踩坑）
ENV COREPACK_NPM_REGISTRY=https://registry.npmmirror.com
RUN corepack enable && corepack prepare pnpm@10.33.2 --activate

# node-gyp 编译 better-sqlite3 要下 node headers；alpine(musl) 走 unofficial-builds.nodejs.org
# 国内反复卡死构建（2026-07-08 三次 20min+ hang），disturl/nodedir env 均不被采用。
# 终极方案：同版本 node-gyp 用官方离线通道 --tarball 预热 devdir 缓存（~/.cache/node-gyp），
# better-sqlite3 编译时缓存命中（installVersion 由同版本写入必匹配），从机制上不再发起下载
RUN wget -qO /tmp/node-headers.tar.gz "https://registry.npmmirror.com/-/binary/node-unofficial-builds/v$(node -v | cut -c2-)/node-$(node -v)-headers.tar.gz" \
 && npm i -g node-gyp@11.5.0 --registry=https://registry.npmmirror.com \
 && node-gyp install --tarball=/tmp/node-headers.tar.gz \
 && rm /tmp/node-headers.tar.gz

COPY package.json pnpm-lock.yaml ./
RUN pnpm config set registry https://registry.npmmirror.com \
 && pnpm install --frozen-lockfile --prod=false

# ─────────────────────────────────────────
# Stage 2: 构建 Next.js standalone
# ─────────────────────────────────────────
FROM node:20-alpine AS builder
WORKDIR /app

RUN sed -i 's|dl-cdn.alpinelinux.org|mirrors.tencent.com|g' /etc/apk/repositories
RUN apk add --no-cache python3 make g++ libc6-compat
ENV COREPACK_NPM_REGISTRY=https://registry.npmmirror.com
RUN corepack enable && corepack prepare pnpm@10.33.2 --activate

COPY --from=deps /app/node_modules ./node_modules
COPY . .

ENV NEXT_TELEMETRY_DISABLED=1
RUN pnpm build

# ─────────────────────────────────────────
# Stage 3: 运行时（最小镜像）
# ─────────────────────────────────────────
FROM node:20-alpine AS runner
WORKDIR /app

RUN sed -i 's|dl-cdn.alpinelinux.org|mirrors.tencent.com|g' /etc/apk/repositories
# better-sqlite3 运行时需要 libc6-compat（musl ↔ glibc 桥接）
# ffmpeg：视频合成（lib/video/render/ 原生管线 + lib/video/cover.ts 片头；alpine 包带 libass 烧字幕）
# font-noto-cjk：ASS 字幕字体（Noto Sans CJK SC，subtitle.ts 默认；无 CJK 字体=字幕豆腐块）
RUN apk add --no-cache libc6-compat tini ffmpeg font-noto-cjk

ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV PORT=3000
ENV HOSTNAME=0.0.0.0
ENV TZ=Asia/Shanghai

# 非 root 跑
RUN addgroup --system --gid 1001 nodejs \
 && adduser --system --uid 1001 nextjs

# Next standalone 输出已含 minimal node_modules（better-sqlite3 / bindings /
# lunar-javascript 都被 Next trace 进 .next/standalone/node_modules/.pnpm/）
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static
COPY --from=builder --chown=nextjs:nodejs /app/public ./public

# drizzle migrations 文件（启动时 lib/db/client.ts 会调用）
COPY --from=builder --chown=nextjs:nodejs /app/db/migrations-sqlite ./db/migrations-sqlite

# DB 持久化目录（compose 会 volume mount 到这里）
RUN mkdir -p /app/data && chown -R nextjs:nodejs /app/data

USER nextjs
EXPOSE 3000

# tini 处理 PID 1 信号转发，让 docker stop 能优雅退出
ENTRYPOINT ["/sbin/tini", "--"]
CMD ["node", "server.js"]
