import "server-only";
import { isAiFallback } from "@/lib/ai/client";
import type { AiFn } from "@/lib/mp/article-content";

/** 星座反应梗口播稿（星座第二条视频线，2026-07-14）。模式沿 lib/xz/script.ts：
 * AI 改写 + isAiFallback 判降级 + 确定性模板稿兜底。口径：搞笑共鸣、不迷信断言、不婚恋吉凶。 */

const SIGNS = ["白羊座","金牛座","双子座","巨蟹座","狮子座","处女座","天秤座","天蝎座","射手座","摩羯座","水瓶座","双鱼座"] as const;
const ENDING = "关注问山，每天中午陪你笑一会儿。你是哪个座，评论区对号入座。我们明天见。";

/** few-shot 范例（假想场景，~330 字），结构=悬念开场→点赞钩子→12 星座各一句→互动→固定结尾 */
const SAMPLE_SCRIPT =
  "十二星座遇到抢红包手慢了的反应，谁最真实？先点个赞，看看有没有你。" +
  "白羊座：直接在群里质问谁开的挂。金牛座：默默算了下自己少赚几毛。双子座：开始复盘手速。" +
  "巨蟹座：安慰自己重在参与。狮子座：下次一定第一个。处女座：研究抢红包的最佳时机。" +
  "天秤座：纠结要不要发一个回去。天蝎座：记住了这个群的发红包规律。射手座：哈哈一笑翻篇。" +
  "摩羯座：把抢到的两毛记进账本。水瓶座：思考红包算法。双鱼座：盯着屏幕发了会儿呆。" +
  "你是哪个座，中了没？评论区对号入座。" + ENDING;

export function buildReactScriptPrompt(topic: string): string {
  return [
    `写一段 300-360 字的短视频口播稿，主题是「十二星座遇到『${topic}』的反应」。`,
    `\n【风格范例——假想场景旧稿，仅供参照结构/口吻/字数，不是本期内容】\n${SAMPLE_SCRIPT}\n`,
    `【范例结束。范例场景与本期无关，禁止照抄。】\n`,
    `\n结构：悬念开场 1 句（"十二星座遇到『${topic}』的反应，谁最真实"）→ 点赞钩子 1 句`,
    `→ 按 ${SIGNS.join("、")} 的顺序，为每个星座写一句搞笑又贴切的反应（共 12 句，禁止跳过任何星座）`,
    `→ 互动句 1 句（"你是哪个座，评论区对号入座"）→ 固定结尾「${ENDING}」。`,
    `\n要求：口语短句、有梗好笑、贴生活；禁止迷信断言、禁止婚恋/感情吉凶、禁止"注定/命中/劫"等宿命词；`,
    `不提「AI」或「模型」；禁止「测算」「付费」「加微信」「私聊」等导流词；不要标题，直接输出正文。`,
  ].join("");
}

export function fallbackReactScript(topic: string): string {
  const react = [
    "直接开麦吐槽", "默默算了笔账", "开始复盘细节", "安慰自己没关系",
    "宣布下次一定行", "研究更优解法", "纠结了好一会儿", "记住了这个规律",
    "哈哈一笑就翻篇", "淡定记进备忘录", "陷入哲学思考", "盯着屏幕发了会儿呆",
  ];
  const lines = SIGNS.map((s, i) => `${s}：${react[i]}。`);
  return [
    `十二星座遇到『${topic}』的反应，谁最真实？先点个赞，看看有没有你。`,
    ...lines,
    `你是哪个座，中了没？评论区对号入座。`,
    ENDING,
  ].join("");
}

export async function buildReactScript(
  topic: string, ai: AiFn,
): Promise<{ script: string; degraded: boolean }> {
  try {
    const r = await ai();
    const text = r.text.trim();
    if (text && !isAiFallback(r.text)) return { script: text, degraded: false };
  } catch (e) {
    console.error("[xz-react] 口播稿 AI 失败，降级模板稿", e);
  }
  return { script: fallbackReactScript(topic), degraded: true };
}
