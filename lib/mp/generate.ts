import "server-only";
import path from "node:path";
import fs from "node:fs/promises";
import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { mpArticles } from "@/lib/db/schema";
import { chat } from "@/lib/ai/client";
import { getDayPillar } from "@/lib/bazi/today";
import { buildArticleContent, buildAiPrompt, getAlmanac, type AiFn } from "./article-content";
import { renderArticleHtml } from "./article-html";
import { renderMpCardToBuffer } from "./card-image";

/**
 * 公众号日运文章生成编排（spec mp-daily §2）
 *
 * 幂等：date 行已存在且非 force 直接短路（cron 与启动补跑撞车安全）。
 * 卡片图失败不阻塞文章（card_image_path=""，admin 页隐藏图片区）。
 * 系统级 LLM 调用，不记 rate_limit_events（那是用户配额表）。
 */

export interface GenerateOpts {
  force?: boolean;
  /** 测试注入；生产缺省用 chat() */
  ai?: AiFn;
  /** 测试注入；生产缺省用 renderMpCardToBuffer */
  renderCard?: typeof renderMpCardToBuffer;
}

export interface GenerateResult {
  created: boolean;
  degraded: boolean;
}

export async function generateDailyArticle(date: string, opts: GenerateOpts = {}): Promise<GenerateResult> {
  const t0 = Date.now();
  const db = getDb();

  // TOCTOU 权衡：此处 check 与末尾 upsert 之间存在窗口（cron 与启动补跑同刻撞车时
  // 可能都走到生成），最坏代价是 2x AI 调用成本；onConflictDoUpdate 保证落库数据无损。
  // 单进程 + 日频场景窗口极窄，接受该权衡，不为此上锁。
  const [existing] = db.select({ date: mpArticles.date, degraded: mpArticles.degraded })
    .from(mpArticles).where(eq(mpArticles.date, date)).limit(1).all();
  if (existing && !opts.force) return { created: false, degraded: existing.degraded };

  // AI 函数：注入优先；否则用带当日干支 + 真实黄历宜忌的 prompt 包 chat()（spec §2）。
  // getDayPillar / getAlmanac 均纯计算无 IO，与 buildArticleContent 内部重复调用成本可忽略。
  const day = getDayPillar(new Date(`${date}T12:00:00+08:00`));
  const ai: AiFn = opts.ai ?? (() => {
    const { yi, ji } = getAlmanac(date);
    const prompt = buildAiPrompt({ date, ganzhi: `${day.gan}${day.zhi}`, yi, ji });
    return chat({ messages: [{ role: "user", content: prompt }], stream: false });
  });

  const content = await buildArticleContent(date, ai);
  const html = renderArticleHtml(content);

  let cardPath = "";
  try {
    const render = opts.renderCard ?? renderMpCardToBuffer;
    const buf = await render({
      date, ganzhi: content.ganzhi,
      colorName: content.attributes.color.name, colorHex: content.attributes.color.hex,
      direction: content.attributes.direction, luckyNumber: content.attributes.number,
      hourLabel: `${content.attributes.hour.branch}时 ${content.attributes.hour.range}`,
      shareUrl: `${process.env.PUBLIC_BASE_URL ?? "https://demo.aifuturex.com"}?src=mp`,
    });
    const rel = `data/mp/${date}.png`;
    const abs = path.join(process.cwd(), rel);
    await fs.mkdir(path.dirname(abs), { recursive: true });
    await fs.writeFile(abs, buf);
    cardPath = rel;
  } catch (e) {
    console.error(`[mp-daily] 卡片图生成失败 date=${date}，文章照常落库`, e);
  }

  db.insert(mpArticles).values({
    date, content_html: html, ai_text: content.aiText,
    degraded: content.degraded, card_image_path: cardPath,
  }).onConflictDoUpdate({
    target: mpArticles.date,
    set: {
      content_html: html, ai_text: content.aiText,
      degraded: content.degraded, card_image_path: cardPath,
    },
  }).run();

  console.info(`[mp-daily] generate date=${date} degraded=${content.degraded} force=${!!opts.force} ms=${Date.now() - t0}`);
  return { created: true, degraded: content.degraded };
}

/** 启动补跑（spec §2）：今日行缺失才生成。date 参数仅测试用。 */
export async function ensureTodayArticle(opts: GenerateOpts & { date?: string } = {}): Promise<void> {
  const date = opts.date ?? getDayPillar().date;
  const [row] = getDb().select({ date: mpArticles.date }).from(mpArticles)
    .where(eq(mpArticles.date, date)).limit(1).all();
  if (row) return;
  try {
    await generateDailyArticle(date, opts);
  } catch (e) {
    console.error(`[mp-daily] 启动补跑失败 date=${date}（admin 页可手动重新生成）`, e);
  }
}
