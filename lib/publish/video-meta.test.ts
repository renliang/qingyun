import { describe, expect, it } from "vitest";
import { buildVideoMeta } from "./video-meta";

describe("buildVideoMeta", () => {
  it("标题 = 今日运势｜M月D日 干支日；tags 固定 + 关键词", () => {
    const m = buildVideoMeta("2026-07-08", "壬午", "稳");
    expect(m.title).toBe("今日运势｜7月8日 壬午日");
    expect(m.tags).toEqual(["每日运势", "今日运势", "国学智慧", "稳"]);
  });
  it("关键词缺省 → tags 只有固定三项", () => {
    const m = buildVideoMeta("2026-12-31", "甲子");
    expect(m.title).toBe("今日运势｜12月31日 甲子日");
    expect(m.tags).toEqual(["每日运势", "今日运势", "国学智慧"]);
  });
  it("关键词与固定项重复 → 去重", () => {
    expect(buildVideoMeta("2026-07-08", "壬午", "每日运势").tags).toEqual([
      "每日运势", "今日运势", "国学智慧",
    ]);
  });
});
