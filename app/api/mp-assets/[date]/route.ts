import path from "node:path";
import fs from "node:fs/promises";
import { NextResponse } from "next/server";
import { verifyAssetToken } from "@/lib/mp/asset-token";

export const runtime = "nodejs";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const FILE_BY_VARIANT: Record<string, (date: string) => { rel: string; type: string }> = {
  card: (d) => ({ rel: `data/mp/${d}.png`, type: "image/png" }),
  xhs: (d) => ({ rel: `data/mp/${d}-xhs.png`, type: "image/png" }),
  video: (d) => ({ rel: `data/videos/${d}.mp4`, type: "video/mp4" }),
};

/**
 * 公开素材路由（spec daily-video-p2 §4.5c）：HMAC token 鉴权，供钉钉消息直链
 * 与 admin 页 <video> 共用。校验失败一律 404 掩护存在性；video 支持单段 Range
 * （<video> 拖进度条必需）。
 */
export async function GET(
  req: Request,
  ctx: { params: Promise<{ date: string }> },
): Promise<Response> {
  const { date } = await ctx.params;
  const url = new URL(req.url);
  const token = url.searchParams.get("token") ?? "";
  const variant = url.searchParams.get("v") ?? "";

  if (!DATE_RE.test(date) || !verifyAssetToken(date, token)) return new NextResponse(null, { status: 404 });
  const spec = FILE_BY_VARIANT[variant];
  if (!spec) return new NextResponse(null, { status: 404 });

  const { rel, type } = spec(date);
  let buf: Buffer;
  try {
    buf = await fs.readFile(path.join(process.cwd(), rel));
  } catch {
    return new NextResponse(null, { status: 404 });
  }

  const common = {
    "content-type": type,
    "cache-control": "private, max-age=3600",
    "accept-ranges": "bytes",
  };

  const range = req.headers.get("range");
  if (variant === "video" && range) {
    const m = /^bytes=(\d+)-(\d*)$/.exec(range);
    if (!m) return new NextResponse(null, { status: 416 });
    const start = Number(m[1]);
    const end = m[2] ? Math.min(Number(m[2]), buf.length - 1) : buf.length - 1;
    if (start >= buf.length || start > end) {
      return new NextResponse(null, { status: 416, headers: { "content-range": `bytes */${buf.length}` } });
    }
    return new NextResponse(new Uint8Array(buf.subarray(start, end + 1)), {
      status: 206,
      headers: { ...common, "content-range": `bytes ${start}-${end}/${buf.length}` },
    });
  }

  return new NextResponse(new Uint8Array(buf), { headers: common });
}
