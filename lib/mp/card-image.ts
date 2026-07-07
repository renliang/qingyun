import "server-only";
import path from "node:path";
import fs from "node:fs";
import { createCanvas, loadImage, GlobalFonts } from "@napi-rs/canvas";
import QRCode from "qrcode";

export interface MpCardInput {
  date: string;
  ganzhi: string;
  colorName: string;
  colorHex: string;
  direction: string;
  luckyNumber: number;
  hourLabel: string;
  shareUrl: string;
}

// 字体注册 + fallback stack 照抄 lib/canvas/slip-render.ts（该文件未导出这些内部
// 函数，故复制实现到本文件；两图风格独立演化，勿改动 slip-render.ts）。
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

/**
 * 900×500 横版日运卡：日期干支 / 幸运三属性 / 右侧 QR + CTA（spec §2 ③）
 *
 * 供公众号文章配图（人工上传到编辑器）。风格延续 slip-render.ts（米色底
 * #F5EFE6、紫墨字 #3a2a4a、描边框），布局独立演化。
 *
 * 坑（来自 slip-render 的历史教训）：Ma Shan Zheng 字体没有 `·`(U+00B7) 字形，
 * 容器内无系统兜底字体时会渲染成方块 —— 本实现文本里不用 `·`，如需分隔视觉
 * 用画圆（见 slip-render.ts 的 drawDot），不要为美观加分隔点字符。
 *
 * 防御 M0.8：返回 PNG 必须 > 30KB（字形真的写进去了，不是只剩背景）。
 */
export async function renderMpCardToBuffer(input: MpCardInput): Promise<Buffer> {
  ensureFont();
  const W = 900;
  const H = 500;
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext("2d");

  ctx.fillStyle = "#F5EFE6";
  ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = "rgba(160, 130, 195, 0.5)";
  ctx.lineWidth = 2;
  ctx.strokeRect(24, 24, W - 48, H - 48);

  ctx.fillStyle = "#3a2a4a";
  ctx.textAlign = "left";
  ctx.font = `52px ${FONT_FALLBACK_STACK}`;
  ctx.fillText(`${input.ganzhi}日`, 64, 120);
  ctx.font = `26px ${FONT_FALLBACK_STACK}`;
  ctx.fillStyle = "rgba(160, 130, 195, 0.95)";
  ctx.fillText(input.date, 64, 165);

  // 幸运色块 + 三行属性
  ctx.fillStyle = input.colorHex;
  ctx.beginPath();
  ctx.arc(80, 240, 14, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#3a2a4a";
  ctx.font = `30px ${FONT_FALLBACK_STACK}`;
  ctx.fillText(`幸运色  ${input.colorName}`, 110, 251);
  ctx.fillText(`幸运数字  ${input.luckyNumber}    吉方  ${input.direction}`, 64, 320);
  ctx.fillText(`吉时  ${input.hourLabel}`, 64, 385);

  // 右侧 QR + CTA
  const qrDataUrl = await QRCode.toDataURL(input.shareUrl, { width: 180, margin: 1 });
  const qrImg = await loadImage(qrDataUrl);
  ctx.drawImage(qrImg, W - 250, H - 280, 180, 180);
  ctx.font = `22px ${FONT_FALLBACK_STACK}`;
  ctx.fillStyle = "rgba(160, 130, 195, 0.95)";
  ctx.textAlign = "center";
  ctx.fillText("扫码测今日运势", W - 160, H - 70);

  return Buffer.from(canvas.toBuffer("image/png"));
}

export type XhsCardInput = Omit<MpCardInput, "shareUrl">;

/**
 * 1242×1656（3:4）小红书竖图：同风格放大排版，无 QR，底部文字水印（spec §9）。
 * 不烧 QR —— 小红书审核对外链/二维码敏感，导流靠主页简介 + 图上文字水印。
 *
 * 坑同 renderMpCardToBuffer：Ma Shan Zheng 无 `·`(U+00B7) 字形，容器内无兜底
 * 字体时会渲成方块 —— 本实现用全角竖线 `｜` 分隔，不用 `·`。
 */
export async function renderXhsCardToBuffer(input: XhsCardInput): Promise<Buffer> {
  ensureFont();
  const W = 1242, H = 1656;
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext("2d");

  ctx.fillStyle = "#F5EFE6";
  ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = "rgba(160, 130, 195, 0.5)";
  ctx.lineWidth = 3;
  ctx.strokeRect(48, 48, W - 96, H - 96);

  ctx.textAlign = "center";
  ctx.fillStyle = "rgba(160, 130, 195, 0.95)";
  ctx.font = `44px ${FONT_FALLBACK_STACK}`;
  ctx.fillText(input.date, W / 2, 220);
  ctx.fillStyle = "#3a2a4a";
  ctx.font = `120px ${FONT_FALLBACK_STACK}`;
  ctx.fillText(`${input.ganzhi}日`, W / 2, 420);

  // 幸运色大圆 + 属性三行
  ctx.fillStyle = input.colorHex;
  ctx.beginPath();
  ctx.arc(W / 2, 640, 56, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#3a2a4a";
  ctx.font = `56px ${FONT_FALLBACK_STACK}`;
  ctx.fillText(`幸运色 ${input.colorName}`, W / 2, 800);
  ctx.fillText(`幸运数字 ${input.luckyNumber} ｜ 吉方 ${input.direction}`, W / 2, 900);
  ctx.fillText(`吉时 ${input.hourLabel}`, W / 2, 1000);

  ctx.font = `40px ${FONT_FALLBACK_STACK}`;
  ctx.fillStyle = "rgba(160, 130, 195, 0.95)";
  ctx.fillText("每日一签，测你的今日运势", W / 2, 1440);
  ctx.font = `34px ${FONT_FALLBACK_STACK}`;
  ctx.fillText("问山｜140.143.168.131:3100", W / 2, 1540);

  return canvas.toBuffer("image/png");
}
