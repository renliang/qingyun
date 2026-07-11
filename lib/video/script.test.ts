import { describe, expect, it } from "vitest";
import { buildScriptPrompt, buildVideoScript, fallbackScript, type VideoScriptInput } from "./script";
import { __TEST__ } from "@/lib/ai/client";

const input: VideoScriptInput = {
  date: "2026-07-08", ganzhi: "壬午", lunarMonthDay: "五月廿三",
  aiText: "事业：稳步推进。财运：宜盘点。感情：多沟通。",
  attributes: {
    color: { name: "朱红", hex: "#c03f2e" }, direction: "正南",
    hour: { branch: "午", range: "11:00-13:00" }, number: 7,
  },
};

describe("buildScriptPrompt", () => {
  it("含日期/干支/农历/原文/固定结尾要求", () => {
    const p = buildScriptPrompt(input);
    for (const kw of ["7月8", "壬午", "五月廿三", "稳步推进", "点赞钩子", "关注问山，每天早上八点", "240", "290", "禁止照抄", "互动句", "评论区"]) {
      expect(p).toContain(kw);
    }
    // 整改口径回归：互动句禁止一对一解读式引导
    expect(p).toContain("禁止「回签」「测算」");
  });
});

describe("fallbackScript", () => {
  it("确定性拼稿：含干支/幸运项/固定结尾，长度 120-300 字", () => {
    const s = fallbackScript(input);
    for (const kw of ["壬午", "朱红", "7", "正南", "先点个赞，把这份稳稳的好运接住", "评论区扣个7", "关注问山，每天早上八点，提前看好你这一天。我们明天见。"]) {
      expect(s).toContain(kw);
    }
    expect(s.length).toBeGreaterThan(120);
    expect(s.length).toBeLessThan(300);
  });
});

describe("buildVideoScript", () => {
  it("AI 正常 → 用 AI 稿，degraded=false", async () => {
    const ai = async () => ({ text: "  今天壬午日，稳。我是问山。  ", tokensUsed: 0 }); // tokensUsed=0 也算成功（坑 #15）
    const r = await buildVideoScript(input, ai);
    expect(r).toEqual({ script: "今天壬午日，稳。我是问山。", degraded: false });
  });
  it("AI 返回兜底文案 → fallback 稿，degraded=true", async () => {
    const ai = async () => ({ text: __TEST__.FALLBACK_TEXT, tokensUsed: 0 });
    const r = await buildVideoScript(input, ai);
    expect(r.degraded).toBe(true);
    expect(r.script).toBe(fallbackScript(input));
  });
  it("AI 抛错 / 空文本 → fallback，不外抛", async () => {
    const boom = async () => { throw new Error("net"); };
    const rBoom = await buildVideoScript(input, boom);
    expect(rBoom.degraded).toBe(true);
    expect(rBoom.script).toBe(fallbackScript(input));
    const empty = async () => ({ text: "   ", tokensUsed: 5 });
    const rEmpty = await buildVideoScript(input, empty);
    expect(rEmpty.degraded).toBe(true);
    expect(rEmpty.script).toBe(fallbackScript(input));
  });
});
