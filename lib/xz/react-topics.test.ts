import { describe, expect, it } from "vitest";
import { pickReactTopic, REACT_TOPICS } from "./react-topics";

describe("pickReactTopic", () => {
  it("选题池至少 30 条、无重复、无空串", () => {
    expect(REACT_TOPICS.length).toBeGreaterThanOrEqual(30);
    expect(new Set(REACT_TOPICS).size).toBe(REACT_TOPICS.length);
    expect(REACT_TOPICS.every((t) => t.trim().length > 0)).toBe(true);
  });
  it("同日确定性、topic 与 index 对应、index 落在池内", () => {
    const a = pickReactTopic("2026-07-14");
    expect(a).toEqual(pickReactTopic("2026-07-14"));
    expect(a.topic).toBe(REACT_TOPICS[a.index]);
    expect(a.index).toBeGreaterThanOrEqual(0);
    expect(a.index).toBeLessThan(REACT_TOPICS.length);
  });
  it("连续 30 天轮转（不全同题）", () => {
    const topics = Array.from({ length: 30 }, (_, i) => {
      const d = new Date(Date.UTC(2026, 6, 14) + i * 86_400_000).toISOString().slice(0, 10);
      return pickReactTopic(d).topic;
    });
    expect(new Set(topics).size).toBeGreaterThan(10);
  });
  it("非法日期 → throw", () => {
    expect(() => pickReactTopic("not-a-date")).toThrow(/invalid date/);
    expect(() => pickReactTopic("2026-13-40")).toThrow(/invalid date/);
  });
});
