import "server-only";
import path from "node:path";
import fs from "node:fs";
import { createCanvas, GlobalFonts, type SKRSContext2D } from "@napi-rs/canvas";

/**
 * 小红书竖版素材渲染（spec xhs-growth-pivot §2①）
 *
 * 日运三图集（封面钩子/详情/互动尾图）+ 互动帖封面，全部 1242×1656（3:4）。
 * 字体注册照抄 card-image.ts（该模式源自 slip-render.ts：各文件复制实现，
 * 风格独立演化，勿抽公共模块）。
 *
 * 坑（沿承 card-image.ts）：
 * - Ma Shan Zheng 无 `·`(U+00B7) 字形，分隔一律用全角竖线 `｜`；
 * - 不放 QR / 站外链接 / IP —— 小红书审核敏感，水印只放品牌名「问山」（spec §3）。
 */

const FONT_FAMILY = "Ma Shan Zheng";
const FONT_FALLBACK_STACK = `"${FONT_FAMILY}", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "WenQuanYi Zen Hei", "Noto Sans CJK SC", serif`;
let fontRegistered = false;
function ensureFont(): void {
  if (fontRegistered) return;
  const fontPath = path.join(process.cwd(), "public/fonts/MaShanZheng-Regular.ttf");
  if (fs.existsSync(fontPath)) {
    try {
      GlobalFonts.registerFromPath(fontPath, FONT_FAMILY);
    } catch (e) {
      console.warn("[mp-daily] 字体注册失败，回退 fallback stack", e);
    }
  } else {
    console.warn(`[mp-daily] 字体文件不存在 ${fontPath}，回退 fallback stack`);
  }
  fontRegistered = true;
}

const W = 1242;
const H = 1656;
const BG = "#F5EFE6";
const INK = "#3a2a4a";
const ACCENT = "rgba(160, 130, 195, 0.95)";
const BORDER = "rgba(160, 130, 195, 0.5)";
const BRAND = "问山";

function baseCanvas() {
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = BG;
  ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = BORDER;
  ctx.lineWidth = 3;
  ctx.strokeRect(48, 48, W - 96, H - 96);
  ctx.textAlign = "center";
  return { canvas, ctx };
}

function drawBrand(ctx: SKRSContext2D): void {
  ctx.fillStyle = ACCENT;
  ctx.font = `36px ${FONT_FALLBACK_STACK}`;
  ctx.fillText(BRAND, W / 2, 1540);
}

export interface XhsImageSetInput {
  date: string;
  ganzhi: string;
  colorName: string;
  colorHex: string;
  direction: string;
  luckyNumber: number;
  hourLabel: string;
}

export interface XhsImageSet {
  cover: Buffer;
  detail: Buffer;
  tail: Buffer;
}

/** 封面钩子文案，按日号取模轮换（确定性，同日重生成同图） */
const COVER_HOOKS = [
  "今天谁能接住好运？",
  "出门前先看这张",
  "你的幸运色今天对了吗？",
  "今日宜忌，一张看完",
] as const;

export async function renderXhsImageSet(input: XhsImageSetInput): Promise<XhsImageSet> {
  ensureFont();
  const [, m, d] = input.date.split("-").map(Number);
  return {
    cover: renderCover(input, m!, d!),
    detail: renderDetail(input),
    tail: renderTail(),
  };
}

function renderCover(input: XhsImageSetInput, m: number, d: number): Buffer {
  const { canvas, ctx } = baseCanvas();
  ctx.fillStyle = ACCENT;
  ctx.font = `56px ${FONT_FALLBACK_STACK}`;
  ctx.fillText(`${m} 月 ${d} 日`, W / 2, 300);
  ctx.fillStyle = INK;
  ctx.font = `200px ${FONT_FALLBACK_STACK}`;
  ctx.fillText(`${input.ganzhi}日`, W / 2, 640);
  ctx.font = `72px ${FONT_FALLBACK_STACK}`;
  ctx.fillText(COVER_HOOKS[d % COVER_HOOKS.length]!, W / 2, 920);
  ctx.fillStyle = ACCENT;
  ctx.font = `44px ${FONT_FALLBACK_STACK}`;
  ctx.fillText("往后翻，看今日宜忌与幸运色", W / 2, 1200);
  drawBrand(ctx);
  return Buffer.from(canvas.toBuffer("image/png"));
}

/** 详情图：沿用原 renderXhsCardToBuffer 排版，水印去 IP（spec §3） */
function renderDetail(input: XhsImageSetInput): Buffer {
  const { canvas, ctx } = baseCanvas();
  ctx.fillStyle = ACCENT;
  ctx.font = `44px ${FONT_FALLBACK_STACK}`;
  ctx.fillText(input.date, W / 2, 220);
  ctx.fillStyle = INK;
  ctx.font = `120px ${FONT_FALLBACK_STACK}`;
  ctx.fillText(`${input.ganzhi}日`, W / 2, 420);

  ctx.fillStyle = input.colorHex;
  ctx.beginPath();
  ctx.arc(W / 2, 640, 56, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = INK;
  ctx.font = `56px ${FONT_FALLBACK_STACK}`;
  ctx.fillText(`幸运色 ${input.colorName}`, W / 2, 800);
  ctx.fillText(`幸运数字 ${input.luckyNumber} ｜ 吉方 ${input.direction}`, W / 2, 900);
  ctx.fillText(`吉时 ${input.hourLabel}`, W / 2, 1000);

  ctx.font = `40px ${FONT_FALLBACK_STACK}`;
  ctx.fillStyle = ACCENT;
  ctx.fillText("宜忌详解在正文 ｜ 评论区扣 1 抽签", W / 2, 1440);
  drawBrand(ctx);
  return Buffer.from(canvas.toBuffer("image/png"));
}

function renderTail(): Buffer {
  const { canvas, ctx } = baseCanvas();
  ctx.fillStyle = INK;
  ctx.font = `130px ${FONT_FALLBACK_STACK}`;
  ctx.fillText("评论区扣 1", W / 2, 620);
  ctx.fillText("抽你的今日签", W / 2, 820);
  ctx.fillStyle = ACCENT;
  ctx.font = `52px ${FONT_FALLBACK_STACK}`;
  ctx.fillText("我会挑评论回签文和解读", W / 2, 1020);
  drawBrand(ctx);
  return Buffer.from(canvas.toBuffer("image/png"));
}

export interface InteractiveCoverInput {
  date: string;
  kind: "slip" | "zodiac";
}

export async function renderInteractiveCover(input: InteractiveCoverInput): Promise<Buffer> {
  ensureFont();
  const { canvas, ctx } = baseCanvas();
  const [, m, d] = input.date.split("-").map(Number);
  ctx.fillStyle = ACCENT;
  ctx.font = `56px ${FONT_FALLBACK_STACK}`;
  ctx.fillText(`${m} 月 ${d} 日`, W / 2, 300);
  ctx.fillStyle = INK;
  ctx.font = `150px ${FONT_FALLBACK_STACK}`;
  if (input.kind === "slip") {
    ctx.fillText("今日抽一签", W / 2, 640);
    ctx.font = `62px ${FONT_FALLBACK_STACK}`;
    ctx.fillText("评论区扣 1-100 的数字", W / 2, 900);
    ctx.fillText("对应一支签，我回你解读", W / 2, 1010);
  } else {
    ctx.fillText("留下你的生肖", W / 2, 640);
    ctx.font = `62px ${FONT_FALLBACK_STACK}`;
    ctx.fillText("看你本周的宜与忌", W / 2, 900);
  }
  drawBrand(ctx);
  return Buffer.from(canvas.toBuffer("image/png"));
}
