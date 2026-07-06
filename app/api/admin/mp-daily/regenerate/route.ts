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

  const r = await generateDailyArticle(date, { force: true });
  console.info(`[mp-daily] regenerate date=${date} degraded=${r.degraded}`);
  return NextResponse.json({ ok: true, degraded: r.degraded });
}
