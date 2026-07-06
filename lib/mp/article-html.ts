import type { ArticleContent } from "./article-content";

/**
 * 微信公众号编辑器可粘贴的文章 HTML（spec mp-daily §2 ④）
 *
 * 约束：编辑器只认 inline style；外链图片粘贴不进来（卡片图由人工在编辑器上传，
 * 文中放一行占位提示）。所有动态文本过 esc() 防注入 —— aiText 来自 LLM 输出。
 */

const C_INK = "#3a2a4a";
const C_MUTE = "#8a7a9a";
const C_BG = "#F5EFE6";

function esc(s: string): string {
  return s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function p(text: string, extra = ""): string {
  return `<p style="margin:0 0 12px;font-size:15px;line-height:1.9;color:${C_INK};${extra}">${text}</p>`;
}

function label(text: string): string {
  return `<p style="margin:20px 0 8px;font-size:14px;letter-spacing:2px;color:${C_MUTE};">◈ ${esc(text)}</p>`;
}

export function renderArticleHtml(c: ArticleContent): string {
  const a = c.attributes;
  const aiParas = c.aiText.split("\n").map((l) => l.trim()).filter(Boolean)
    .map((l) => p(esc(l))).join("");
  return [
    `<section style="padding:16px;background:${C_BG};">`,
    `<p style="margin:0 0 4px;text-align:center;font-size:22px;color:${C_INK};">${esc(c.date)} · ${esc(c.ganzhi)}日</p>`,
    `<p style="margin:0 0 16px;text-align:center;font-size:13px;color:${C_MUTE};">轻运 · 今日运势</p>`,
    label("今日宜忌"),
    p(`宜：${esc(c.yi.join("、") || "无")}`),
    p(`忌：${esc(c.ji.join("、") || "无")}`),
    label("今日幸运"),
    p(`幸运色 ${esc(a.color.name)} ｜ 幸运数字 ${a.number} ｜ 吉方 ${esc(a.direction)}`),
    p(`吉时 ${esc(a.hour.branch)}时（${esc(a.hour.range)}）｜ 开运物 ${esc(a.item)} ｜ 饰品 ${esc(a.accessory)}`),
    p(`幸运花 ${esc(a.flower)} ｜ 开运食 ${esc(a.food)}`),
    label("今日解读"),
    aiParas,
    `<p style="margin:24px 0 0;text-align:center;font-size:13px;color:${C_MUTE};">👇 点「阅读原文」测你的今日专属运势</p>`,
    `<p style="margin:8px 0 0;text-align:center;font-size:12px;color:${C_MUTE};">［此处上传今日运势卡片图］</p>`,
    `</section>`,
  ].join("");
}
