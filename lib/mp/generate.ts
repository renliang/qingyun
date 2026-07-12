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
import { renderXhsImageSet, renderInteractiveCover } from "./xhs-images";
import { buildXhsNote, buildXhsInteractiveNote } from "./xhs-content";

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
  /** 测试注入；生产缺省用 renderXhsImageSet */
  renderXhsImages?: typeof renderXhsImageSet;
  /** 测试注入；生产缺省用 renderInteractiveCover */
  renderInteractiveCover?: typeof renderInteractiveCover;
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

  // mkdir 提到两个渲染块之前共用（横版卡失败的分支里过去没执行过 mkdir，
  // 会导致竖图 writeFile ENOENT）；recursive mkdir 幂等，重复调用无副作用。
  const mpDir = path.join(process.cwd(), "data/mp");
  try {
    await fs.mkdir(mpDir, { recursive: true });
  } catch (e) {
    console.error(`[mp-daily] data/mp 目录创建失败 date=${date}，两张图都会落空`, e);
  }

  // 两张卡共用的输入字段（横版在此基础上多一个 shareUrl）
  const cardBase = {
    date, ganzhi: content.ganzhi,
    colorName: content.attributes.color.name, colorHex: content.attributes.color.hex,
    direction: content.attributes.direction, luckyNumber: content.attributes.number,
    hourLabel: `${content.attributes.hour.branch}时 ${content.attributes.hour.range}`,
  };

  let cardPath = "";
  try {
    const render = opts.renderCard ?? renderMpCardToBuffer;
    const cardInput = {
      ...cardBase,
      shareUrl: `${process.env.PUBLIC_BASE_URL ?? "https://www.wenshanai.com"}?src=mp`,
    };
    const buf = await render(cardInput);
    const rel = `data/mp/${date}.png`;
    await fs.writeFile(path.join(process.cwd(), rel), buf);
    cardPath = rel;
    // 视频封面版（无二维码，2026-07-12）：二维码烧进视频首帧是平台眼里的导流
    // 特征，疑致限流。独立 try——此版失败不影响主卡片，视频线会回落 {date}.png。
    try {
      const noQr = await render(cardInput, { qr: false });
      await fs.writeFile(path.join(process.cwd(), `data/mp/${date}-videocover.png`), noQr);
    } catch (e) {
      console.error(`[mp-daily] 视频封面版卡片生成失败 date=${date}，视频将回落带码卡片`, e);
    }
  } catch (e) {
    console.error(`[mp-daily] 卡片图生成失败 date=${date}，文章照常落库`, e);
  }

  // 小红书素材（spec xhs-growth-pivot §2①）：文案纯函数必成；
  // 三图 all-or-nothing —— 任一失败整组放弃（count=0），发布侧据 count 决定 fileNames，
  // 绝不让 SAU 拿到残缺图集（缺文件会整次 postNote 失败）。
  const xhsText = buildXhsNote(content).toPlainText();
  let xhsPath = "";
  let xhsCount = 0;
  try {
    const renderSet = opts.renderXhsImages ?? renderXhsImageSet;
    const set = await renderSet(cardBase);
    await fs.writeFile(path.join(process.cwd(), `data/mp/${date}-xhs.png`), set.cover);
    await fs.writeFile(path.join(process.cwd(), `data/mp/${date}-xhs-2.png`), set.detail);
    await fs.writeFile(path.join(process.cwd(), `data/mp/${date}-xhs-3.png`), set.tail);
    xhsPath = `data/mp/${date}-xhs.png`;
    xhsCount = 3;
  } catch (e) {
    // 清理可能的半截图集：catch 覆盖渲染失败与写盘中途失败两种情形，
    // 磁盘状态与 count=0 落库语义保持一致（真 all-or-nothing）
    for (const suffix of ["-xhs.png", "-xhs-2.png", "-xhs-3.png"]) {
      await fs.rm(path.join(process.cwd(), `data/mp/${date}${suffix}`), { force: true }).catch(() => {});
    }
    console.error(`[mp-daily] 小红书三图生成失败 date=${date}，不阻塞`, e);
  }

  // 互动帖素材（spec xhs-growth-pivot §1①）：文案必成；封面图失败不阻塞
  //（admin 仍可复制文案手发，图 404 即提示）
  const interactive = buildXhsInteractiveNote({
    date, ganzhi: content.ganzhi, colorName: content.attributes.color.name,
  });
  const interactiveText = interactive.toPlainText();
  try {
    const renderCover = opts.renderInteractiveCover ?? renderInteractiveCover;
    const ibuf = await renderCover({ date, kind: interactive.kind, colorName: content.attributes.color.name });
    await fs.writeFile(path.join(process.cwd(), `data/mp/${date}-interactive.png`), ibuf);
  } catch (e) {
    console.error(`[mp-daily] 互动帖封面生成失败 date=${date}，文案照常落库`, e);
  }

  db.insert(mpArticles).values({
    date, content_html: html, ai_text: content.aiText,
    degraded: content.degraded, card_image_path: cardPath,
    xhs_text: xhsText, xhs_image_path: xhsPath,
    xhs_image_count: xhsCount, xhs_interactive_text: interactiveText,
  }).onConflictDoUpdate({
    target: mpArticles.date,
    set: {
      content_html: html, ai_text: content.aiText,
      degraded: content.degraded, card_image_path: cardPath,
      xhs_text: xhsText, xhs_image_path: xhsPath,
      xhs_image_count: xhsCount, xhs_interactive_text: interactiveText,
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
