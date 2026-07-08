import "server-only";

/** 视频标题/话题确定性拼装（spec auto-publish §4.3）——不调 LLM，素材齐备即出 */

export interface VideoMeta {
  title: string;
  tags: string[];
}

const FIXED_TAGS = ["每日运势", "今日运势", "国学智慧"];

export function buildVideoMeta(date: string, ganzhi: string, keyword?: string): VideoMeta {
  const [, m, d] = date.split("-").map(Number);
  const tags = keyword && !FIXED_TAGS.includes(keyword) ? [...FIXED_TAGS, keyword] : [...FIXED_TAGS];
  return { title: `今日运势｜${m}月${d}日 ${ganzhi}日`, tags };
}
