import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { chat } from "@/lib/ai/client";
import { getDayPillar } from "@/lib/bazi/today";
import {
  ZODIACS,
  buildWorkshopPrompt,
  generateWorkshopReplies,
  type WorkshopInput,
  type Zodiac,
} from "@/lib/mp/reply-workshop";

export const runtime = "nodejs";

function tokenOk(given: string | null): boolean {
  const expected = process.env.INTERNAL_API_TOKEN ?? "";
  if (!expected || !given) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

const schema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("slip"),
    slipNumber: z.number().int().min(1).max(100),
    comment: z.string().max(300).optional(),
  }),
  z.object({
    kind: z.literal("zodiac"),
    zodiac: z.enum(ZODIACS as unknown as [Zodiac, ...Zodiac[]]),
    comment: z.string().max(300).optional(),
  }),
]);

/**
 * 评论回复工坊（admin-app 专用，spec xhs-growth-pivot §2③）。
 * token 为唯一门槛：未配/缺失/不匹配一律 404 掩护（同 internal/mp-daily 系列）。
 * 系统级 LLM 调用，不记 rate_limit_events（那是用户配额表，同 mp-daily generate 约定）。
 */
export async function POST(req: Request): Promise<Response> {
  if (!tokenOk(req.headers.get("x-internal-token"))) {
    return new NextResponse(null, { status: 404 });
  }

  let input: WorkshopInput;
  try {
    input = schema.parse(await req.json());
  } catch {
    return NextResponse.json({ error: "invalid input" }, { status: 400 });
  }

  const day = getDayPillar();
  const prompt = buildWorkshopPrompt(input, `${day.gan}${day.zhi}`);
  const result = await generateWorkshopReplies(input, () =>
    chat({ messages: [{ role: "user", content: prompt }], stream: false }),
  );
  return NextResponse.json(result);
}
