import "server-only";
import fs from "node:fs/promises";

/**
 * MoneyPrinterTurbo HTTP 客户端（spec daily-video-p2 §4.3）
 *
 * payload 固化 P1 样片验证过的整套参数（新素材男声版）。
 * 完成判定 = data.videos 非空；失败 = state === -1；超时默认 40 分钟
 * （P1 实测 52s 片约 11 分钟，3 倍余量）。
 * 产物路径模式自己拼（config endpoint="" 时响应里的 URL host 在容器网络不可达）。
 */

export interface MptClientOpts {
  fetchFn?: typeof fetch;
  pollIntervalMs?: number;
  timeoutMs?: number;
}

export interface MptClient {
  submit(script: string, subject: string, materials: string[]): Promise<string>;
  poll(taskId: string): Promise<void>;
  download(taskId: string, destAbsPath: string): Promise<void>;
}

const REQUEST_TIMEOUT_MS = 60_000;
const DOWNLOAD_TIMEOUT_MS = 10 * 60_000;
const DEFAULT_POLL_INTERVAL_MS = 30_000;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function fetchWithTimeout(fetchFn: typeof fetch, url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  try {
    return await fetchFn(url, { ...init, signal: ac.signal });
  } finally {
    clearTimeout(timer);
  }
}

export function createMptClient(baseUrl: string, opts: MptClientOpts = {}): MptClient {
  const fetchFn = opts.fetchFn ?? fetch;
  const interval = opts.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
  const timeout = opts.timeoutMs ?? Number(process.env.MPT_TIMEOUT_MS ?? 40 * 60_000);

  return {
    async submit(script, subject, materials) {
      const payload = {
        video_subject: subject,
        video_script: script,
        video_aspect: "9:16",
        video_concat_mode: "random",
        video_clip_duration: 4,
        video_source: "local",
        video_materials: materials.map((url) => ({ provider: "local", url, duration: 0 })),
        voice_name: "zh-CN-YunxiNeural-Male",
        voice_rate: 1.0,
        bgm_type: "random",
        bgm_volume: 0.2,
        subtitle_enabled: true,
        subtitle_position: "bottom",
        font_size: 60,
        n_threads: 2,
        video_count: 1,
      };
      const resp = await fetchWithTimeout(fetchFn, `${baseUrl}/api/v1/videos`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      }, REQUEST_TIMEOUT_MS);
      if (!resp.ok) throw new Error(`MPT submit HTTP ${resp.status}`);
      const data = (await resp.json()) as { data?: { task_id?: string } };
      const taskId = data.data?.task_id;
      if (!taskId) throw new Error("MPT submit 响应缺 task_id");
      return taskId;
    },

    async poll(taskId) {
      const deadline = Date.now() + timeout;
      for (;;) {
        const resp = await fetchWithTimeout(fetchFn, `${baseUrl}/api/v1/tasks/${taskId}`, {}, REQUEST_TIMEOUT_MS);
        if (resp.ok) {
          // clone 而非直接 resp.json()：轮询同一 URL 多次，某些 fetch 实现/测试 mock 会复用同一
          // Response 实例，body 只能读一次；clone() 不消费原始 body，可安全重复轮询。
          const body = (await resp.clone().json()) as { data?: { state?: number; videos?: string[] } };
          if (body.data?.videos?.length) return;
          if (body.data?.state === -1) throw new Error(`MPT 任务失败 taskId=${taskId}`);
        }
        // 单次查询非 200 不立刻判死（MPT 合成高峰偶发超时），交给总超时兜底
        if (Date.now() >= deadline) throw new Error(`MPT 任务超时 taskId=${taskId}（>${timeout}ms）`);
        await sleep(interval);
      }
    },

    async download(taskId, destAbsPath) {
      const resp = await fetchWithTimeout(fetchFn, `${baseUrl}/tasks/${taskId}/final-1.mp4`, {}, DOWNLOAD_TIMEOUT_MS);
      if (!resp.ok) throw new Error(`MPT download HTTP ${resp.status} taskId=${taskId}`);
      const buf = Buffer.from(await resp.arrayBuffer());
      await fs.writeFile(destAbsPath, buf);
    },
  };
}
