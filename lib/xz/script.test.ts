import { describe, expect, it } from "vitest";
import { buildXzScriptPrompt, fallbackXzScript, buildXzScript } from "./script";
import { xzDailyBoard } from "./attributes";
import { __TEST__ } from "@/lib/ai/client";

const board = xzDailyBoard("2026-07-12");

describe("buildXzScriptPrompt", () => {
  it("含 12 星座全量、TOP3、结构与禁词要求、固定结尾", () => {
    const p = buildXzScriptPrompt(board);
    for (const s of board.signs) expect(p).toContain(s.sign);
    for (const kw of ["明天", "TOP3", "点个赞", "评论区", "关注问山，每晚", "380", "430", "禁止"]) {
      expect(p).toContain(kw);
    }
    expect(p).toContain("测算"); // 禁词清单出现在 prompt 里
    // few-shot 范例稿 guard（沿 lib/video/script.ts 模式）：防模型照抄范例数据
    expect(p).toContain("范例结束");
    expect(p).toContain("禁止照抄");
  });
});

describe("fallbackXzScript", () => {
  it("模板稿 12 星座全覆盖、含固定结尾，长度 300-500", () => {
    const s = fallbackXzScript(board);
    for (const x of board.signs) expect(s).toContain(x.sign);
    expect(s).toContain("关注问山，每晚");
    expect(s.length).toBeGreaterThan(300);
    expect(s.length).toBeLessThan(500);
    // 反向合规断言：模板稿绝不含导流/服务化禁词（spec xhs-growth-pivot §3）
    for (const w of ["测算", "付费", "加微信", "私聊"]) expect(s).not.toContain(w);
  });
});

describe("buildXzScript", () => {
  it("AI 正常用 AI 稿；fallback 文案/异常/空文本 → 模板稿 degraded", async () => {
    const ok = await buildXzScript(board, async () => ({ text: " 稿子 ", tokensUsed: 0 }));
    expect(ok).toEqual({ script: "稿子", degraded: false });
    const bad = await buildXzScript(board, async () => ({ text: __TEST__.FALLBACK_TEXT, tokensUsed: 9 }));
    expect(bad.degraded).toBe(true);
    expect(bad.script).toBe(fallbackXzScript(board));
    const boom = await buildXzScript(board, async () => { throw new Error("net"); });
    expect(boom.degraded).toBe(true);
    const empty = await buildXzScript(board, async () => ({ text: "   ", tokensUsed: 5 }));
    expect(empty.degraded).toBe(true);
  });
});
