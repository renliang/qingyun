import { describe, expect, it } from "vitest";
import { buildArticleContent, buildAiPrompt, getAlmanac, FALLBACK_SECTIONS } from "./article-content";
import { __TEST__ } from "@/lib/ai/client";

describe("getAlmanac", () => {
  it("返回非空中文宜忌数组，各 ≤4 项（生产 prompt 依赖真实宜忌，spec §2）", () => {
    const { yi, ji } = getAlmanac("2026-07-07");
    expect(yi.length).toBeGreaterThan(0);
    expect(yi.length).toBeLessThanOrEqual(4);
    expect(ji.length).toBeGreaterThan(0);
    expect(ji.length).toBeLessThanOrEqual(4);
    for (const item of [...yi, ...ji]) expect(item).toMatch(/^[一-鿿]+$/);
  });
});

describe("buildArticleContent", () => {
  const fakeAi = async () => ({ text: "今日事业宜稳。财运平顺。感情顺其自然。", tokensUsed: 42 });

  it("组装确定性数据 + AI 文案", async () => {
    const c = await buildArticleContent("2026-07-07", fakeAi);
    expect(c.date).toBe("2026-07-07");
    expect(c.ganzhi).toMatch(/^[甲乙丙丁戊己庚辛壬癸][子丑寅卯辰巳午未申酉戌亥]$/);
    expect(c.yi.length).toBeGreaterThan(0);
    expect(c.yi.length).toBeLessThanOrEqual(4);
    expect(c.ji.length).toBeLessThanOrEqual(4);
    expect(c.attributes.color.name).toBeTruthy();
    expect(c.aiText).toContain("事业");
    expect(c.degraded).toBe(false);
  });

  it("AI 返回 chat() 兜底文案 → 确定性文案 + degraded", async () => {
    const failAi = async () => ({ text: __TEST__.FALLBACK_TEXT, tokensUsed: 0 });
    const c = await buildArticleContent("2026-07-07", failAi);
    expect(c.degraded).toBe(true);
    expect(c.aiText).toBe(FALLBACK_SECTIONS("2026-07-07", c.ganzhi));
  });

  it("tokensUsed=0 但文本正常（上游不吐 usage 帧）→ 不降级", async () => {
    const noUsageAi = async () => ({ text: "事业：稳。财运：稳。感情：稳。", tokensUsed: 0 });
    const c = await buildArticleContent("2026-07-07", noUsageAi);
    expect(c.degraded).toBe(false);
    expect(c.aiText).toContain("事业");
  });

  it("AI 抛错 → 同样降级不抛出", async () => {
    const throwAi = async () => { throw new Error("boom"); };
    const c = await buildArticleContent("2026-07-07", throwAi);
    expect(c.degraded).toBe(true);
  });

  it("buildAiPrompt 含干支与宜忌上下文，祭祀类敏感词被过滤（2026-07-10 整改）", () => {
    const p = buildAiPrompt({ date: "2026-07-07", ganzhi: "甲子", yi: ["祭祀", "出行"], ji: ["动土"] });
    expect(p).toContain("甲子");
    expect(p).toContain("出行");
    expect(p).toContain("动土");
    expect(p).not.toContain("黄历宜：祭祀");
  });

  it("buildAiPrompt 带语气约束：商量口吻、不复述宗教祭祀词", () => {
    const p = buildAiPrompt({ date: "2026-07-07", ganzhi: "甲子", yi: ["出行"], ji: ["动土"] });
    expect(p).toContain("商量口吻");
    expect(p).toContain("宗教祭祀");
  });
});
