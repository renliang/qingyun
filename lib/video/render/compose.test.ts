import { describe, expect, it } from "vitest";
import { buildComposeArgs, classifyClip, filterPath, selectClips } from "./compose";

describe("classifyClip", () => {
  it("扩展名分流（大小写不敏感）", () => {
    expect(classifyClip("/m/a.mp4").kind).toBe("video");
    expect(classifyClip("/m/a.JPG").kind).toBe("image");
    expect(classifyClip("/m/a.jpeg").kind).toBe("image");
    expect(classifyClip("/m/a.png").kind).toBe("image");
  });
});

describe("selectClips", () => {
  const mats = ["a", "b", "c", "d", "e"];
  it("同种子确定性、不同种子不同排列", () => {
    expect(selectClips(mats, 5, "2026-07-13")).toEqual(selectClips(mats, 5, "2026-07-13"));
    const days = ["2026-07-13", "2026-07-14", "2026-07-15"].map((s) => selectClips(mats, 5, s).join());
    expect(new Set(days).size).toBeGreaterThan(1);
  });
  it("count 超过素材数时整轮循环补齐", () => {
    const picked = selectClips(mats, 12, "seed");
    expect(picked).toHaveLength(12);
    expect(picked.slice(0, 5).sort()).toEqual(mats); // 首轮是完整洗牌
    expect(picked[5]).toBe(picked[0]); // 第二轮循环
  });
  it("素材为空 → throw", () => {
    expect(() => selectClips([], 3, "s")).toThrow(/素材为空/);
  });
});

describe("filterPath", () => {
  it("反斜杠归一为正斜杠并加单引号（保护 filtergraph 的 : , ; [ ]）", () => {
    expect(filterPath("C:\\tmp\\subs.ass")).toBe("'C:/tmp/subs.ass'");
    expect(filterPath("/tmp/vid-1/subs.ass")).toBe("'/tmp/vid-1/subs.ass'");
  });
  it("路径含单引号 → throw（转义链路太脆，不硬扛）", () => {
    expect(() => filterPath("/tmp/it's.ass")).toThrow(/单引号/);
  });
});

describe("buildComposeArgs", () => {
  const base = {
    clips: [classifyClip("/m/v1.mp4"), classifyClip("/m/p1.jpg")],
    voicePath: "/w/voice.wav",
    assPath: "/w/subs.ass",
    outPath: "/out/final.mp4.tmp",
    durationSec: 7.5,
  };

  it("视频素材 stream_loop 兜短片、图片素材 loop+framerate；口播/输出各就位", () => {
    const args = buildComposeArgs(base);
    const s = args.join(" ");
    expect(s).toContain("-stream_loop -1 -t 4 -i /m/v1.mp4");
    expect(s).toContain("-loop 1 -framerate 30 -t 4 -i /m/p1.jpg");
    expect(s).toContain("-i /w/voice.wav");
    expect(args[args.length - 1]).toBe("/out/final.mp4.tmp");
    // outPath 无 .mp4 后缀，必须显式 -f mp4（同 cover.ts 的坑）
    expect(s).toContain("-f mp4");
    expect(s).toContain("-t 7.500");
  });

  it("filter_complex：视频缩裁 1080×1920、图片模糊背景填充+前景 zoompan、concat 后烧 ASS", () => {
    const args = buildComposeArgs(base);
    const fc = args[args.indexOf("-filter_complex") + 1];
    expect(fc).toContain("[0:v]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920");
    // 图片：split 两路 → 背景 boxblur + 前景 zoompan → overlay 居中，主体不裁不留黑边
    expect(fc).toContain("[1:v]split=2[bg1][fg1]");
    expect(fc).toContain("boxblur=20:2");
    expect(fc).toContain("zoompan=");
    expect(fc).toContain("[bb1][ff1]overlay=(W-w)/2:(H-h)/2,format=yuv420p[c1]");
    expect(fc).toContain("[c0][c1]concat=n=2:v=1:a=0[body]");
    expect(fc).toContain("[body]ass=filename='/w/subs.ass'[vout]");
  });

  it("无 BGM：口播垫尾直接作输出音轨，无 amix", () => {
    const args = buildComposeArgs(base);
    const fc = args[args.indexOf("-filter_complex") + 1];
    expect(fc).toContain("[2:a]apad=pad_dur=0.6[va]");
    expect(fc).not.toContain("amix");
    expect(args[args.indexOf("-map", args.indexOf("-map") + 1) + 1]).toBe("[va]");
  });

  it("有 BGM：无限循环输入 + volume + amix duration=first（以口播为准截断）", () => {
    const args = buildComposeArgs({ ...base, bgmPath: "/b/star-01.mp3", bgmVolume: 0.25 });
    const s = args.join(" ");
    expect(s).toContain("-stream_loop -1 -i /b/star-01.mp3");
    const fc = args[args.indexOf("-filter_complex") + 1];
    expect(fc).toContain("[3:a]volume=0.25[ba]");
    expect(fc).toContain("[va][ba]amix=inputs=2:duration=first:dropout_transition=0:normalize=0[aout]");
  });

  it("默认单线程编码（2C 生产机让核）；threads 可覆盖", () => {
    expect(buildComposeArgs(base).join(" ")).toContain("-threads 1");
    expect(buildComposeArgs({ ...base, threads: 2 }).join(" ")).toContain("-threads 2");
  });

  it("fontsdir 传入时拼进 ass filter", () => {
    const args = buildComposeArgs({ ...base, fontsDir: "/app/public/fonts" });
    const fc = args[args.indexOf("-filter_complex") + 1];
    expect(fc).toContain("ass=filename='/w/subs.ass':fontsdir='/app/public/fonts'[vout]");
  });

  it("clips 为空 → throw", () => {
    expect(() => buildComposeArgs({ ...base, clips: [] })).toThrow(/clips 为空/);
  });
});
