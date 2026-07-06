import { NextResponse } from "next/server";
import { dimOfSlug, slugOfDim } from "@/lib/divination/dim-slug";
import { logShareCta } from "@/lib/observability/share-metrics";
import { parseSlipNumber } from "@/lib/divination/slip-param";

/**
 * GET /s/[n]/go?d=<slug> — 落地页 CTA 的 302 分流（spec B4）
 *
 * 有 session → /chat?src=share（老用户直接去求签）
 * 无 session → /onboarding?src=share（新客先建档；apiFetch 401 拦截会弹登录）
 *
 * 跳转目标是服务端固定集合，不接受用户传入 URL — 无 open-redirect 面。
 * 埋点与分流共用一次 cookie 判定（logShareCta 返回登录态）。
 */
export const runtime = "nodejs";

export async function GET(
  req: Request,
  ctx: { params: Promise<{ n: string }> },
): Promise<Response> {
  const { n: rawN } = await ctx.params;
  const n = parseSlipNumber(rawN);
  if (n === null) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }

  const url = new URL(req.url);
  // 非法 slug 降级 overall — 与落地页容错一致，保证漏斗两段的 d 字段同源可比
  const slug = slugOfDim(dimOfSlug(url.searchParams.get("d")));

  const authed = logShareCta({
    slipNumber: n,
    dimSlug: slug,
    cookieHeader: req.headers.get("cookie"),
  });

  // 相对 Location（RFC 7231 合法）：容器在中转反代后面，req.url 的 origin 是
  // 监听地址（http://0.0.0.0:3000），拼绝对 URL 会把不可达地址发给浏览器。
  // 浏览器按当前页面 URL 解析相对跳转，天然落在正确的公网 origin 上。
  const dest = authed ? "/chat?src=share" : "/onboarding?src=share";
  return new NextResponse(null, { status: 302, headers: { location: dest } });
}
