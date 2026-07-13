import "server-only";
import path from "node:path";
import fs from "node:fs";
import { createCanvas, GlobalFonts } from "@napi-rs/canvas";

/** 星座反应梗封面卡（星座第二条视频线，2026-07-14）。画布口径照抄 cover-image.ts
 * （字体注册/尺寸/夜蓝金字），主体改为「十二星座遇到【场景】的反应」；沿承「各文件复制实现」约定。 */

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
      console.warn(`[xz-react-cover] 字体注册失败，中文将渲染为豆腐块: ${err instanceof Error ? err.message : String(err)}`);
    }
  } else {
    console.warn(`[xz-react-cover] 字体文件缺失 ${p}，中文将渲染为豆腐块`);
  }
  fontRegistered = true;
}
const W = 1242,
  H = 1656;
const BG = "#1b2340",
  INK = "#f2ead8",
  GOLD = "#d9b96c";
const FONT = (px: number) => `${px}px "${FONT_FAMILY}", "PingFang SC", "Noto Sans CJK SC", serif`;

export async function renderReactCover(input: { date: string; topic: string }): Promise<Buffer> {
  ensureFont();
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = BG;
  ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = "rgba(217,185,108,0.5)";
  ctx.lineWidth = 3;
  ctx.strokeRect(40, 40, W - 80, H - 80);

  ctx.textAlign = "center";
  ctx.fillStyle = INK;
  ctx.font = FONT(96);
  ctx.fillText("十二星座遇到", W / 2, 520);

  // 场景词高亮金色、大字；超 8 字收字号防溢出边框
  ctx.font = FONT(input.topic.length > 8 ? 88 : 120);
  ctx.fillStyle = GOLD;
  ctx.fillText(`「${input.topic}」`, W / 2, 700);

  ctx.font = FONT(88);
  ctx.fillStyle = INK;
  ctx.fillText("的反应", W / 2, 860);

  ctx.font = FONT(58);
  ctx.fillStyle = INK;
  // ">>" 而非 ▶(U+25B6)：该字形不在 MaShanZheng cmap，生产环境会豆腐块（同 cover-image.ts）
  ctx.fillText("对号入座 看视频 >>", W / 2, 1160);

  ctx.font = FONT(44);
  ctx.fillStyle = "rgba(242,234,216,0.55)";
  ctx.fillText(input.date.replaceAll("-", "."), W / 2, 1300);
  ctx.fillText("问山", W / 2, H - 90);
  return Buffer.from(canvas.toBuffer("image/png"));
}
