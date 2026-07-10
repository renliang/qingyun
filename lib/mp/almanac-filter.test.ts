import { describe, expect, it } from "vitest";
import { sanitizeAlmanacWords, SENSITIVE_ALMANAC_WORDS } from "./almanac-filter";

describe("sanitizeAlmanacWords（spec xhs-growth-pivot §3 题材侧禁词，2026-07-10 修订）", () => {
  it("过滤宗教/祭祀/丧葬类宜忌词，保留生活类词条", () => {
    expect(sanitizeAlmanacWords(["祭祀", "出行", "开光", "纳财"])).toEqual(["出行", "纳财"]);
    expect(sanitizeAlmanacWords(["安葬", "破土", "移柩"])).toEqual([]);
  });

  it("空数组与全安全词原样返回（不可变，不改入参）", () => {
    expect(sanitizeAlmanacWords([])).toEqual([]);
    const input = ["嫁娶", "安床"];
    const out = sanitizeAlmanacWords(input);
    expect(out).toEqual(["嫁娶", "安床"]);
    expect(input).toEqual(["嫁娶", "安床"]);
  });

  it("敏感词表覆盖本次违规命中的高危词", () => {
    for (const w of ["开光", "祭祀", "祈福", "求嗣"]) {
      expect(SENSITIVE_ALMANAC_WORDS).toContain(w);
    }
  });
});
