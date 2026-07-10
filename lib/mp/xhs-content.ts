import type { ArticleContent } from "./article-content";
import { sanitizeAlmanacWords } from "./almanac-filter";

/**
 * 小红书日更笔记文案（spec §9，拉新线）
 * 纯函数、无 IO、永不失败。不放站外链接/QR —— 小红书审核严，
 * 导流靠主页简介与图上「问山」品牌水印（不带 IP，spec xhs-growth-pivot §3）。
 *
 * 2026-07-10 违规整改（被判「封建迷信」）：
 * - 宜忌行过滤宗教/祭祀/丧葬类词条（almanac-filter.ts）；
 * - 免责句提前到属性区之后；
 * - 去掉「扣 1 回签」占卜服务式 CTA，改小目标打卡引导；
 * - 🔮 与 #玄学日常 弃用。
 */

export interface XhsNote {
  title: string;
  body: string;
  tags: string;
  /** 标题+正文+标签拼成一段，admin 页一键复制直接粘贴 */
  toPlainText(): string;
}

const TAGS = "#今日运势 #每日黄历 #传统文化 #幸运色";

export function buildXhsNote(c: ArticleContent): XhsNote {
  const [, m, d] = c.date.split("-").map(Number);
  const title = `${m}.${d} 今日黄历 | ${c.ganzhi}日🍀`;
  const a = c.attributes;
  // AI 文案去掉「事业：」式前缀里的换行冗余，保留每行要点
  const aiLines = c.aiText.split("\n").map((l) => l.trim()).filter(Boolean);
  const body = [
    `今日${c.ganzhi}，宜${sanitizeAlmanacWords(c.yi).join("、") || "静养"}，忌${sanitizeAlmanacWords(c.ji).join("、") || "冒进"}`,
    ``,
    `🎨 幸运色 ${a.color.name}`,
    `🔢 幸运数字 ${a.number} ｜ 🧭 吉方 ${a.direction}`,
    `⏰ 吉时 ${a.hour.branch}时（${a.hour.range}）`,
    ``,
    `民俗黄历视角，仅供参考，开心最重要🌿`,
    ``,
    ...aiLines,
    ``,
    `今天想把哪件小事做好？评论区立个 flag，晚上回来打卡🍀`,
  ].join("\n");
  return {
    title, body, tags: TAGS,
    toPlainText() { return `${title}\n\n${body}\n\n${TAGS}`; },
  };
}

/**
 * toPlainText 的逆操作（自动发布用）：mp_articles.xhs_text → 结构化。
 * 契约：首个空行前是 title；末段若以 # 开头是 tags；中间是 body（body 内可含空行）。
 * 解析不出 title 返回 null（调用方 skip，不猜）。
 */
export function parseXhsPlainText(
  text: string,
): { title: string; body: string; tags: string[] } | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  const segments = trimmed.split("\n\n");
  const title = (segments[0] ?? "").trim();
  if (!title || segments.length < 2) return null;
  const last = (segments[segments.length - 1] ?? "").trim();
  const hasTags = last.startsWith("#");
  const bodySegments = hasTags ? segments.slice(1, -1) : segments.slice(1);
  const tags = hasTags
    ? last.split(/\s+/).map((t) => t.replace(/^#/, "")).filter(Boolean)
    : [];
  return { title, body: bodySegments.join("\n\n").trim(), tags };
}

export type InteractiveKind = "checkin" | "color";

export interface XhsInteractiveNote extends XhsNote {
  kind: InteractiveKind;
}

const INTERACTIVE_TAGS: Record<InteractiveKind, string> = {
  checkin: "#每日打卡 #今日小目标 #生活仪式感 #每日黄历",
  color: "#幸运色 #穿搭灵感 #色彩搭配 #每日黄历",
};

/**
 * 互动帖模板（spec xhs-growth-pivot §1①，2026-07-10 修订）：
 * 按日号奇偶轮换「小目标打卡」/「幸运色穿搭」两个栏目。
 * 纯函数、永不失败。玩法只引导用户自己发内容，不承诺一对一回复
 * （旧「回签文/回生肖宜忌」= 占卜服务，是封建迷信判定主雷点，已废止）。
 */
export function buildXhsInteractiveNote(
  args: { date: string; ganzhi: string; colorName: string },
): XhsInteractiveNote {
  const [, m, d] = args.date.split("-").map(Number);
  const kind: InteractiveKind = d! % 2 === 0 ? "checkin" : "color";
  const title = kind === "checkin"
    ? `${m}.${d} 今日小目标打卡✅`
    : `${m}.${d} 幸运色穿搭挑战🎨`;
  const body = kind === "checkin"
    ? [
        `${args.ganzhi}日，适合把一件小事做好。`,
        ``,
        `玩法：评论区立下你今天最想完成的一件小事，`,
        `晚上回来打卡，我们互相见证🎐`,
        ``,
        `小事做成，就是好日子`,
      ].join("\n")
    : [
        `${args.ganzhi}日，今日幸运色是「${args.colorName}」。`,
        ``,
        `玩法：翻翻衣柜找同色系，`,
        `评论区晒你的幸运色穿搭或小物📸`,
        ``,
        `颜色是好心情的借口，开心最重要`,
      ].join("\n");
  const tags = INTERACTIVE_TAGS[kind];
  return {
    kind, title, body, tags,
    toPlainText() { return `${title}\n\n${body}\n\n${tags}`; },
  };
}
