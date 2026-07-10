import "server-only";
import lunar from "lunar-javascript";
import { getDayPillar } from "@/lib/bazi/today";
import { computeAttributes, type Attributes } from "@/lib/fortune/attributes";
import { isAiFallback } from "@/lib/ai/client";
import { sanitizeAlmanacWords } from "./almanac-filter";

const { Solar } = lunar;

/**
 * 公众号日运文章内容组装（spec mp-daily §2 ①②）
 *
 * AI 调用通过参数注入（AiFn）便于测试；生产传 () => chat({...}) 包装。
 * chat() 永不 throw，失败返回固定兜底文案（isAiFallback 识别，见 lib/ai/client.ts）；
 * 两种失败（fallback 文案 / 注入函数抛错）都降级到确定性文案 + degraded=true。
 * 不用 tokensUsed 判失败：上游不吐 usage 帧时成功响应 tokensUsed 也是 0。
 */

export type AiFn = () => Promise<{ text: string; tokensUsed: number }>;

export interface ArticleContent {
  date: string;
  ganzhi: string;
  yi: string[];
  ji: string[];
  attributes: Attributes;
  aiText: string;
  degraded: boolean;
}

const MAX_ALMANAC_ITEMS = 4;

/** 当日黄历宜忌（各截前 MAX_ALMANAC_ITEMS 项）；纯计算无 IO */
export function getAlmanac(date: string): { yi: string[]; ji: string[] } {
  const [y, m, d] = date.split("-").map(Number);
  const solarLunar = Solar.fromYmd(y, m, d).getLunar();
  // lunar.d.ts 里 Lunar 接口未声明 getDayYi/getDayJi（today.ts 也只用到 getEightChar 等已声明方法），
  // 这两个方法在运行时库里存在（lunar-javascript lunar.js 的 Lunar.getDayYi/getDayJi），
  // 用最小断言补一个局部类型，不改共享的 lib/bazi/lunar.d.ts。
  const almanac = solarLunar as unknown as {
    getDayYi(sect?: number): string[];
    getDayJi(sect?: number): string[];
  };
  return {
    yi: almanac.getDayYi().slice(0, MAX_ALMANAC_ITEMS),
    ji: almanac.getDayJi().slice(0, MAX_ALMANAC_ITEMS),
  };
}

export function buildAiPrompt(args: { date: string; ganzhi: string; yi: string[]; ji: string[] }): string {
  // 宜忌先过滤宗教/祭祀/丧葬类词条（2026-07-10 小红书「封建迷信」违规整改）：
  // 不给模型看，它就不会在正文里复述
  const yi = sanitizeAlmanacWords(args.yi);
  const ji = sanitizeAlmanacWords(args.ji);
  return [
    `今天是 ${args.date}，${args.ganzhi}日。黄历宜：${yi.join("、") || "无"}；忌：${ji.join("、") || "无"}。`,
    "请为公众号读者写一段 300-500 字的今日通用运势解读，分「事业」「财运」「感情」三个小段，",
    "口吻温和克制、给可执行的小建议，不要保证吉凶、不要迷信断言、不要提「AI」或「模型」。",
    "不要出现「开光」「祭祀」「祈福」「求嗣」等宗教祭祀词；",
    "对投资、婚恋等现实决策只用「不妨」「可以试试」的商量口吻，不下指令、不做吉凶预测。",
    "直接输出正文，不要标题、不要开场白。",
  ].join("");
}

/** AI 失败时的确定性兜底文案（永不空窗，spec §6） */
export function FALLBACK_SECTIONS(date: string, ganzhi: string): string {
  return [
    `${ganzhi}日，宜以平常心处事。`,
    "事业：按既定节奏推进手头事项，重要决定多留一晚再定。",
    "财运：适合盘点与记录，大额支出缓一缓。",
    "感情：少猜多问，直接的沟通胜过反复揣摩。",
  ].join("\n");
}

export async function buildArticleContent(date: string, ai: AiFn): Promise<ArticleContent> {
  const day = getDayPillar(new Date(`${date}T12:00:00+08:00`));
  const ganzhi = `${day.gan}${day.zhi}`;
  const { yi, ji } = getAlmanac(date);
  const attributes = computeAttributes(day);

  let aiText: string;
  let degraded: boolean;
  try {
    const r = await ai();
    if (r.text.trim() && !isAiFallback(r.text)) {
      aiText = r.text.trim();
      degraded = false;
    } else {
      aiText = FALLBACK_SECTIONS(date, ganzhi);
      degraded = true;
    }
  } catch (e) {
    console.error("[mp-daily] AI 解读失败，降级 fallback", e);
    aiText = FALLBACK_SECTIONS(date, ganzhi);
    degraded = true;
  }

  return { date, ganzhi, yi, ji, attributes, aiText, degraded };
}
