import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { generateXzVideo, isXzVideoInFlight } from "@/lib/xz/generate";

export const runtime = "nodejs";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function tokenOk(given: string | null): boolean {
  const expected = process.env.INTERNAL_API_TOKEN ?? "";
  if (!expected || !given) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** 星座榜目标日=「明天」（Asia/Shanghai）——与 cron 口径一致（日运线是今日，勿混） */
function tomorrowShanghai(): string {
  return new Date(Date.now() + 86_400_000).toLocaleDateString("sv-SE", { timeZone: "Asia/Shanghai" });
}

/**
 * admin-app 专用内部 API（骨架照抄 mp-daily/video/regenerate，spec 2026-07-11-xz-daily）。
 * token 为唯一门槛：未配/缺失/不匹配一律 404 掩护。
 * 202 异步触发——合成 10-20 分钟，同步挂请求会被中转机反代超时砍断；
 * 结果以 xz_daily.video_path 是否落库为准，前端刷新页面查看。
 */
export async function POST(req: Request): Promise<Response> {
  if (!tokenOk(req.headers.get("x-internal-token"))) {
    return new NextResponse(null, { status: 404 });
  }

  let date = tomorrowShanghai();
  try {
    const body = (await req.json()) as { date?: unknown };
    if (body.date !== undefined) {
      if (typeof body.date !== "string" || !DATE_RE.test(body.date)) {
        return NextResponse.json({ error: "invalid date" }, { status: 400 });
      }
      // 语义回环校验：格式对但日历非法（如 2026-02-31）也拒掉——
      // fire-and-forget 后 generateXzVideo 永不 throw，这里不拦就是静默 202。
      // T12:00:00+08:00 = 当日 UTC 04:00，toISOString()（UTC）slice(0,10) 仍是同一天，回环成立。
      const d = new Date(`${body.date}T12:00:00+08:00`);
      if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== body.date) {
        return NextResponse.json({ error: "invalid date" }, { status: 400 });
      }
      date = body.date;
    }
  } catch {
    // body 为空/非 JSON → 用明天
  }

  if (isXzVideoInFlight()) {
    return NextResponse.json({ error: "已有生成任务进行中" }, { status: 409 });
  }

  // fire-and-forget：generateXzVideo 自身永不 throw，.catch 兜底防御
  generateXzVideo(date, { force: true }).catch((e) =>
    console.error(`[xz-video] internal regenerate 异步任务异常 date=${date}`, e),
  );
  console.info(`[xz-video] internal regenerate accepted date=${date}`);
  return NextResponse.json({ accepted: true, date }, { status: 202 });
}
