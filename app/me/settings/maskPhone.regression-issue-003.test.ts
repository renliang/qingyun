// Regression: ISSUE-003 — 设置页手机号脱敏把国码切错（+8613900139000 → "+861 390****9000"）
// Found by /qa on 2026-07-01
// Report: .gstack/qa-reports/qa-report-localhost-2026-07-01.md
//
// 根因：maskPhone 用 /^(\+\d{1,3})(\d+)$/，\d{1,3} 贪婪把 "+8613900139000"
// 的国码读成 "+861"，national 段取头 3 位得 "390"，显示成 "+861 390****9000"。
// 期望：国码恒为 "+86"，national 前 3 后 4 可见、中间脱敏。

import { describe, it, expect } from "vitest";
import { maskPhone } from "./page";

describe("maskPhone (ISSUE-003)", () => {
  it("+86 号：国码只切 +86，national 取前 3 后 4", () => {
    expect(maskPhone("+8613900139000")).toBe("+86 139****9000");
  });

  it("文档示例 +8613812345678 → +86 138****5678", () => {
    expect(maskPhone("+8613812345678")).toBe("+86 138****5678");
  });

  it("回归断言：绝不再出现被切成 +861 的国码", () => {
    expect(maskPhone("+8613900139000")).not.toContain("+861");
  });

  it("过短号码 → 兜底 ***", () => {
    expect(maskPhone("+8612")).toBe("***");
  });

  it("非 +86 号（防御性）：退回通用解析，不崩且仍脱敏", () => {
    // 本产品不会出现非 +86 号；这里只保证不抛异常、末 4 位保留、中间脱敏。
    const out = maskPhone("+12015550123");
    expect(out).toContain("****");
    expect(out.endsWith("0123")).toBe(true);
  });
});
