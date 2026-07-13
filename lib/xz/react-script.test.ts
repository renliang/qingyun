import { describe, expect, it, vi } from "vitest";
import { buildReactScript, buildReactScriptPrompt, fallbackReactScript } from "./react-script";

const SIGNS = ["白羊", "金牛", "双子", "巨蟹", "狮子", "处女", "天秤", "天蝎", "射手", "摩羯", "水瓶", "双鱼"];

describe("react-script", () => {
  it("prompt 含场景、要求按 12 星座顺序各一句", () => {
    const p = buildReactScriptPrompt("加班到晚上十点");
    expect(p).toContain("加班到晚上十点");
    expect(p).toMatch(/12|十二/);
    for (const s of SIGNS) expect(p).toContain(s);
  });
  it("AI 正常 → 用 AI 稿、degraded=false", async () => {
    const ai = vi.fn().mockResolvedValue({ text: "十二星座遇到加班的反应，我是问山。", tokensUsed: 5 });
    const r = await buildReactScript("加班", ai);
    expect(r.degraded).toBe(false);
    expect(r.script).toContain("问山");
  });
  it("AI 兜底文案 → 降级模板稿", async () => {
    const ai = vi.fn().mockResolvedValue({ text: "抱歉，AI 卡了一下。请稍后再试一次（这条不计入限额）。", tokensUsed: 0 });
    const r = await buildReactScript("加班", ai);
    expect(r.degraded).toBe(true);
    expect(r.script).toBe(fallbackReactScript("加班"));
  });
  it("AI throw → 降级模板稿不外抛", async () => {
    const ai = vi.fn().mockRejectedValue(new Error("timeout"));
    const r = await buildReactScript("加班", ai);
    expect(r.degraded).toBe(true);
  });
  it("fallback 覆盖 12 星座 + 含场景 + 固定结尾", () => {
    const s = fallbackReactScript("加班");
    for (const sign of SIGNS) expect(s).toContain(sign);
    expect(s).toContain("加班");
    expect(s).toContain("我们明天见");
  });
});
