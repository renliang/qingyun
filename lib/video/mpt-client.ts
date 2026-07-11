import "server-only";
import fs from "node:fs/promises";

/**
 * MoneyPrinterTurbo HTTP 客户端（spec daily-video-p2 §4.3）
 *
 * payload 固化 P1 样片验证过的整套参数（新素材男声版）。
 * 完成判定 = data.videos 非空；失败 = state === -1；超时默认 40 分钟
 * （P1 实测 52s 片约 11 分钟，3 倍余量）。
 * 产物路径模式自己拼（config endpoint="" 时响应里的 URL host 在容器网络不可达）。
 * 轮询单轮 fetch 失败（网络错误/单请求超时）不打死循环，warn 后重试，由总超时兜底。
 */

export interface MptClientOpts {
  fetchFn?: typeof fetch;
  pollIntervalMs?: number;
  timeoutMs?: number;
}

/**
 * submit() 可选覆盖项（星座线用，日运线不传 = 行为不变）。
 * bgm_type 上游（MPT app/models/schema.py:94；bgm_file 在 95 行，容器内实核对过）
 * 是无枚举校验的 Optional[str]，get_bgm_file()（app/services/video.py:499-522）
 * 只判断 `if not bgm_type` 是否为空，非空即透传给下面的
 * `if bgm_file: ... return resolved_bgm_file` 分支——
 * 因此 "custom" 不是上游强制字面量，只是本客户端选用的自解释值，
 * 语义等价于"非 random"，配合 bgm_file 一起传即可命中自定义 BGM 分支。
 *
 * ⚠️ bgmFile 白名单：路径必须位于容器内 `resource/songs/` 目录下（含挂载进去的子目录）。
 * 目录外路径上游会**静默丢 BGM**——get_bgm_file 里 _resolve_bgm_file_path 拒绝后
 * return ""，只打容器日志 warning，本客户端无感知（提交/轮询照常成功，产物只是没 BGM）。
 */
export interface MptSubmitOpts {
  voiceName?: string;
  bgmFile?: string;
  bgmVolume?: number;
}

export interface MptClient {
  submit(script: string, subject: string, materials: string[], opts?: MptSubmitOpts): Promise<string>;
  poll(taskId: string): Promise<void>;
  download(taskId: string, destAbsPath: string): Promise<void>;
}

const REQUEST_TIMEOUT_MS = 60_000;
const DOWNLOAD_TIMEOUT_MS = 10 * 60_000;
const DEFAULT_POLL_INTERVAL_MS = 30_000;
const DEFAULT_TIMEOUT_MS = 40 * 60_000;
const ERROR_BODY_SNIPPET_LEN = 200;

/**
 * 解析 MPT_TIMEOUT_MS，垃圾值/非正数一律回落默认 40 分钟。
 * 防御 .env.prod 手滑（CLAUDE.md 坑 #8/#9）：非数字（如 "40m"）Number() 得 NaN，
 * poll 里 Date.now() >= NaN 恒 false → 任务挂死时轮询永不超时、inFlight 永久卡住；
 * 空串 Number("") 得 0 → 首轮即判超时。
 */
