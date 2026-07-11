import "server-only";
import { isAiFallback } from "@/lib/ai/client";
import type { AiFn } from "@/lib/mp/article-content";
import type { XzBoard } from "./attributes";

/** 星座榜口播稿（spec 2026-07-11-xz-daily §2.2）。模式沿 lib/video/script.ts：AI 改写 + isAiFallback 判降级 + 确定性模板稿兜底。 */

const ENDING = "关注问山，每晚这个点，提前看好你的明天。我们明晚见。";

function dateSpoken(date: string): string {
  const [, m, d] = date.split("-").map(Number);
  return `${m}月${d}号`;
}

export function buildXzScriptPrompt(board: XzBoard): string {
  const lines = board.signs.map((s) =>
    `第${s.rank}名 ${s.sign}：指数${s.index}，幸运色${s.color.name}，幸运数字${s.number}`);
  return [
    `根据下面的明日十二星座榜单，写一段 380-430 字的短视频口播稿，讲「明天（${dateSpoken(board.date)}）」的运势。`,
    `\n【榜单】\n${lines.join("\n")}\n`,
    `\n结构：悬念开场（"明天谁最旺？TOP3 里有没有你"，不超过 2 句）→ 点赞钩子 1 句（句式如「先点个赞，把明天的好运提前接住」）`,
    `→ 第 1-3 名各 2-3 句（报名次+指数+幸运色或数字+一条可执行建议）→ 第 4-12 名各 1 句短评（顺名次讲，禁止跳过任何星座）`,
    `→ 互动句 1 句（"你是什么座，评论区报到，看看你排第几"）→ 固定结尾「${ENDING}」。`,
    `\n要求：口语短句、温和克制、建议可执行；不保证吉凶、不迷信断言、不提「AI」或「模型」；`,
    `禁止「测算」「付费」「加微信」「私聊」「回签」等任何导流或一对一解读承诺；不要标题，直接输出正文。`,
  ].join("");
}

export function fallbackXzScript(board: XzBoard): string {
  const [a, b, c] = board.signs;
  const rest = board.signs.slice(3).map((s) => `第${s.rank}名，${s.sign}，指数${s.index}，平稳向前。`);
  return [
    `明天谁最旺？${dateSpoken(board.date)}星座榜来了，先点个赞，把明天的好运提前接住。`,
    `第一名，${a.sign}，指数${a.index}，幸运色${a.color.name}，大胆推进最重要的事。`,
    `第二名，${b.sign}，指数${b.index}，幸运数字${b.number}，贵人就在身边，多开口。`,
    `第三名，${c.sign}，指数${c.index}，顺势而为，别和好运对着干。`,
    ...rest,
    `你是什么座？评论区报到，看看你排第几。`,
    ENDING,
  ].join("");
}

export async function buildXzScript(
  board: XzBoard, ai: AiFn,
): Promise<{ script: string; degraded: boolean }> {
  try {
    const r = await ai();
    const text = r.text.trim();
    if (text && !isAiFallback(r.text)) return { script: text, degraded: false };
  } catch (e) {
    console.error("[xz] 口播稿 AI 失败，降级模板稿", e);
  }
  return { script: fallbackXzScript(board), degraded: true };
}
