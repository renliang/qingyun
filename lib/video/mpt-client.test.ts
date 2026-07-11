import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createMptClient, resolveTimeoutMs } from "./mpt-client";

const BASE = "http://mpt:8080";
let dir: string;
beforeEach(async () => { dir = await fs.mkdtemp(path.join(os.tmpdir(), "mpt-cli-")); });
afterEach(async () => { await fs.rm(dir, { recursive: true, force: true }); vi.restoreAllMocks(); vi.unstubAllEnvs(); });

function jsonResp(body: unknown): Response {
  return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
}

describe("submit", () => {
  it("POST /api/v1/videos，payload 固化样片参数，返回 task_id", async () => {
    const fetchFn = vi.fn().mockResolvedValue(jsonResp({ status: 200, data: { task_id: "t1" } }));
    const c = createMptClient(BASE, { fetchFn });
    const id = await c.submit("稿子", "今日运势 壬午日", ["/MoneyPrinterTurbo/storage/local_videos/a.mp4"]);
    expect(id).toBe("t1");
    const [url, init] = vi.mocked(fetchFn).mock.calls[0];
    expect(url).toBe(`${BASE}/api/v1/videos`);
    const p = JSON.parse(init!.body as string);
    expect(p).toMatchObject({
      video_subject: "今日运势 壬午日", video_script: "稿子", video_aspect: "9:16",
      video_concat_mode: "random", video_clip_duration: 4, video_source: "local",
      voice_name: "zh-CN-YunxiNeural-Male", voice_rate: 1.0, bgm_type: "random", bgm_volume: 0.2,
      subtitle_enabled: true, subtitle_position: "custom", custom_position: 70, font_size: 56, n_threads: 2, video_count: 1,
      text_fore_color: "#FFFFFF", text_background_color: false,
      stroke_color: "#000000", stroke_width: 1.5,
    });
    expect(p.video_materials).toEqual([{ provider: "local", url: "/MoneyPrinterTurbo/storage/local_videos/a.mp4", duration: 0 }]);
    expect(p).not.toHaveProperty("bgm_file"); // 缺省分支不得出现 bgm_file 键（日运线 payload 原样）
  });
  it("HTTP 非 200 → throw", async () => {
    const fetchFn = vi.fn().mockResolvedValue(new Response("boom", { status: 500 }));
    await expect(createMptClient(BASE, { fetchFn }).submit("s", "sub", [])).rejects.toThrow();
  });

  it("opts 覆盖 voice/bgm；缺省行为与日运线完全一致", async () => {
    const fetchFn = vi.fn().mockResolvedValue(jsonResp({ status: 200, data: { task_id: "t2" } }));
    const c = createMptClient(BASE, { fetchFn });
    await c.submit("稿", "明日星座榜", ["/MoneyPrinterTurbo/storage/local_videos/xingzuo-01.jpg"], {
      voiceName: "volcano:zh_male_wennuanahu_uranus_bigtts",
      // bgm_file 必须在 MPT 白名单 resource/songs/ 目录下，目录外上游会静默丢 BGM（见 MptSubmitOpts 注释）
      bgmFile: "/MoneyPrinterTurbo/resource/songs/xingzuo/star-01.mp3",
      bgmVolume: 0.25,
    });
    const p = JSON.parse(vi.mocked(fetchFn).mock.calls[0][1]!.body as string);
    expect(p.voice_name).toBe("volcano:zh_male_wennuanahu_uranus_bigtts");
    expect(p.bgm_type).toBe("custom");
    expect(p.bgm_file).toBe("/MoneyPrinterTurbo/resource/songs/xingzuo/star-01.mp3");
    expect(p.bgm_volume).toBe(0.25);
  });
});

