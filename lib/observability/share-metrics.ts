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
