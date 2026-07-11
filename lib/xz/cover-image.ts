import "server-only";
import path from "node:path";
import fs from "node:fs";
import { createCanvas, GlobalFonts } from "@napi-rs/canvas";
import type { XzBoard } from "./attributes";

/** 明日星座运势榜封面卡（spec 2026-07-11-xz-daily §4）。画布口径照抄 xhs-images.ts（字体注册/尺寸），
 * 配色改夜蓝金字区别于日运米色系；沿承「各文件复制实现、独立演化、勿抽公共模块」约定。 */

const FONT_FAMILY = "Ma Shan Zheng";
let fontRegistered = false;
function ensureFont(): void {
  if (fontRegistered) return;
  const p = path.join(process.cwd(), "public/fonts/MaShanZheng-Regular.ttf");
  if (fs.existsSync(p)) {
    try {
      GlobalFonts.registerFromPath(p, FONT_FAMILY);
    } catch (err: unknown) {
      // 生产镜像（node:20-alpine）无系统 CJK 回退字体，注册失败=整图豆腐块，必须可观测
      console.warn(`[xz-cover] 字体注册失败，中文将渲染为豆腐块: ${err instanceof Error ? err.message : String(err)}`);
    }
  } else {
    console.warn(`[xz-cover] 字体文件缺失 ${p}，中文将渲染为豆腐块`);
  }
  fontRegistered = true;
}
const W = 1242,
  H = 1656;
const BG = "#1b2340",
  INK = "#f2ead8",
  GOLD = "#d9b96c";
const FONT = (px: number) => `${px}px "${FONT_FAMILY}", "PingFang SC", "Noto Sans CJK SC", serif`;

export async function renderXzBoardCover(board: XzBoard): Promise<Buffer> {
  ensureFont();
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = BG;
  ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = "rgba(217,185,108,0.5)";
  ctx.lineWidth = 3;
  ctx.strokeRect(40, 40, W - 80, H - 80);
  ctx.fillStyle = INK;
  ctx.font = FONT(110);
  ctx.textAlign = "center";
  ctx.fillText("明日星座运势榜", W / 2, 300);
  ctx.font = FONT(56);
  ctx.fillStyle = GOLD;
  ctx.fillText(board.date.replaceAll("-", "."), W / 2, 400);
  // 名次奖牌自绘「金色描边圆 + 圈内数字」：①②③(U+2460-62) 不在 MaShanZheng cmap，
  // 生产 alpine 镜像无系统回退字体，直接 fillText 会渲染成豆腐块
  board.signs.slice(0, 3).forEach((s, i) => {
    const y = 620 + i * 240;
    const cx = 224;
    const cy = y - 34; // 与 96px 星座名的视觉中线对齐
    ctx.strokeStyle = GOLD;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(cx, cy, 44, 0, Math.PI * 2);
    ctx.stroke();
    ctx.font = FONT(56);
    ctx.fillStyle = GOLD;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(String(i + 1), cx, cy);
    ctx.textBaseline = "alphabetic";
    ctx.font = FONT(96);
    ctx.textAlign = "left";
    ctx.fillText(s.sign, 300, y);
    ctx.font = FONT(52);
    ctx.fillStyle = INK;
    ctx.textAlign = "right";
    ctx.fillText(`指数 ${s.index}`, W - 180, y);
  });
  ctx.font = FONT(58);
  ctx.fillStyle = INK;
  ctx.textAlign = "center";
  // ">>" 而非 ▶(U+25B6)：该字形同样不在 MaShanZheng cmap，生产环境会豆腐块
  ctx.fillText("完整榜单看视频 >>", W / 2, 1420);
  ctx.font = FONT(44);
  ctx.fillStyle = "rgba(242,234,216,0.55)";
  ctx.fillText("问山", W / 2, H - 90);
  return Buffer.from(canvas.toBuffer("image/png"));
}
