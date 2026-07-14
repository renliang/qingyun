import { describe, expect, it, vi } from "vitest";
import { synthesizeVolcano } from "./tts";
import { buildWav, parseWavPcm } from "./wav";

const OPTS = { appid: "app1", token: "tok1", voiceType: "zh_male_test" };

/** 1 字 100ms 的假合成：pcm 长度 = 字数 * 0.1s * byteRate(32000) */
function fakeWavFor(text: string): string {
  const pcm = Buffer.alloc(Math.round(text.length * 0.1 * 32000), 1);
  return buildWav(pcm, 16000, 1, 16).toString("base64");
}

function okFetch() {
  return vi.fn().mockImplementation(async (_url: unknown, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as { request: { text: string } };
    return {
      json: async () => ({ code: 3000, data: fakeWavFor(body.request.text) }),
    } as Response;
  });
}

describe("synthesizeVolcano", () => {
  it("逐句合成：时间轴按 PCM 样本精确累计、整篇 WAV 拼接完整", async () => {
    const fetchFn = okFetch();
    const r = await synthesizeVolcano("你好呀，问山来了。", { ...OPTS, fetchFn });
    // 分句 = ["你好呀"(3字→300ms), "问山来了"(4字→400ms)]
    expect(r.timings).toEqual([
      { text: "你好呀", startMs: 0, endMs: 300 },
      { text: "问山来了", startMs: 300, endMs: 700 },
    ]);
    expect(r.durationMs).toBe(700);
    const parsed = parseWavPcm(r.wav);
    expect(parsed!.pcm.length).toBe(Math.round(0.7 * 32000));
    expect(fetchFn).toHaveBeenCalledTimes(2);
    // 鉴权头是 Bearer;token 形（分号不是笔误）
    const headers = (fetchFn.mock.calls[0][1] as RequestInit).headers as Record<string, string>;
    expect(headers.authorization).toBe("Bearer;tok1");
  });

  it("单句首试失败（code≠3000）→ 重试成功不外抛", async () => {
    let calls = 0;
    const fetchFn = vi.fn().mockImplementation(async (_url: unknown, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as { request: { text: string } };
      calls++;
      if (calls === 1) return { json: async () => ({ code: 4001, message: "quota" }) } as Response;
      return { json: async () => ({ code: 3000, data: fakeWavFor(body.request.text) }) } as Response;
    });
    const r = await synthesizeVolcano("你好。", { ...OPTS, fetchFn });
    expect(r.timings).toHaveLength(1);
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it("单句两次重试仍失败 → 整体 throw（无 edge 回落，由编排层落失败态）", async () => {
    const fetchFn = vi.fn().mockResolvedValue({ json: async () => ({ code: 4001, message: "bad" }) } as Response);
    await expect(synthesizeVolcano("你好。", { ...OPTS, fetchFn })).rejects.toThrow(/单句合成失败/);
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it("网络异常同样计入重试次数后 throw", async () => {
    const fetchFn = vi.fn().mockRejectedValue(new Error("ECONNRESET"));
    await expect(synthesizeVolcano("你好。", { ...OPTS, fetchFn })).rejects.toThrow(/ECONNRESET/);
  });

  it("句间 wav 采样格式不一致 → throw（拼接会出坏音频，必须快速失败）", async () => {
    let calls = 0;
    const fetchFn = vi.fn().mockImplementation(async () => {
      calls++;
      const rate = calls === 1 ? 16000 : 24000;
      return { json: async () => ({ code: 3000, data: buildWav(Buffer.alloc(3200), rate, 1, 16).toString("base64") }) } as Response;
    });
    await expect(synthesizeVolcano("你好，世界。", { ...OPTS, fetchFn })).rejects.toThrow(/格式不一致/);
  });

  it("口播稿分句后为空 → throw", async () => {
    await expect(synthesizeVolcano("，。！", { ...OPTS, fetchFn: okFetch() })).rejects.toThrow(/为空/);
  });

  it("默认集群 volcano_icl_concurr（豆包大模型音色必需，用 volcano_tts 报 3001）；opts.cluster 可覆盖", async () => {
    const fetchFn = okFetch();
    await synthesizeVolcano("你好。", { ...OPTS, fetchFn });
    expect(JSON.parse(String((fetchFn.mock.calls[0][1] as RequestInit).body)).app.cluster).toBe("volcano_icl_concurr");
    const fetchFn2 = okFetch();
    await synthesizeVolcano("你好。", { ...OPTS, cluster: "volcano_tts", fetchFn: fetchFn2 });
    expect(JSON.parse(String((fetchFn2.mock.calls[0][1] as RequestInit).body)).app.cluster).toBe("volcano_tts");
  });
});