export function resolveTimeoutMs(): number {
  const raw = Number(process.env.MPT_TIMEOUT_MS);
  return Number.isFinite(raw) && raw > 0 ? raw : DEFAULT_TIMEOUT_MS;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const errMsg = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/** 读响应 body 前 N 字符做错误诊断（读失败时不掩盖原始 HTTP 错误） */
async function bodySnippet(resp: Response): Promise<string> {
  try {
    return (await resp.text()).slice(0, ERROR_BODY_SNIPPET_LEN);
  } catch {
    return "";
  }
}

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
  const timeout = opts.timeoutMs ?? resolveTimeoutMs();

  return {
    async submit(script, subject, materials, submitOpts = {}) {
      const payload = {
        video_subject: subject,
        video_script: script,
        video_aspect: "9:16", // 2026-07-09 转回竖屏：小红书/视频号 feed 竖屏优先（spec xhs-growth-pivot §1③）
        video_concat_mode: "random",
        video_clip_duration: 4,
        video_source: "local",
        video_materials: materials.map((url) => ({ provider: "local", url, duration: 0 })),
        voice_name: submitOpts.voiceName ?? "zh-CN-YunxiNeural-Male",
        voice_rate: 1.0,
        bgm_type: submitOpts.bgmFile ? "custom" : "random",
        ...(submitOpts.bgmFile ? { bgm_file: submitOpts.bgmFile } : {}),
        bgm_volume: submitOpts.bgmVolume ?? 0.2,
        subtitle_enabled: true,
        // 2026-07-10 用户反馈：bottom 贴底被快手/小红书的文案 UI 层盖住；
        // custom=距顶 70% 是竖屏平台安全区（MPT: y=(H-字幕高)*70%）
        subtitle_position: "custom",
        custom_position: 70,
        // 白字+黑描边、无背景块（2026-07-08 用户要求去掉黑底）
        text_fore_color: "#FFFFFF",
        text_background_color: false,
        stroke_color: "#000000",
        stroke_width: 1.5,
        font_size: 56,
        n_threads: 2,
        video_count: 1,
      };
      const resp = await fetchWithTimeout(fetchFn, `${baseUrl}/api/v1/videos`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      }, REQUEST_TIMEOUT_MS);
      if (!resp.ok) throw new Error(`MPT submit HTTP ${resp.status}: ${await bodySnippet(resp)}`);
      const data = (await resp.json()) as { data?: { task_id?: string } };
      const taskId = data.data?.task_id;
      if (!taskId) throw new Error("MPT submit 响应缺 task_id");
      return taskId;
    },

    async poll(taskId) {
      const deadline = Date.now() + timeout;
      let lastState: number | undefined;
      let lastStatus: number | undefined;
      for (;;) {
        let taskFailed = false;
        try {
          const resp = await fetchWithTimeout(fetchFn, `${baseUrl}/api/v1/tasks/${taskId}`, {}, REQUEST_TIMEOUT_MS);
          lastStatus = resp.status;
          if (resp.ok) {
            const body = (await resp.json()) as { data?: { state?: number; videos?: string[] } };
            lastState = body.data?.state;
            if (body.data?.videos?.length) return;
            if (body.data?.state === -1) taskFailed = true;
          } else {
            // 单次查询非 200 不立刻判死（MPT 合成高峰偶发超时），交给总超时兜底
            console.warn(`[mpt-client] poll 非 200 taskId=${taskId} status=${resp.status}`);
          }
        } catch (err: unknown) {
          // 单轮网络错误/单请求超时/解析失败同样不打死轮询，warn 后重试
          console.warn(`[mpt-client] poll 本轮失败 taskId=${taskId}: ${errMsg(err)}`);
        }
        if (taskFailed) throw new Error(`MPT 任务失败 taskId=${taskId}`);
        if (Date.now() >= deadline) {
          throw new Error(`MPT 任务超时 taskId=${taskId}（>${timeout}ms，最后观察 state=${lastState ?? "?"} status=${lastStatus ?? "?"}）`);
        }
        await sleep(interval);
      }
    },

    async download(taskId, destAbsPath) {
      // 自管 AbortController：timer 覆盖整个 body 读取期（abort 会终止 body 流使 arrayBuffer reject），
      // 而非仅覆盖响应头到达。30MB 级产物直接进内存可接受，不做流式落盘。
      const ac = new AbortController();
      const timer = setTimeout(() => ac.abort(), DOWNLOAD_TIMEOUT_MS);
      try {
        const resp = await fetchFn(`${baseUrl}/tasks/${taskId}/final-1.mp4`, { signal: ac.signal });
        if (!resp.ok) throw new Error(`MPT download HTTP ${resp.status} taskId=${taskId}: ${await bodySnippet(resp)}`);
        const buf = Buffer.from(await resp.arrayBuffer());
        await fs.writeFile(destAbsPath, buf);
      } finally {
        clearTimeout(timer);
      }
    },
  };
}
