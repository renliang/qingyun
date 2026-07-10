import { afterEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs/promises";
import path from "node:path";
import { buildPrependArgs, parseProbeJson, prependCover, type ExecFn } from "./cover";

const PROBE_JSON = JSON.stringify({
  streams: [
    { codec_type: "video", width: 1080, height: 1920, r_frame_rate: "30/1" },
    { codec_type: "audio", sample_rate: "44100", channels: 2 },
  ],
});

const TMP = path.join(process.cwd(), "data/videos");
const COVER = path.join(TMP, "cover-test.png");
const VIDEO = path.join(TMP, "cover-test.mp4");
const OUT = path.join(TMP, "cover-test-out.mp4");

afterEach(async () => {
  for (const f of [COVER, VIDEO, OUT]) await fs.rm(f, { force: true });
});

describe("parseProbeJson", () => {
  it("解析视频+音频流参数", () => {
    expect(parseProbeJson(PROBE_JSON)).toEqual({
      width: 1080, height: 1920, rFrameRate: "30/1", sampleRate: 44100, channels: 2,
    });
  });
  it("缺视频流 / 缺音频流 / 非法 JSON → null（调用方回落原片）", () => {
    expect(parseProbeJson(JSON.stringify({ streams: [{ codec_type: "audio", sample_rate: "44100", channels: 2 }] }))).toBeNull();
    expect(parseProbeJson(JSON.stringify({ streams: [{ codec_type: "video", width: 1080, height: 1920, r_frame_rate: "30/1" }] }))).toBeNull();
    expect(parseProbeJson("not json")).toBeNull();
    expect(parseProbeJson(JSON.stringify({ streams: [{ codec_type: "video", width: 0, height: 1920, r_frame_rate: "30/1" }] }))).toBeNull();
  });
});

describe("buildPrependArgs", () => {
  const args = buildPrependArgs({
    coverPath: "/c.png", videoPath: "/v.mp4", outPath: "/o.mp4",
    info: { width: 1080, height: 1920, rFrameRate: "30/1", sampleRate: 44100, channels: 2 },
  });
  const joined = args.join(" ");
  it("片头 1.5s、按视频分辨率缩放居中、米色补边", () => {
    expect(joined).toContain("-t 1.5");
    expect(joined).toContain("scale=1080:1920:force_original_aspect_ratio=decrease");
    expect(joined).toContain("color=0xF5EFE6");
  });
  it("静音轨采样率/声道对齐主片，concat 两段", () => {
    expect(joined).toContain("anullsrc=channel_layout=stereo:sample_rate=44100");
    expect(joined).toContain("concat=n=2:v=1:a=1");
  });
  it("显式 -f mp4（outPath 是 *.cover.tmp 无后缀，2026-07-10 生产踩坑回归）", () => {
    expect(joined).toContain("-f mp4");
    expect(args[args.length - 1]).toBe("/o.mp4");
  });
  it("单声道 → mono", () => {
    const mono = buildPrependArgs({
      coverPath: "/c.png", videoPath: "/v.mp4", outPath: "/o.mp4",
      info: { width: 1080, height: 1920, rFrameRate: "30/1", sampleRate: 24000, channels: 1 },
    });
    expect(mono.join(" ")).toContain("anullsrc=channel_layout=mono:sample_rate=24000");
  });
});

describe("prependCover", () => {
  async function seedFiles() {
    await fs.mkdir(TMP, { recursive: true });
    await fs.writeFile(COVER, "PNG");
    await fs.writeFile(VIDEO, "MP4");
  }

  it("成功链路：ffprobe → ffmpeg → 产物存在 → true", async () => {
    await seedFiles();
    const exec: ExecFn = vi.fn().mockImplementation(async (cmd: string) => {
      if (cmd === "ffprobe") return { stdout: PROBE_JSON };
      await fs.writeFile(OUT, "COVERED"); // ffmpeg 落产物
      return { stdout: "" };
    });
    const ok = await prependCover({ videoPath: VIDEO, coverPath: COVER, outPath: OUT, exec });
    expect(ok).toBe(true);
    expect(exec).toHaveBeenCalledTimes(2);
    expect(await fs.readFile(OUT, "utf8")).toBe("COVERED");
  });

  it("封面图不存在 → false，且完全不调 exec", async () => {
    await fs.mkdir(TMP, { recursive: true });
    await fs.writeFile(VIDEO, "MP4");
    const exec = vi.fn();
    const ok = await prependCover({ videoPath: VIDEO, coverPath: COVER, outPath: OUT, exec });
    expect(ok).toBe(false);
    expect(exec).not.toHaveBeenCalled();
  });

  it("ffprobe 输出解析失败 → false，不跑 ffmpeg", async () => {
    await seedFiles();
    const exec: ExecFn = vi.fn().mockResolvedValue({ stdout: "garbage" });
    const ok = await prependCover({ videoPath: VIDEO, coverPath: COVER, outPath: OUT, exec });
    expect(ok).toBe(false);
    expect(exec).toHaveBeenCalledTimes(1);
  });

  it("ffmpeg 抛错（本地无 ffmpeg / 编码失败）→ false 永不外抛", async () => {
    await seedFiles();
    const exec: ExecFn = vi.fn().mockImplementation(async (cmd: string) => {
      if (cmd === "ffprobe") return { stdout: PROBE_JSON };
      throw new Error("ffmpeg exited 1");
    });
    const ok = await prependCover({ videoPath: VIDEO, coverPath: COVER, outPath: OUT, exec });
    expect(ok).toBe(false);
  });

  it("ffmpeg 退出 0 但产物缺失 → false（防上层 rename ENOENT 毁掉整次生成）", async () => {
    await seedFiles();
    const exec: ExecFn = vi.fn().mockImplementation(async (cmd: string) =>
      cmd === "ffprobe" ? { stdout: PROBE_JSON } : { stdout: "" });
    const ok = await prependCover({ videoPath: VIDEO, coverPath: COVER, outPath: OUT, exec });
    expect(ok).toBe(false);
  });
});
