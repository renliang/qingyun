import "server-only";

/**
 * social-auto-upload HTTP 客户端（spec auto-publish §4.1）
 *
 * SAU /postVideo 是阻塞式：HTTP 响应即最终发布结果（200 成功 / 500 失败），
 * 单平台上传 1-5 分钟，超时默认 5 分钟（SAU_UPLOAD_TIMEOUT_MS 覆盖，垃圾值回落默认）。
 * fileList 相对 SAU videoFile/ 解析；accountList 相对 cookiesFile/ 解析（值 = 账号表 filePath）。
 */

export type Platform = "tencent" | "xiaohongshu" | "douyin" | "kuaishou";
/** 分发渠道 = 视频平台 + 小红书图文（复用 xiaohongshu 的登录 cookie） */
export type Channel = Platform | "xiaohongshu_note";

/** 与 SAU sau_backend.py postVideo 的 match/case 对齐：1=xhs 2=视频号 3=抖音 4=快手 */
export const PLATFORM_TYPE: Record<Platform, number> = {
  xiaohongshu: 1,
  tencent: 2,
  douyin: 3,
  kuaishou: 4,
};

/** 渠道 → SAU 账号 type（图文走小红书账号） */
export const CHANNEL_ACCOUNT_TYPE: Record<Channel, number> = {
  ...PLATFORM_TYPE,
  xiaohongshu_note: PLATFORM_TYPE.xiaohongshu,
};

export interface SauAccount {
  id: number;
  type: number;
  filePath: string;
  userName: string;
  status: number; // 1=cookie 有效 0=失效
}

export interface PostVideoInput {
  platform: Platform;
  /** 相对 SAU videoFile/ 的路径，如 occult/2026-07-08.mp4 */
  fileName: string;
  title: string;
  tags: string[];
  /** 账号 cookie 文件名（SauAccount.filePath） */
  accountFile: string;
}

export interface PostXhsNoteInput {
  /** 相对 SAU videoFile/ 的图片路径，如 occult-mp/2026-07-08-xhs.png */
  fileNames: string[];
  title: string;
  desc: string;
  tags: string[];
  /** 账号 cookie 文件名（SauAccount.filePath） */
  accountFile: string;
}

export interface SauClient {
  getValidAccounts(): Promise<SauAccount[]>;
  postVideo(input: PostVideoInput): Promise<void>;
  postXhsNote(input: PostXhsNoteInput): Promise<void>;
}

export interface SauClientOpts {
  fetchFn?: typeof fetch;
  uploadTimeoutMs?: number;
}

const DEFAULT_UPLOAD_TIMEOUT_MS = 5 * 60_000;
const ACCOUNTS_TIMEOUT_MS = 3 * 60_000; // 逐账号起浏览器验 cookie，慢

/**
 * 解析 SAU_UPLOAD_TIMEOUT_MS，垃圾值/非正数一律回落默认 5 分钟。
 * env 数值垃圾值防御口径同 lib/video/render resolveThreads()（CLAUDE.md 坑 #8/#9）。
 */
export function resolveUploadTimeoutMs(): number {
  const raw = Number(process.env.SAU_UPLOAD_TIMEOUT_MS);
  return Number.isFinite(raw) && raw > 0 ? raw : DEFAULT_UPLOAD_TIMEOUT_MS;
}

interface SauEnvelope<T> {
  code?: number;
  msg?: string | null;
  data?: T;
}

async function requestJson<T>(
  fetchFn: typeof fetch,
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<T> {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const resp = await fetchFn(url, { ...init, signal: ac.signal });
    const body = (await resp.json().catch(() => null)) as SauEnvelope<T> | null;
    if (!resp.ok || !body || body.code !== 200) {
      throw new Error(`SAU ${new URL(url).pathname} 失败 http=${resp.status} msg=${body?.msg ?? "无响应体"}`);
    }
    return body.data as T;
  } finally {
    clearTimeout(timer);
  }
}

export function createSauClient(baseUrl: string, opts: SauClientOpts = {}): SauClient {
  const fetchFn = opts.fetchFn ?? fetch;
  const uploadTimeout = opts.uploadTimeoutMs ?? resolveUploadTimeoutMs();

  return {
    async getValidAccounts() {
      const rows = await requestJson<unknown[][]>(
        fetchFn, `${baseUrl}/getValidAccounts`, {}, ACCOUNTS_TIMEOUT_MS,
      );
      return (rows ?? []).map((r) => ({
        id: Number(r[0]),
        type: Number(r[1]),
        filePath: String(r[2]),
        userName: String(r[3]),
        status: Number(r[4]),
      }));
    },

    async postVideo(input) {
      await requestJson<null>(fetchFn, `${baseUrl}/postVideo`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          fileList: [input.fileName],
          accountList: [input.accountFile],
          type: PLATFORM_TYPE[input.platform],
          title: input.title,
          tags: input.tags,
          category: 0,
          enableTimer: false,
        }),
      }, uploadTimeout);
    },

    async postXhsNote(input) {
      await requestJson<null>(fetchFn, `${baseUrl}/postNote`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          fileList: input.fileNames,
          accountList: [input.accountFile],
          title: input.title,
          desc: input.desc,
          tags: input.tags,
        }),
      }, uploadTimeout);
    },
  };
}
