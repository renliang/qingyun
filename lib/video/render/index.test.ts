import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { isRenderConfigured, renderVideo, resolveThreads } from "./index";
import { buildWav } from "./wav";

/** 1 字 100ms 假 TTS（同 tts.test.ts 口径） */
const okFetch = () =>
  vi.fn().mockImplementation(async (_url: unknown, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as { request: { text: string } };
    const pcm = Buffer.alloc(Math.round(body.request.text.length * 0.1 * 32000), 1);
    return { json: async () => ({ code: 3000, data: buildWav(pcm, 16000, 1, 16).toString("base64") }) } as Response;
  });

let outDir: string;
beforeEach(async () => {
  vi.stubEnv("VOLCANO_TTS_APPID", "app1");
  vi.stubEnv("VOLCANO_TTS_TOKEN", "tok1");
  outDir = await fs.mkdtemp(path.join(os.tmpdir(), "vid-out-"));
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await fs.rm(outDir, { recursive: true, force: true });
});

function req(overrides: Record<string, unknown> = {}) {
  return {
    script: "你好呀，问山来了。",
    materials: ["/m/xingzuo-01.jpg", "/m/xingzuo-02.mp4"],
    outPath: path.join(outDir, "final.mp4.tmp"),
    seed: "2026-07-13",
    voice: "volcano:zh_male_test",
    ...overrides,
  };
}

describe("isRenderConfigured / resolveThreads", () => {
  it("凭据齐全才算配置", () => {
    expect(isRenderConfigured()).toBe(true);
    vi.stubEnv("VOLCANO_TTS_TOKEN", "");
    expect(isRenderConfigured()).toBe(false);
  });
  it("VIDEO_FFMPEG_THREADS 垃圾值回落 1", () => {
    expect(resolveThreads()).toBe(1);
    vi.stubEnv("VIDEO_FFMPEG_THREADS", "2");
    expect(resolveThreads()).toBe(2);
    vi.stubEnv("VIDEO_FFMPEG_THREADS", "abc");
    expect(resolveThreads()).toBe(1);
    vi.stubEnv("VIDEO_FFMPEG_THREADS", "0");
    expect(resolveThreads()).toBe(1);
  });
});

describe("renderVideo", () => {
  it("全链路：TTS → ffmpeg 一次调用、volcano: 前缀剥掉、产物落 outPath", async () => {
    const fetchFn = okFetch();
    const exec = vi.fn().mockImplementation(async (_cmd: string, args: string[]) => {
      await fs.writeFile(args[args.length - 1], "MP4"); // 模拟 ffmpeg 落产物
      return { stdout: "" };
    });
    const r = req();
    await renderVideo(r, { exec, fetchFn });
    expect(await fs.readFile(r.outPath as string, "utf8")).toBe("MP4");
    expect(exec).toHaveBeenCalledTimes(1);
    expect(exec.mock.calls[0][0]).toBe("ffmpeg");
    // 音色前缀剥掉后进 TTS payload
    const ttsBody = JSON.parse(String((fetchFn.mock.calls[0][1] as RequestInit).body)) as { audio: { voice_type: string } };
    expect(ttsBody.audio.voice_type).toBe("zh_male_test");
    // 时长 0.7s + 尾垫 0.6s → 1 个 4s 片段
    const args = exec.mock.calls[0][1] as string[];
    expect(args.join(" ")).toContain("-t 1.300");
  });

  it("BGM 文件缺失 → warn 后无 BGM 出片（不断更）", async () => {
    const exec = vi.fn().mockImplementation(async (_cmd: string, args: string[]) => {
      await fs.writeFile(args[args.length - 1], "MP4");
      return { stdout: "" };
    });
    await renderVideo(req({ bgmPath: path.join(outDir, "missing.mp3") }), { exec, fetchFn: okFetch() });
    expect((exec.mock.calls[0][1] as string[]).join(" ")).not.toContain("missing.mp3");
  });

  it("BGM 存在 → 进 ffmpeg 输入", async () => {
    const bgm = path.join(outDir, "star-01.mp3");
    await fs.writeFile(bgm, "MP3");
    const exec = vi.fn().mockImplementation(async (_cmd: string, args: string[]) => {
      await fs.writeFile(args[args.length - 1], "MP4");
      return { stdout: "" };
    });
    await renderVideo(req({ bgmPath: bgm }), { exec, fetchFn: okFetch() });
    expect((exec.mock.calls[0][1] as string[]).join(" ")).toContain(bgm.replace(/\\/g, "\\"));
  });

  it("凭据缺失 → throw", async () => {
    vi.stubEnv("VOLCANO_TTS_TOKEN", "");
    await expect(renderVideo(req(), { fetchFn: okFetch() })).rejects.toThrow(/未配置/);
  });

  it("素材为空 → throw", async () => {
    await expect(renderVideo(req({ materials: [] }), { fetchFn: okFetch() })).rejects.toThrow(/素材为空/);
  });

  it("ffmpeg 失败 → 外抛且清理半截产物", async () => {
    const r = req();
    const exec = vi.fn().mockImplementation(async (_cmd: string, args: string[]) => {
      await fs.writeFile(args[args.length - 1], "HALF");
      throw new Error("ffmpeg exit 1");
    });
    await expect(renderVideo(r, { exec, fetchFn: okFetch() })).rejects.toThrow(/ffmpeg exit 1/);
    await expect(fs.access(r.outPath as string)).rejects.toThrow();
  });

  it("ffmpeg exit 0 但产物缺失（磁盘满等）→ throw", async () => {
    const exec = vi.fn().mockResolvedValue({ stdout: "" }); // 不写产物
    await expect(renderVideo(req(), { exec, fetchFn: okFetch() })).rejects.toThrow();
  });
});
