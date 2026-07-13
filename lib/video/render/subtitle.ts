import type { SentenceTiming } from "./tts";

/**
 * 逐句时间轴 → ASS 字幕（原生视频管线，烧录用）
 *
 * 样式对齐 MPT 时代的最终形态（mpt-client 曾固化的 payload，2026-07-13 平移）：
 * 白字 + 黑描边 1.5、无背景块、字号 56（PlayResY=1920 下 ≈ 像素值）、
 * 距顶 70%（2026-07-10 修：bottom 贴底被快手/小红书底部 UI 盖住）。
 * 字体默认 Noto Sans CJK SC——生产镜像 apk font-noto-cjk 提供；
 * 本地无此字体时 libass 走 fontconfig 回退，不影响开发。
 * 长句依赖 libass WrapStyle=0 智能换行（CJK 允许字间断行）。
 */

export interface AssOpts {
  playResX?: number;
  playResY?: number;
  fontName?: string;
  fontSize?: number;
  /** 字幕距顶比例（Alignment=8 顶部居中 + MarginV），默认 0.70 */
  topRatio?: number;
  outline?: number;
}

/** ASS 时间格式 H:MM:SS.CC（厘秒） */
export function assTime(ms: number): string {
  const total = Math.max(0, Math.round(ms / 10)); // 厘秒
  const cc = total % 100;
  const s = Math.floor(total / 100) % 60;
  const m = Math.floor(total / 6000) % 60;
  const h = Math.floor(total / 360000);
  const p2 = (n: number) => String(n).padStart(2, "0");
  return `${h}:${p2(m)}:${p2(s)}.${p2(cc)}`;
}

/** ASS 文本净化：先整段移除 override block `{...}`（含内容，防 tag 内容泄漏进字幕），
 * 再剔除残留的孤立花括号/反斜杠转义头；换行折成空格 */
function sanitize(text: string): string {
  return text
    .replace(/\{[^}]*\}/g, "")
    .replace(/[{}\\]/g, "")
    .replace(/\r?\n/g, " ")
    .trim();
}

export function buildAss(timings: SentenceTiming[], opts: AssOpts = {}): string {
  const resX = opts.playResX ?? 1080;
  const resY = opts.playResY ?? 1920;
  const font = opts.fontName ?? "Noto Sans CJK SC";
  const size = opts.fontSize ?? 56;
  const outline = opts.outline ?? 1.5;
  const marginV = Math.round(resY * (opts.topRatio ?? 0.7));

  const header = [
    "[Script Info]",
    "ScriptType: v4.00+",
    `PlayResX: ${resX}`,
    `PlayResY: ${resY}`,
    "WrapStyle: 0",
    "ScaledBorderAndShadow: yes",
    "",
    "[V4+ Styles]",
    "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
    // Alignment=8 顶部居中；MarginV=距顶像素；PrimaryColour 白、OutlineColour 黑
    `Style: Default,${font},${size},&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,${outline},0,8,60,60,${marginV},1`,
    "",
    "[Events]",
    "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
  ];

  const events = timings
    .map((t) => ({ ...t, text: sanitize(t.text) }))
    .filter((t) => t.text)
    .map((t) => `Dialogue: 0,${assTime(t.startMs)},${assTime(t.endMs)},Default,,0,0,0,,${t.text}`);

  return [...header, ...events, ""].join("\n");
}
