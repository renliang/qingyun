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
  // 星座榜线素材（spec 2026-07-11-xz-daily）：token 签名口径与日运线共用（按日期，不分线）
  "xz-cover": (d) => ({ rel: `data/mp/${d}-xz.png`, type: "image/png" }),
  "xz-video": (d) => ({ rel: `data/videos/${d}-xz.mp4`, type: "video/mp4" }),
  // 星座反应梗线素材（星座第二条视频线，2026-07-14）
  "xreact-cover": (d) => ({ rel: `data/mp/${d}-xzreact.png`, type: "image/png" }),
  "xreact-video": (d) => ({ rel: `data/videos/${d}-xzreact.mp4`, type: "video/mp4" }),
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

  const common: Record<string, string> = {
    "content-type": type,
    "cache-control": "private, max-age=3600",
    "accept-ranges": "bytes",
  };
  // dl=1：强制下载而非浏览器 inline 播放（钉钉素材「下载视频」链接用；
  // 封面预览图不带 dl，仍 inline 显示。filename 用产物 basename，含日期+线别后缀）
  if (url.searchParams.get("dl") === "1") {
    common["content-disposition"] = `attachment; filename="${rel.split("/").pop()}"`;
  }

  const range = req.headers.get("range");
  // 所有视频变体（video / xz-video）都支持单段 Range：<video> 拖进度条必需
  if (type === "video/mp4" && range) {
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
