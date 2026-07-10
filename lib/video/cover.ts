import "server-only";
import fs from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

/**
 * 视频封面片头（2026-07-10 用户需求：视频封面统一用小红书封面图）
 *
 * SAU postVideo 无封面参数，快手/视频号默认取首帧当封面 ——
 * 唯一可靠做法是把封面图烧进视频开头 1.5s。
 * 失败永不 throw（返回 false），调用方回落原片；沿承视频线「任何环节失败不阻塞」总原则。
 * ffmpeg/ffprobe 由运行时镜像提供（Dockerfile runner 层 apk add ffmpeg）；
 * 本地 dev 无 ffmpeg 时 exec 抛 ENOENT → false 回落，不影响开发。
 */

export type ExecFn = (cmd: string, args: string[]) => Promise<{ stdout: string }>;

const COVER_DURATION_S = 1.5;
const PAD_COLOR = "0xF5EFE6"; // 与小红书素材底色一致（xhs-images.ts BG）
const EXEC_TIMEOUT_MS = 10 * 60_000; // 2C 机重编码 1 分钟视频约 1-3 分钟，留足余量

const pExecFile = promisify(execFile);
const defaultExec: ExecFn = async (cmd, args) => {
  const { stdout } = await pExecFile(cmd, args, { timeout: EXEC_TIMEOUT_MS, maxBuffer: 16 * 1024 * 1024 });
  return { stdout };
};

export interface ProbeInfo {
  width: number;
  height: number;
  /** ffprobe 原样字符串（如 "30/1"），直接塞进 fps= 滤镜，避免浮点转换损失 */
  rFrameRate: string;
  sampleRate: number;
  channels: number;
}

/** ffprobe -show_streams -of json 的输出 → 主片参数；解析不出返回 null */
export function parseProbeJson(stdout: string): ProbeInfo | null {
  try {
    const parsed = JSON.parse(stdout) as {
      streams?: Array<{
        codec_type?: string; width?: number; height?: number;
        r_frame_rate?: string; sample_rate?: string; channels?: number;
      }>;
    };
    const v = parsed.streams?.find((s) => s.codec_type === "video");
    const a = parsed.streams?.find((s) => s.codec_type === "audio");
    if (!v?.width || !v.height || !v.r_frame_rate || !a?.sample_rate || !a.channels) return null;
    return {
      width: v.width, height: v.height, rFrameRate: v.r_frame_rate,
      sampleRate: Number(a.sample_rate), channels: a.channels,
    };
  } catch {
    return null;
  }
}

/** 纯函数：拼 ffmpeg 参数（封面缩放居中补米色边 → 静音片头 → 与主片 concat 重编码） */
export function buildPrependArgs(opts: {
  coverPath: string; videoPath: string; outPath: string; info: ProbeInfo;
}): string[] {
  const { width: w, height: h, rFrameRate, sampleRate, channels } = opts.info;
  const layout = channels === 1 ? "mono" : "stereo";
  const filter = [
    `[0:v]scale=${w}:${h}:force_original_aspect_ratio=decrease,` +
      `pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2:color=${PAD_COLOR},setsar=1,fps=${rFrameRate},format=yuv420p[iv]`,
    `[1:v]setsar=1[mv]`,
    `[iv][2:a][mv][1:a]concat=n=2:v=1:a=1[v][a]`,
  ].join(";");
  return [
    "-y",
    "-loop", "1", "-t", String(COVER_DURATION_S), "-i", opts.coverPath,
    "-i", opts.videoPath,
    "-f", "lavfi", "-t", String(COVER_DURATION_S),
    "-i", `anullsrc=channel_layout=${layout}:sample_rate=${sampleRate}`,
    "-filter_complex", filter,
    "-map", "[v]", "-map", "[a]",
    "-c:v", "libx264", "-preset", "veryfast", "-crf", "20",
    "-c:a", "aac", "-b:a", "128k",
    "-movflags", "+faststart",
    // outPath 是 *.cover.tmp（无 .mp4 后缀），ffmpeg 推断不出封装格式，必须显式 -f
    "-f", "mp4",
    opts.outPath,
  ];
}

/** 把封面图烧进视频开头；成功产物落 outPath 并返回 true，任何失败返回 false */
export async function prependCover(opts: {
  videoPath: string; coverPath: string; outPath: string; exec?: ExecFn;
}): Promise<boolean> {
  const exec = opts.exec ?? defaultExec;
  try {
    await fs.access(opts.coverPath);
  } catch {
    console.info(`[mp-video] 封面图不存在，跳过片头 cover=${opts.coverPath}`);
    return false;
  }
  try {
    const probe = await exec("ffprobe", [
      "-v", "error", "-show_streams", "-of", "json", opts.videoPath,
    ]);
    const info = parseProbeJson(probe.stdout);
    if (!info) {
      console.error(`[mp-video] ffprobe 解析失败，回落原片 video=${opts.videoPath}`);
      return false;
    }
    await exec("ffmpeg", buildPrependArgs({ ...opts, info }));
    // 防御：exit 0 但产物缺失（磁盘满等）→ false，避免上层 rename ENOENT 毁掉整次生成
    await fs.access(opts.outPath);
    return true;
  } catch (e) {
    console.error(`[mp-video] 封面片头合成失败，回落原片 video=${opts.videoPath}`, e);
    await fs.rm(opts.outPath, { force: true }).catch(() => {});
    return false;
  }
}
