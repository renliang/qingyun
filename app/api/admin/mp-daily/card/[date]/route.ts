import path from "node:path";
import fs from "node:fs/promises";
import { NextResponse } from "next/server";
import { requireUserId, UnauthenticatedError } from "@/lib/auth/session";
import { isAdminUser } from "@/lib/auth/admin";

export const runtime = "nodejs";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** admin 读卡片图（spec §4）：不走 public 静态目录，白名单校验后读 data/mp/。 */
export async function GET(
  req: Request,
  ctx: { params: Promise<{ date: string }> },
): Promise<Response> {
  let userId: string;
  try {
    userId = await requireUserId();
  } catch (e) {
    if (e instanceof UnauthenticatedError) return new NextResponse("unauthorized", { status: 401 });
    throw e;
  }
  if (!isAdminUser(userId)) return new NextResponse(null, { status: 404 });

  const { date } = await ctx.params;
  if (!DATE_RE.test(date)) return NextResponse.json({ error: "invalid date" }, { status: 400 });

  const variant = new URL(req.url).searchParams.get("v");
  const file = variant === "xhs" ? `${date}-xhs.png` : `${date}.png`;

  try {
    const buf = await fs.readFile(path.join(process.cwd(), "data/mp", file));
    return new NextResponse(new Uint8Array(buf), {
      headers: { "content-type": "image/png", "cache-control": "private, max-age=3600" },
    });
  } catch {
    return new NextResponse(null, { status: 404 });
  }
}
