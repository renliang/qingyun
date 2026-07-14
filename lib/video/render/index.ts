import "server-only";
import os from "node:os";
import path from "node:path";
import fs from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { synthesizeVolcano } from "./tts";
import { buildAss } from "./subtitle";
import { buildComposeArgs, classifyClip, selectClips } from "./compose";

/**
 * 原生视频合成编排（2026-07-13 去 MPT 化：不要接口方式，主应用内直接产片）
 *
 * 流程：火山 TTS 逐句合成（零漂移时间轴）→ ASS 字幕 → ffmpeg 单遍合成
 * （素材拼接 + 烧字幕 + 混音）→ 产物写 outPath。
 * 开关 = VOLCANO_TTS_APPID/VOLCANO_TTS_TOKEN 是否配置（替代旧 MPT_API_BASE_URL 语义）。
 * 失败一律 throw，由两条线的编排层（lib/video/generate.ts、lib/xz/generate.ts）
 * 统一 catch 落失败态——本模块不吞错。
 * BGM 文件缺失例外：warn 后无 BGM 继续（沿承 MPT「白名单外静默丢 BGM」的不断更语义，但可观测）。
 */

export interface RenderRequest {
  script: string;
  /** 本容器内可读的素材绝对路径（listMaterials 已改为本地路径口径） */
  materials: string[];
  outPath: string;
  /** 素材洗牌种子（传 date：同日重跑构成一致） */
  seed: string;
  /** volcano:xxx 或裸音色名（DAILY_TTS_VOICE/XZ_TTS_VOICE 沿用 volcano: 前缀格式） */
  voice: string;
  bgmPath?: string;
  bgmVolume?: number;
}

export type RenderFn = (req: RenderRequest) => Promise<void>;

export interface RenderDeps {
  exec?: (cmd: string, args: string[]) => Promise<{ stdout: string }>;
  fetchFn?: typeof fetch;
}

const CLIP_SEC = 4;
const TAIL_SEC = 0.6;
// 2C 机全片单遍编码，单线程让核实测 60s 片约 5-8 分钟；30 分钟兜异常
const FFMPEG_TIMEOUT_MS = 30 * 60_000;

const pExecFile = promisify(execFile);
const defaultExec = async (cmd: string, args: string[]) => {
  const { stdout } = await pExecFile(cmd, args, { timeout: FFMPEG_TIMEOUT_MS, maxBuffer: 32 * 1024 * 1024 });
  return { stdout };
};

/** 视频功能总开关：火山 TTS 凭据未配置（本地 dev/测试天然如此）= 视频线整体关闭 */
export function isRenderConfigured(): boolean {
  return Boolean(process.env.VOLCANO_TTS_APPID && process.env.VOLCANO_TTS_TOKEN);
}

/** 解析 ffmpeg 编码线程数，垃圾值回落 1（同 mpt-client resolveTimeoutMs 的防御口径） */
export function resolveThreads(): number {
  const raw = Number(process.env.VIDEO_FFMPEG_THREADS);
  return Number.isFinite(raw) && raw >= 1 ? Math.floor(raw) : 1;
}

export async function renderVideo(req: RenderRequest, deps: RenderDeps = {}): Promise<void> {
  const appid = process.env.VOLCANO_TTS_APPID ?? "";
  const token = process.env.VOLCANO_TTS_TOKEN ?? "";
  if (!appid || !token) throw new Error("VOLCANO_TTS_APPID/VOLCANO_TTS_TOKEN 未配置");
  if (req.materials.length === 0) throw new Error("renderVideo: 素材为空");

  const exec = deps.exec ?? defaultExec;
  const voiceType = req.voice.startsWith("volcano:") ? req.voice.slice("volcano:".length) : req.voice;

  const t0 = Date.now();
  const tts = await synthesizeVolcano(req.script, {
    appid, token, voiceType,
    // 集群默认 volcano_icl_concurr（豆包大模型音色必需）；env 可覆盖，见 tts.ts DEFAULT_CLUSTER
    cluster: process.env.VOLCANO_TTS_CLUSTER || undefined,
    fetchFn: deps.fetchFn,
  });
  console.info(`[video-render] TTS 完成 sentences=${tts.timings.length} durationMs=${Math.round(tts.durationMs)} ms=${Date.now() - t0}`);

  const workdir = await fs.mkdtemp(path.join(os.tmpdir(), "vid-render-"));
  try {
    const voicePath = path.join(workdir, "voice.wav");
    const assPath = path.join(workdir, "subs.ass");
    await fs.writeFile(voicePath, tts.wav);
    await fs.writeFile(assPath, buildAss(tts.timings), "utf8");

    // BGM 缺失不致命：warn 后无 BGM 出片（不断更优先）
    let bgmPath = req.bgmPath;
    if (bgmPath) {
      try {
        await fs.access(bgmPath);
      } catch {
        console.warn(`[video-render] BGM 文件缺失，无 BGM 出片 bgm=${bgmPath}`);
        bgmPath = undefined;
      }
    }

    const durationSec = tts.durationMs / 1000 + TAIL_SEC;
    const clips = selectClips(req.materials, Math.ceil(durationSec / CLIP_SEC), req.seed).map(classifyClip);

    await fs.mkdir(path.dirname(req.outPath), { recursive: true });
    await exec("ffmpeg", buildComposeArgs({
      clips, voicePath, assPath, outPath: req.outPath,
      durationSec, clipSec: CLIP_SEC,
      bgmPath, bgmVolume: req.bgmVolume,
      threads: resolveThreads(),
    }));
    // 防御：exit 0 但产物缺失（磁盘满等，CLAUDE.md 坑 #19）→ 显式失败，不让上层 rename ENOENT
    await fs.access(req.outPath);
    console.info(`[video-render] 合成完成 out=${req.outPath} clips=${clips.length} ms=${Date.now() - t0}`);
  } catch (e) {
    await fs.rm(req.outPath, { force: true }).catch(() => {});
    throw e;
  } finally {
    await fs.rm(workdir, { recursive: true, force: true }).catch(() => {});
  }
}
