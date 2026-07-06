import "server-only";
import { SESSION_COOKIE_KEY } from "@/lib/auth/session";

/**
 * 分享图埋点 (A0 评审决议 4)
 *
 * slip-image 是分享链路的产物。唯一能回答「有没有人真打开了分享图」的服务端读数，
 * 就是对**无 session cookie** 的 GET 按 referer 计数——登录用户看自己的签图不算传播，
 * 陌生人从微信/外链/扫码点进来才是。这里只打一条结构化 console 行（[slip-share]），
 * 让 `docker compose logs qingyun | grep slip-share` 能读出传播量；真正的 metrics
 * 后端（Sentry / ClickHouse 之类）后续接入，对齐 sentry.ts 的占位思路。
 *
 * 这是 A0→A1 门的可证伪读数：无人打开分享图，就别投 A1/B。
 */
export interface SlipImageViewEvent {
  slipNumber: number;
  category?: string;
  /** 原始 Referer 头（可能为 null：直接粘链接 / 扫码 / 隐私模式） */
  referer: string | null;
  /** 原始 Cookie 头（用于判定是否登录态） */
  cookieHeader: string | null;
}

/** 从 referer 取 host；无 referer → "direct"（扫码/直接粘链），非法 → "invalid" */
export function refererHost(referer: string | null): string {
  if (!referer) return "direct";
  try {
    return new URL(referer).host || "direct";
  } catch {
    return "invalid";
  }
}

function hasSession(cookieHeader: string | null): boolean {
  if (!cookieHeader) return false;
  return cookieHeader
    .split(";")
    .some((c) => c.trim().startsWith(`${SESSION_COOKIE_KEY}=`));
}

/**
 * 记一次 slip-image 访问。只在**无 session** 时打点——那才是分享回流。
 * @returns 是否真的记了点（登录态返回 false，便于测试与统计）
 */
export function logSlipImageView(evt: SlipImageViewEvent): boolean {
  if (hasSession(evt.cookieHeader)) return false;
  const host = refererHost(evt.referer);
  // eslint-disable-next-line no-console
  console.info(
    `[slip-share] view slip=${evt.slipNumber} category=${evt.category ?? "-"} referer=${host}`,
  );
  return true;
}

// ===== 分享落地页漏斗（spec B5）：view（上方已有）→ landing → cta → convert =====

export interface ShareLandingViewEvent {
  slipNumber: number;
  dimSlug: string;
  /** 原始 Cookie 头（用于判定是否登录态） */
  cookieHeader: string | null;
}

/** 落地页浏览。只在无 session 时记 — 逻辑同 logSlipImageView，回流才算传播 */
export function logShareLandingView(evt: ShareLandingViewEvent): boolean {
  if (hasSession(evt.cookieHeader)) return false;
  // eslint-disable-next-line no-console
  console.info(`[slip-share] landing slip=${evt.slipNumber} d=${evt.dimSlug}`);
  return true;
}

export interface ShareCtaEvent {
  slipNumber: number;
  dimSlug: string;
  /** 原始 Cookie 头（用于判定是否登录态） */
  cookieHeader: string | null;
}

/**
 * CTA 点击。登录/未登录都记（session=0/1 区分老用户回流 vs 新客）。
 * @returns 是否有 session — go 路由用同一次判定做跳转分流，避免判两遍
 */
export function logShareCta(evt: ShareCtaEvent): boolean {
  const authed = hasSession(evt.cookieHeader);
  // eslint-disable-next-line no-console
  console.info(
    `[slip-share] cta slip=${evt.slipNumber} d=${evt.dimSlug} session=${authed ? 1 : 0}`,
  );
  return authed;
}

/**
 * 建档转化 — onboarding 完成落库且请求带 src=share|mp（spec B5 漏斗末段；
 * Task 10 放宽到公众号导流 src=mp，分渠道可 grep 归因）。
 * @param src 转化来源渠道，默认 "share"（向后兼容不传 src 的既有调用点）
 */
export function logShareConvert(
  action: "create" | "update",
  src: "share" | "mp" = "share",
): void {
  // eslint-disable-next-line no-console
  console.info(`[slip-share] convert action=${action} src=${src}`);
}
