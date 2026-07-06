/**
 * 归因 src 参数白名单 → query string（spec B5 / mp-daily §10）。
 *
 * 单一来源：首页 (app/page.tsx) 与 onboarding 提交 (Step3Confirm.tsx) 都要把
 * `?src=share|mp` 从入口一路透传到落库请求，此前两处各自写了一份相同的白名单
 * 判断，容易改一处漏一处（例如放宽白名单值时）。抽成纯函数后两处单源。
 */

/** 允许透传的 src 取值：share（分享签图回流）/ mp（公众号导流，spec mp-daily §10） */
const ALLOWED_SRC = new Set(["share", "mp"]);

/**
 * 白名单命中 → 返回 `?src=xxx`；否则返回空串。
 * 接受 null/undefined 是因为调用点常见来源是
 * `URLSearchParams.get()` 或 Next.js `searchParams` 里可能缺省的字段。
 */
export function srcQueryString(src: string | null | undefined): string {
  if (src != null && ALLOWED_SRC.has(src)) {
    return `?src=${src}`;
  }
  return "";
}
