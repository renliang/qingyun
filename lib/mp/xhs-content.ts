import type { ArticleContent } from "./article-content";

/**
 * 小红书日更笔记文案（spec §9，拉新线）
 * 纯函数、无 IO、永不失败。不放站外链接/QR —— 小红书审核严，
 * 导流靠主页简介与图上「问山｜140.143.168.131:3100」文字水印（域名失效期用 IP，2026-07-07）。
 */

export interface XhsNote {
  title: string;
  body: string;
  tags: string;
  /** 标题+正文+标签拼成一段，admin 页一键复制直接粘贴 */
  toPlainText(): string;
}

const TAGS = "#今日运势 #每日黄历 #玄学日常 #幸运色";

export function buildXhsNote(c: ArticleContent): XhsNote {
  const [, m, d] = c.date.split("-").map(Number);
  const title = `${m}.${d}运势 | ${c.ganzhi}日🔮`;
  const a = c.attributes;
  // AI 文案去掉「事业：」式前缀里的换行冗余，保留每行要点
  const aiLines = c.aiText.split("\n").map((l) => l.trim()).filter(Boolean);
  const body = [
    `今日${c.ganzhi}，宜${c.yi.join("、") || "静养"}，忌${c.ji.join("、") || "冒进"}`,
    ``,
    `🎨 幸运色 ${a.color.name}`,
    `🔢 幸运数字 ${a.number} ｜ 🧭 吉方 ${a.direction}`,
    `⏰ 吉时 ${a.hour.branch}时（${a.hour.range}）`,
    ``,
    ...aiLines,
    ``,
    `你今天的幸运色对了吗？评论区聊聊👇`,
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
