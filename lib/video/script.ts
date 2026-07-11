import "server-only";
import { isAiFallback } from "@/lib/ai/client";
import type { AiFn } from "@/lib/mp/article-content";
import type { Attributes } from "@/lib/fortune/attributes";

/**
 * 日运视频口播稿（spec daily-video-p2 §4.1）
 *
 * AI 改写固化 P1 样片人工稿风格（few-shot 样片全文在 prompt 里）；
 * 失败判定沿用 isAiFallback（CLAUDE.md 坑 #15，绝不看 tokensUsed），
 * 失败/空文本落确定性 fallback 稿——任何情况下都有可用稿，不阻塞合成。
 */

export interface VideoScriptInput {
  date: string; // yyyy-mm-dd
  ganzhi: string;
  lunarMonthDay: string; // 如 "五月廿三"
  aiText: string; // mp_articles.ai_text 书面日运
  /** 口播稿只用得到这 4 项（幸运花/事物/配饰/食物不进稿），用 Pick 收窄避免调用方硬塞无关字段 */
  attributes: Pick<Attributes, "color" | "direction" | "hour" | "number">;
}

// 2026-07-10 用户需求：结尾加点赞关注 CTA；互动只走合规玩法（不做「回签文」式一对一占卜互动，
// 见 spec xhs-growth-pivot §3 整改口径）。
// 2026-07-11 互动强化（播放高赞粉低）：开头 10s 内加「点赞接好运」钩子、
// 互动句降门槛为「评论区扣幸运数字」、关注话术带每天早八点的时间承诺。
const ENDING = "关注问山，每天早上八点，提前看好你这一天。我们明天见。";

/** P1 样片人工稿（2026-07-06 辛巳日），few-shot 用；点赞钩子/互动句/CTA 结尾与 prompt 要求保持一致 */
const SAMPLE_SCRIPT =
  "7月6号，辛巳日，农历五月廿二。今天的关键词，是稳。先点个赞，把这份稳稳的好运接住。" +
  "事业上，适合把手头的事按部就班往前推。重要的决定别急着拍板，多放一晚，答案会更清楚。" +
  "财运方面，今天宜盘点、宜记录。大额支出先放一放，捂住口袋，就是进账。" +
  "感情里，少一点猜测，多一句直接的沟通。把话说开，比什么都强。" +
  "今日幸运色，象牙白。幸运数字，六。幸运方位，东南。傍晚五点到七点，是一天里的顺风时段，" +
  "重要的事，不妨放在这个时间办。评论区扣个6，看看今天谁接住了好运。" + ENDING;

function dateSpoken(date: string): string {
  const [, m, d] = date.split("-").map(Number);
  return `${m}月${d}号`;
}

export function buildScriptPrompt(input: VideoScriptInput): string {
  const a = input.attributes;
  return [
    `把下面的书面日运解读，改写成一段 240-290 字的短视频口播稿。`,
    `今天是 ${dateSpoken(input.date)}，${input.ganzhi}日，农历${input.lunarMonthDay}。`,
    `幸运色：${a.color.name}；幸运数字：${a.number}；幸运方位：${a.direction}；吉时：${a.hour.branch}时（${a.hour.range}）。`,
    `\n【书面原文】\n${input.aiText}\n`,
    `\n【风格范例——2026-07-06 辛巳日旧稿，仅供参照结构/口吻/字数，不是今天的内容】\n${SAMPLE_SCRIPT}\n`,
    `【范例结束。范例中的日期/干支/幸运色数字方位/关键词「稳」均为示例，与今天无关；`,
    `关键词必须从上面【书面原文】的实际内容中提炼，禁止照抄范例。】\n`,
    `\n要求：口语短句、温和克制、给可执行建议；结构 = 日期干支农历开场 → 「今天的关键词，是X」`,
    `→ 点赞钩子 1 句（紧跟关键词，句式如「先点个赞，把这份X的好运接住」，X 呼应当天关键词）`,
    `→ 事业/财运/感情各 1-2 句 → 幸运色/数字/方位 → 吉时提示 → 互动句 1 句 → 固定结尾「${ENDING}」。`,
    `互动句：固定为邀请观众在评论区打出今天的幸运数字（参照范例倒数第二句「评论区扣个6」的句式，`,
    `数字用今天实际的幸运数字），禁止「回签」「测算」等任何一对一解读或服务承诺。`,
    `不要保证吉凶、不要迷信断言、不要提「AI」或「模型」、不要标题和开场白，直接输出口播稿正文。`,
  ].join("");
}

export function fallbackScript(input: VideoScriptInput): string {
  const a = input.attributes;
  return [
    `${dateSpoken(input.date)}，${input.ganzhi}日，农历${input.lunarMonthDay}。今天的关键词，是稳。`,
    `先点个赞，把这份稳稳的好运接住。`,
    `事业上，按既定节奏推进手头的事，重要决定多放一晚再定。`,
    `财运方面，宜盘点、宜记录，大额支出先缓一缓。`,
    `感情里，少猜多问，把话说开，比什么都强。`,
    `今日幸运色，${a.color.name}。幸运数字，${a.number}。幸运方位，${a.direction}。`,
    `${a.hour.branch}时，${a.hour.range}，是一天里的顺风时段，重要的事不妨放在这个时间办。`,
    `评论区扣个${a.number}，看看今天谁接住了好运。`,
    ENDING,
  ].join("");
}

export async function buildVideoScript(
  input: VideoScriptInput,
  ai: AiFn,
): Promise<{ script: string; degraded: boolean }> {
  try {
    const r = await ai();
    const text = r.text.trim();
    if (text && !isAiFallback(r.text)) return { script: text, degraded: false };
  } catch (e) {
    console.error("[mp-video] 口播稿 AI 失败，降级 fallback", e);
  }
  return { script: fallbackScript(input), degraded: true };
}
