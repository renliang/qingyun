import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { generateDailyArticle } from "@/lib/mp/generate";
import { getDayPillar } from "@/lib/bazi/today";

export const runtime = "nodejs";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function tokenOk(given: string | null): boolean {
  const expected = process.env.INTERNAL_API_TOKEN ?? "";
  if (!expected || !given) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * admin-app 专用内部 API（spec admin-app §2/§6）。
 * 经公网也可达，token 为唯一门槛：未配/缺失/不匹配一律 404 掩护。
 */
export async function POST(req: Request): Promise<Response> {
  if (!tokenOk(req.headers.get("x-internal-token"))) {
    return new NextResponse(null, { status: 404 });
  }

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
    console.info(`[mp-daily] internal regenerate date=${date} degraded=${r.degraded}`);
    return NextResponse.json({ ok: true, degraded: r.degraded });
  } catch (e) {
    console.error(`[mp-daily] internal regenerate date=${date} failed`, e);
    return NextResponse.json({ error: "generate failed" }, { status: 400 });
  }
}
