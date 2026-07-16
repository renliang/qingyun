/**
 * ffmpeg 单遍合成参数构造（原生视频管线，纯函数——测试直接断言 args）
 *
 * 一条 ffmpeg 命令完成 MPT 时代多遍 moviepy 干的活：
 * 素材缩放裁剪 1080×1920 → 竖屏 4s 片段拼接 → 烧 ASS 字幕 → 口播 + BGM 混音。
 * 视频素材 -stream_loop -1 + 输入侧 -t 兜短片（不足 4s 的素材循环补满）；
 * 图片素材 zoompan 慢推运镜（Ken Burns，替代 MPT 的 .jpg.mp4 运镜缓存）。
 * 素材选择用日期种子洗牌：同日重跑产物构成一致，便于对账。
 */

export interface ClipInput {
  path: string;
  kind: "video" | "image";
}

export interface ComposeOpts {
  clips: ClipInput[];
  voicePath: string;
  assPath: string;
  outPath: string;
  /** 最终成片时长（秒）= 口播时长 + 尾垫 */
  durationSec: number;
  clipSec?: number;
  bgmPath?: string;
  bgmVolume?: number;
  /** libass 额外字体目录（系统 fontconfig 已含 Noto 时不需要） */
  fontsDir?: string;
  /** 2C 生产机与 C 端同机，默认单线程编码让出一个核 */
  threads?: number;
}

const W = 1080;
const H = 1920;
const FPS = 30;
/** 正方形/非竖屏图片素材：前景缩到占满宽度（FG 见方）居中，上下露放大模糊的同图背景填满 9:16，
 *  主体不裁、无黑边。前景 zoompan 上采样 FG_KB 见方避免推镜糊（同旧逻辑）。 */
const FG = 1080;
const FG_KB = 1620;

const IMAGE_EXTS = [".jpg", ".jpeg", ".png"];

export function classifyClip(p: string): ClipInput {
  const lower = p.toLowerCase();
  return { path: p, kind: IMAGE_EXTS.some((x) => lower.endsWith(x)) ? "image" : "video" };
}

/* ---------- 日期种子确定性洗牌 ---------- */

function fnv1a(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

function mulberry32(seed: number): () => number {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 种子洗牌后取前 count 个；素材不足时整轮循环补齐（相邻不重复由洗牌保证不了，够用即可） */
export function selectClips(materials: string[], count: number, seed: string): string[] {
  if (materials.length === 0) throw new Error("selectClips: 素材为空");
  const rand = mulberry32(fnv1a(seed));
  const pool = [...materials];
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  const out: string[] = [];
  for (let i = 0; i < count; i++) out.push(pool[i % pool.length]);
  return out;
}

/* ---------- filter 路径转义 ---------- */

/**
 * filtergraph 值内用单引号包住即可保护 `:,;[]`；路径统一正斜杠。
 * 单引号本身在 tmp 路径中不会出现，出现即快速失败（转义链路太脆，不硬扛）。
 */
export function filterPath(p: string): string {
  const posix = p.replace(/\\/g, "/");
  if (posix.includes("'")) throw new Error(`filter 路径含单引号不支持: ${p}`);
  return `'${posix}'`;
}

/* ---------- 主参数构造 ---------- */

export function buildComposeArgs(o: ComposeOpts): string[] {
  const clipSec = o.clipSec ?? 4;
  const n = o.clips.length;
  if (n === 0) throw new Error("buildComposeArgs: clips 为空");

  const args: string[] = ["-y", "-hide_banner", "-loglevel", "error", "-nostdin"];

  for (const clip of o.clips) {
    if (clip.kind === "image") {
      args.push("-loop", "1", "-framerate", String(FPS), "-t", String(clipSec), "-i", clip.path);
    } else {
      // -stream_loop -1 + 输入侧 -t：短于 clipSec 的素材循环补满，恰好读够即止
      args.push("-stream_loop", "-1", "-t", String(clipSec), "-i", clip.path);
    }
  }
  const voiceIdx = n;
  args.push("-i", o.voicePath);
  const bgmIdx = n + 1;
  if (o.bgmPath) args.push("-stream_loop", "-1", "-i", o.bgmPath);

  const chains: string[] = [];
  o.clips.forEach((clip, k) => {
    if (clip.kind === "image") {
      // 模糊背景填充：正方形/非竖屏图不裁主体——前景缩到占满宽度居中（zoompan 慢推运镜），
      // 背景用同图放大裁满 9:16 再 boxblur，上下露背景。split 复制输入两路，overlay 居中合成。
      chains.push(
        `[${k}:v]split=2[bg${k}][fg${k}];` +
          `[bg${k}]scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},boxblur=20:2,setsar=1[bb${k}];` +
          `[fg${k}]scale=${FG_KB}:${FG_KB}:force_original_aspect_ratio=increase,crop=${FG_KB}:${FG_KB},` +
          `zoompan=z='min(1+0.0008*on,1.12)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=1:s=${FG}x${FG}:fps=${FPS},setsar=1[ff${k}];` +
          `[bb${k}][ff${k}]overlay=(W-w)/2:(H-h)/2,format=yuv420p[c${k}]`,
      );
    } else {
      chains.push(
        `[${k}:v]scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},fps=${FPS},setsar=1,format=yuv420p[c${k}]`,
      );
    }
  });
  chains.push(`${o.clips.map((_, k) => `[c${k}]`).join("")}concat=n=${n}:v=1:a=0[body]`);
  const fontsDir = o.fontsDir ? `:fontsdir=${filterPath(o.fontsDir)}` : "";
  chains.push(`[body]ass=filename=${filterPath(o.assPath)}${fontsDir}[vout]`);

  // 口播垫 0.6s 尾（amix duration=first 以此为准），BGM 无限循环被截断
  chains.push(`[${voiceIdx}:a]apad=pad_dur=0.6[va]`);
  if (o.bgmPath) {
    chains.push(`[${bgmIdx}:a]volume=${o.bgmVolume ?? 0.2}[ba]`);
    chains.push(`[va][ba]amix=inputs=2:duration=first:dropout_transition=0:normalize=0[aout]`);
  }
  const audioLabel = o.bgmPath ? "[aout]" : "[va]";

  args.push(
    "-filter_complex", chains.join(";"),
    "-map", "[vout]", "-map", audioLabel,
    "-t", o.durationSec.toFixed(3),
    "-c:v", "libx264", "-preset", "veryfast", "-crf", "23",
    "-c:a", "aac", "-b:a", "128k", "-ar", "44100",
    "-threads", String(o.threads ?? 1),
    "-movflags", "+faststart",
    // outPath 可能是 *.mp4.tmp（无 .mp4 后缀），ffmpeg 推断不出封装格式，必须显式 -f（同 cover.ts）
    "-f", "mp4",
    o.outPath,
  );
  return args;
}
