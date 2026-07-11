import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { publishXzVideo, isXzPublishInFlight } from "@/lib/xz/publish";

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
 * admin-app 专用内部 API（骨架照抄 mp-daily/publish/regenerate，spec 2026-07-11-xz-daily）。
 * token 为唯一门槛：未配/缺失/不匹配一律 404 掩护。
 * 202 异步触发——多平台串行上传耗时长，同步挂请求会被中转机反代超时砍断；
 * 结果以 mp_publishes（content=xz）是否落 ok 行为准，前端刷新页面查看。
 */
export async function POST(req: Request): Promise<Response> {
  if (!tokenOk(req.headers.get("x-internal-token"))) {
    return new NextResponse(null, { status: 404 });
  }

  let date = tomorrowShanghai();
  // force 默认 true（admin「重发」按钮语义 = 无视幂等强制重发）；
  // 显式传 false = 幂等触发，已 ok 渠道跳过（人工验证新渠道时用，防重复发布）
  let force = true;
  try {
    const body = (await req.json()) as { date?: unknown; force?: unknown };
    if (body.force !== undefined) {
      if (typeof body.force !== "boolean") {
        return NextResponse.json({ error: "invalid force" }, { status: 400 });
      }
      force = body.force;
    }
    if (body.date !== undefined) {
      if (typeof body.date !== "string" || !DATE_RE.test(body.date)) {
        return NextResponse.json({ error: "invalid date" }, { status: 400 });
      }
      // 语义回环校验：格式对但日历非法（如 2026-02-31）也拒掉——
      // fire-and-forget 后 publishXzVideo 永不 throw，这里不拦就是静默 202。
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

  if (isXzPublishInFlight()) {
    return NextResponse.json({ error: "已有分发任务进行中" }, { status: 409 });
  }

  // fire-and-forget：publishXzVideo 自身永不 throw，.catch 兜底防御
  publishXzVideo(date, { force }).catch((e) =>
    console.error(`[xz-publish] internal regenerate 异步任务异常 date=${date}`, e),
  );
  console.info(`[xz-publish] internal regenerate accepted date=${date} force=${force}`);
  return NextResponse.json({ accepted: true, date }, { status: 202 });
}