describe("poll", () => {
  it("videos 非空 → resolve；state=-1 → reject；超时 → reject", async () => {
    const pending = jsonResp({ data: { state: 4, progress: 50 } });
    const done = jsonResp({ data: { state: 1, videos: ["http://x/tasks/t1/final-1.mp4"] } });
    const fetchFn = vi.fn().mockResolvedValueOnce(pending).mockResolvedValueOnce(done);
    const c = createMptClient(BASE, { fetchFn, pollIntervalMs: 1, timeoutMs: 5000 });
    await expect(c.poll("t1")).resolves.toBeUndefined();

    const failed = vi.fn().mockImplementation(() => Promise.resolve(jsonResp({ data: { state: -1 } })));
    await expect(createMptClient(BASE, { fetchFn: failed, pollIntervalMs: 1 }).poll("t2")).rejects.toThrow(/失败/);

    // mockImplementation 每次返回新 Response 实例（Response body 只能读一次）
    const never = vi.fn().mockImplementation(() => Promise.resolve(jsonResp({ data: { state: 4 } })));
    await expect(
      createMptClient(BASE, { fetchFn: never, pollIntervalMs: 1, timeoutMs: 5 }).poll("t3"),
    ).rejects.toThrow(/超时/);
  });

  it("单次网络错误不打死轮询：reject 一次后恢复 → 仍 resolve，且 warn 含 taskId 与错误信息", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const done = jsonResp({ data: { state: 1, videos: ["http://x/tasks/t4/final-1.mp4"] } });
    const fetchFn = vi.fn().mockRejectedValueOnce(new Error("ECONNRESET")).mockResolvedValueOnce(done);
    const c = createMptClient(BASE, { fetchFn, pollIntervalMs: 1, timeoutMs: 5000 });
    await expect(c.poll("t4")).resolves.toBeUndefined();
    expect(fetchFn).toHaveBeenCalledTimes(2);
    const logged = warn.mock.calls.map((args) => args.join(" ")).join("\n");
    expect(logged).toContain("t4");
    expect(logged).toContain("ECONNRESET");
  });
});

describe("resolveTimeoutMs（MPT_TIMEOUT_MS 垃圾值防御）", () => {
  const DEFAULT = 40 * 60_000;

  it("非数字（如 40m）→ 回落默认 40 分钟，不产生 NaN（NaN 会让 poll 永不超时）", () => {
    vi.stubEnv("MPT_TIMEOUT_MS", "40m");
    expect(resolveTimeoutMs()).toBe(DEFAULT);
  });

  it("空串 → 回落默认（Number('')=0 会导致首轮即超时）", () => {
    vi.stubEnv("MPT_TIMEOUT_MS", "");
    expect(resolveTimeoutMs()).toBe(DEFAULT);
  });

  it("未设置 / 0 / 负数 → 回落默认", () => {
    vi.stubEnv("MPT_TIMEOUT_MS", undefined as unknown as string);
    delete process.env.MPT_TIMEOUT_MS;
    expect(resolveTimeoutMs()).toBe(DEFAULT);
    vi.stubEnv("MPT_TIMEOUT_MS", "0");
    expect(resolveTimeoutMs()).toBe(DEFAULT);
    vi.stubEnv("MPT_TIMEOUT_MS", "-5000");
    expect(resolveTimeoutMs()).toBe(DEFAULT);
  });

  it("合法正数 → 原样生效", () => {
    vi.stubEnv("MPT_TIMEOUT_MS", "120000");
    expect(resolveTimeoutMs()).toBe(120_000);
  });

  it("行为验证：MPT_TIMEOUT_MS 空串时 poll 不会首轮即判超时", async () => {
    vi.stubEnv("MPT_TIMEOUT_MS", "");
    const pending = jsonResp({ data: { state: 4 } });
    const done = jsonResp({ data: { state: 1, videos: ["http://x/tasks/t6/final-1.mp4"] } });
    const fetchFn = vi.fn().mockResolvedValueOnce(pending).mockResolvedValueOnce(done);
    // 不传 timeoutMs → 走 env 解析；修复前 timeout=0 会在第一轮 pending 后直接抛"超时"
    const c = createMptClient(BASE, { fetchFn, pollIntervalMs: 1 });
    await expect(c.poll("t6")).resolves.toBeUndefined();
  });
});

describe("download", () => {
  it("GET /tasks/{id}/final-1.mp4 写入 dest", async () => {
    const fetchFn = vi.fn().mockResolvedValue(new Response(Buffer.from("MP4DATA")));
    const dest = path.join(dir, "out.mp4");
    await createMptClient(BASE, { fetchFn }).download("t1", dest);
    expect(vi.mocked(fetchFn).mock.calls[0][0]).toBe(`${BASE}/tasks/t1/final-1.mp4`);
    expect(await fs.readFile(dest, "utf8")).toBe("MP4DATA");
  });
  it("404 → throw，不写文件", async () => {
    const fetchFn = vi.fn().mockResolvedValue(new Response(null, { status: 404 }));
    const dest = path.join(dir, "out.mp4");
    await expect(createMptClient(BASE, { fetchFn }).download("t1", dest)).rejects.toThrow();
    await expect(fs.access(dest)).rejects.toThrow();
  });
});
