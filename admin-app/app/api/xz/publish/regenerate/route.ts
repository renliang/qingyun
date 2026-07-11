// 鉴权由 middleware 统一处理（无 session 已被挡 401）。
import { NextResponse } from "next/server";
import { regenerateXzPublish } from "@/lib/main-api";

export const runtime = "nodejs";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export async function POST(req: Request): Promise<Response> {
  let date: string | undefined;
  try {
    const body = (await req.json()) as { date?: unknown };
    if (body.date !== undefined) {
      if (typeof body.date !== "string" || !DATE_RE.test(body.date)) {
        return NextResponse.json({ error: "invalid date" }, { status: 400 });
      }
      date = body.date;
    }
  } catch {
    // body 为空 → 主应用用「明天」
  }
  const r = await regenerateXzPublish(date);
  return NextResponse.json(r.body ?? { ok: r.status < 300 }, { status: r.status });
}
