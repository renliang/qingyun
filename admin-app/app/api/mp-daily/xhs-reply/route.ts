// 鉴权由 middleware 统一处理（无 session 已被挡 401）。
import { NextResponse } from "next/server";
import { xhsReply } from "@/lib/main-api";

export const runtime = "nodejs";

export async function POST(req: Request): Promise<Response> {
  let body: Record<string, unknown>;
  try {
    const parsed: unknown = await req.json();
    if (typeof parsed !== "object" || parsed === null) throw new Error("bad body");
    body = parsed as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "invalid body" }, { status: 400 });
  }
  const r = await xhsReply(body);
  return NextResponse.json(r.body ?? { ok: r.status < 300 }, { status: r.status });
}
