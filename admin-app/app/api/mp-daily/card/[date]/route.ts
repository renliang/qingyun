// 读卡片图（鉴权由 middleware 处理）。?v=xhs|xhs2|xhs3 读三图集，?v=interactive 读互动帖封面。
import path from "node:path";
import fs from "node:fs/promises";
import { NextResponse } from "next/server";

export const runtime = "nodejs";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export async function GET(
  req: Request,
  ctx: { params: Promise<{ date: string }> },
): Promise<Response> {
  const { date } = await ctx.params;
  if (!DATE_RE.test(date)) return NextResponse.json({ error: "invalid date" }, { status: 400 });

  const variant = new URL(req.url).searchParams.get("v") ?? "card";
  const FILES: Record<string, string> = {
    card: `${date}.png`,
    xhs: `${date}-xhs.png`,
    xhs2: `${date}-xhs-2.png`,
    xhs3: `${date}-xhs-3.png`,
    interactive: `${date}-interactive.png`,
  };
  const file = FILES[variant] ?? FILES.card!;
  const dir = process.env.MP_IMAGE_DIR ?? "/app/data/mp";

  try {
    const buf = await fs.readFile(path.join(dir, file));
    return new NextResponse(new Uint8Array(buf), {
      headers: { "content-type": "image/png", "cache-control": "private, max-age=3600" },
    });
  } catch {
    return new NextResponse(null, { status: 404 });
  }
}
