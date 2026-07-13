import { describe, expect, it } from "vitest";
import { assTime, buildAss } from "./subtitle";

describe("assTime", () => {
  it("毫秒 → H:MM:SS.CC（厘秒取整）", () => {
    expect(assTime(0)).toBe("0:00:00.00");
    expect(assTime(2354)).toBe("0:00:02.35");
    expect(assTime(2355)).toBe("0:00:02.36"); // round 235.5 → 236
    expect(assTime(61_000)).toBe("0:01:01.00");
    expect(assTime(3_600_000 + 62_340)).toBe("1:01:02.34");
  });
});

describe("buildAss", () => {
  const timings = [
    { text: "今天的关键词", startMs: 0, endMs: 1500 },
    { text: "是稳", startMs: 1500, endMs: 2354.7 },
  ];

  it("默认样式：1080×1920、字号 56、顶部居中距顶 70%（MarginV=1344）、白字黑描边", () => {
    const ass = buildAss(timings);
    expect(ass).toContain("PlayResX: 1080");
    expect(ass).toContain("PlayResY: 1920");
    expect(ass).toContain("Style: Default,Noto Sans CJK SC,56,&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,1.5,0,8,60,60,1344,1");
    expect(ass).toContain("Dialogue: 0,0:00:00.00,0:00:01.50,Default,,0,0,0,,今天的关键词");
    expect(ass).toContain("Dialogue: 0,0:00:01.50,0:00:02.35,Default,,0,0,0,,是稳");
  });

  it("override 语法字符（花括号/反斜杠）被剔除，空文本行被丢弃", () => {
    const ass = buildAss([
      { text: "a{\\b1}c", startMs: 0, endMs: 100 },
      { text: "{}", startMs: 100, endMs: 200 },
    ]);
    expect(ass).toContain(",,a" + "c"); // 剔除后 "ac"
    expect(ass).not.toContain("0:00:00.10,0:00:00.20"); // 全空行不出 Dialogue
  });

  it("topRatio/fontSize 可覆盖", () => {
    const ass = buildAss(timings, { topRatio: 0.5, fontSize: 72 });
    expect(ass).toContain(",72,");
    expect(ass).toContain(",8,60,60,960,1");
  });
});
