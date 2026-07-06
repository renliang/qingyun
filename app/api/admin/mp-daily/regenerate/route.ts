import { NextResponse } from "next/server";
import { requireUserId, UnauthenticatedError } from "@/lib/auth/session";
import { isAdminUser } from "@/lib/auth/admin";
import { generateDailyArticle } from "@/lib/mp/generate";
import { getDayPillar } from "@/lib/bazi/today";

export const runtime = "nodejs";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** admin 手动重新生成当日/指定日文章（spec mp-daily §4）。非白名单 404 掩护。 */
export async function POST(req: Request): Promise<Response> {
  let userId: string;
  try {
    userId = await requireUserId();
  } catch (e) {
    if (e instanceof UnauthenticatedError) return new NextResponse("unauthorized", { status: 401 });
    throw e;
  }
  if (!isAdminUser(userId)) return new NextResponse(null, { status: 404 });

  let date = getDayPillar().date;
  try {
    const body = (await req.json()) as { date?: unknown };
    if (body.date !== undefined) {
      if (typeof body.date !== "string" || !DATE_RE.test(body.date)) {
        return NextResponse.json({ error: "invalid date" }, { status: 400 });
      }
      date = body.date;
    }
  } catch {
    // body 为空/非 JSON → 用今日
  }

  try {
    const r = await generateDailyArticle(date, { force: true });
    console.info(`[mp-daily] regenerate date=${date} degraded=${r.degraded}`);
    return NextResponse.json({ ok: true, degraded: r.degraded });
  } catch (e) {
    // 日期通过了 DATE_RE 但非法（如 2026-02-31）会让 lunar-javascript 抛错；
    // 不让这类输入把 500 甩给 admin 页，统一按 400 处理。
    console.error(`[mp-daily] regenerate date=${date} failed`, e);
    return NextResponse.json({ error: "generate failed" }, { status: 400 });
  }
}
