import "server-only";
import { randomUUID } from "node:crypto";
import { splitSentences } from "./split";
import { parseWavPcm, buildWav } from "./wav";

/**
 * 火山 openspeech /api/v1/tts 逐句合成（原生视频管线，2026-07-13 去 MPT 化）
 *
 * 移植 ops/mpt-patches/voice.py 的 volcano_tts：v1 接口不返回字级时间戳
 * （with_timestamp/extra_param 均实测无效），整段合成 + 字符比例估时会字幕漂移。
 * 逐句合成 + PCM 样本数计时零累计误差；分句与字幕（subtitle.ts）同源 splitSentences。
 * ⚠️ 无 edge 回落（MPT 时代的回落链已随接口方式一起废弃）：任一句两次重试仍失败
 * 即整体 throw，由编排层（generate.ts catch-all）落失败态、钉钉 ✗ 可见。
 * token 是语音控制台「服务接口认证信息」的 Access Token（n_iES… 形），
 * 不是方舟 ARK 的 UUID 形 API Key——填错报 401 "load grant: requested grant not found"。
 */

export interface SentenceTiming {
  text: string;
  startMs: number;
  endMs: number;
}

export interface VolcanoTtsOpts {
  appid: string;
  token: string;
  /** 裸音色名（不带 volcano: 前缀），如 zh_male_wennuanahu_uranus_bigtts */
  voiceType: string;
  /**
   * 火山 TTS 集群。豆包大模型音色（`*_uranus_bigtts`）必须用 `volcano_icl_concurr`，
   * 不是老 TTS 的 `volcano_tts`——用错报 code=3001 invalid request（2026-07-14 线上踩坑，
   * MPT config.toml `[app.volcano_tts] cluster` 就是 volcano_icl_concurr）。默认对齐大模型音色。
   */
  cluster?: string;
  speedRatio?: number;
  fetchFn?: typeof fetch;
}

/** 豆包大模型音色的默认集群（见 VolcanoTtsOpts.cluster 注释） */
const DEFAULT_CLUSTER = "volcano_icl_concurr";

export interface TtsOutput {
  wav: Buffer;
  timings: SentenceTiming[];
  durationMs: number;
}

const TTS_ENDPOINT = "https://openspeech.bytedance.com/api/v1/tts";
const REQUEST_TIMEOUT_MS = 120_000;
const ATTEMPTS_PER_SENTENCE = 2;

interface PcmChunk {
  pcm: Buffer;
  sampleRate: number;
  channels: number;
  bitsPerSample: number;
}

async function fetchWithTimeout(fetchFn: typeof fetch, url: string, init: RequestInit): Promise<Response> {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), REQUEST_TIMEOUT_MS);
  try {
    return await fetchFn(url, { ...init, signal: ac.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function synthesizeSentence(sentence: string, opts: VolcanoTtsOpts): Promise<PcmChunk> {
  const fetchFn = opts.fetchFn ?? fetch;
  let lastErr = "";
  for (let attempt = 1; attempt <= ATTEMPTS_PER_SENTENCE; attempt++) {
    try {
      const resp = await fetchWithTimeout(fetchFn, TTS_ENDPOINT, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          // 分号不是笔误：火山 v1 鉴权头就是 "Bearer;{token}" 形
          authorization: `Bearer;${opts.token}`,
        },
        body: JSON.stringify({
          app: { appid: opts.appid, token: opts.token, cluster: opts.cluster ?? DEFAULT_CLUSTER },
          user: { uid: "wenshan" },
          audio: {
            voice_type: opts.voiceType,
            encoding: "wav",
            speed_ratio: opts.speedRatio ?? 1.0,
          },
          request: {
            reqid: randomUUID(),
            text: sentence,
            text_type: "plain",
            operation: "query",
          },
        }),
      });
      const data = (await resp.json()) as { code?: number; message?: string; data?: string };
      if (data.code !== 3000 || !data.data) {
        lastErr = `code=${data.code} msg=${data.message}`;
        console.error(`[video-tts] volcano 单句失败（try ${attempt}）: ${lastErr}`);
        continue;
      }
      const parsed = parseWavPcm(Buffer.from(data.data, "base64"));
      if (!parsed) {
        lastErr = "wav parse failed";
        console.error(`[video-tts] volcano wav 解析失败（try ${attempt}）`);
        continue;
      }
      return parsed;
    } catch (err: unknown) {
      lastErr = err instanceof Error ? err.message : String(err);
      console.error(`[video-tts] volcano 单句异常（try ${attempt}）: ${lastErr}`);
    }
  }
  throw new Error(`volcano TTS 单句合成失败（${ATTEMPTS_PER_SENTENCE} 次重试后）: ${sentence.slice(0, 30)} — ${lastErr}`);
}

/** 逐句合成整篇口播稿：拼一份完整 WAV + 逐句精确时间轴（毫秒，含小数不取整） */
export async function synthesizeVolcano(script: string, opts: VolcanoTtsOpts): Promise<TtsOutput> {
  const sentences = splitSentences(script);
  if (sentences.length === 0) throw new Error("口播稿分句后为空");

  const chunks: PcmChunk[] = [];
  for (const sentence of sentences) {
    const chunk = await synthesizeSentence(sentence, opts);
    const first = chunks[0];
    if (first && (first.sampleRate !== chunk.sampleRate || first.channels !== chunk.channels || first.bitsPerSample !== chunk.bitsPerSample)) {
      throw new Error(`volcano TTS wav 格式不一致: ${first.sampleRate}/${first.channels}/${first.bitsPerSample} vs ${chunk.sampleRate}/${chunk.channels}/${chunk.bitsPerSample}`);
    }
    chunks.push(chunk);
  }

  const { sampleRate, channels, bitsPerSample } = chunks[0];
  const byteRate = (sampleRate * channels * bitsPerSample) / 8;
  const timings: SentenceTiming[] = [];
  let current = 0;
  for (let i = 0; i < sentences.length; i++) {
    const end = current + (chunks[i].pcm.length * 1000) / byteRate;
    timings.push({ text: sentences[i], startMs: current, endMs: end });
    current = end;
  }

  return {
    wav: buildWav(Buffer.concat(chunks.map((c) => c.pcm)), sampleRate, channels, bitsPerSample),
    timings,
    durationMs: current,
  };
}
