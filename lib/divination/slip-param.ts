/**
 * 分享链路 URL 里的签号参数解析（/s/[n] 与 /s/[n]/go 共用，口径必须一致）
 *
 * 严格全串数字 + 1-100 范围；"7abc" / "7.5" / " 7" 一律不合法 —
 * Number.parseInt 的前缀截断语义会让两个路由对同一畸形输入判定不同源。
 */
export function parseSlipNumber(raw: string): number | null {
  if (!/^\d{1,3}$/.test(raw)) return null;
  const n = Number.parseInt(raw, 10);
  return n >= 1 && n <= 100 ? n : null;
}
