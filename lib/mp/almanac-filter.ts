/**
 * 黄历宜忌题材侧敏感词过滤（spec xhs-growth-pivot §3，2026-07-10 修订）
 *
 * 背景：2026-07-10 小红书笔记被判「封建迷信」。黄历宜忌原样直出会带出
 * 宗教/祭祀/丧葬类词条（开光、祭祀、求嗣…），叠加占卜服务式互动是主要雷点。
 * 对外文案（小红书图文、AI prompt）一律先过滤；公众号文章保留原始宜忌不受影响。
 * 纯函数、无 IO。
 */

export const SENSITIVE_ALMANAC_WORDS: readonly string[] = [
  // 宗教/祈禳类
  "开光", "祭祀", "祈福", "求嗣", "斋醮", "酬神", "还愿", "出火", "入宅归火",
  // 丧葬类
  "安葬", "入殓", "移柩", "破土", "启钻", "成服", "除服", "修坟", "立碑",
];

const SENSITIVE_SET = new Set(SENSITIVE_ALMANAC_WORDS);

/** 返回过滤后的新数组，不修改入参 */
export function sanitizeAlmanacWords(words: string[]): string[] {
  return words.filter((w) => !SENSITIVE_SET.has(w));
}
