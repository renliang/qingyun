import { describe, expect, it } from "vitest";
import { buildWav, parseWavPcm } from "./wav";

describe("wav 解析/组装", () => {
  it("buildWav → parseWavPcm 往返一致", () => {
    const pcm = Buffer.alloc(32000, 7); // 16k*16bit*mono 下正好 1s
    const wav = buildWav(pcm, 16000, 1, 16);
    const parsed = parseWavPcm(wav);
    expect(parsed).not.toBeNull();
    expect(parsed!.sampleRate).toBe(16000);
    expect(parsed!.channels).toBe(1);
    expect(parsed!.bitsPerSample).toBe(16);
    expect(parsed!.pcm.equals(pcm)).toBe(true);
  });

  it("非 RIFF/WAVE、过短输入 → null", () => {
    expect(parseWavPcm(Buffer.from("not a wav"))).toBeNull();
    expect(parseWavPcm(Buffer.alloc(100, 0))).toBeNull();
  });

  it("data chunk 前有额外 chunk（LIST 等）也能解析", () => {
    const pcm = Buffer.from([1, 2, 3, 4]);
    const wav = buildWav(pcm, 24000, 2, 16);
    // 在 fmt 后插一个 5 字节 LIST chunk（奇数长度，验证补位跳过）
    const list = Buffer.concat([Buffer.from("LIST"), Buffer.from([5, 0, 0, 0]), Buffer.from("abcde"), Buffer.from([0])]);
    const spliced = Buffer.concat([wav.subarray(0, 36), list, wav.subarray(36)]);
    spliced.writeUInt32LE(spliced.length - 8, 4);
    const parsed = parseWavPcm(spliced);
    expect(parsed).not.toBeNull();
    expect(parsed!.pcm.equals(pcm)).toBe(true);
    expect(parsed!.channels).toBe(2);
  });

  it("缺 data chunk → null", () => {
    const wav = buildWav(Buffer.alloc(4), 16000, 1, 16);
    const noData = wav.subarray(0, 36); // 截掉 data 头之后的一切
    expect(parseWavPcm(Buffer.concat([noData]))).toBeNull();
  });
});
