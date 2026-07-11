import { describe, expect, it } from "vitest";
import { xzDailyBoard, SIGNS } from "./attributes";

describe("xzDailyBoard", () => {
  it("同日同结果，12 星座全覆盖且名次 1-12", () => {
    const a = xzDailyBoard("2026-07-12");
    expect(a).toEqual(xzDailyBoard("2026-07-12"));
    expect(a.signs.map((s) => s.sign).sort()).toEqual([...SIGNS].sort());
    expect(a.signs.map((s) => s.rank)).toEqual(Array.from({ length: 12 }, (_, i) => i + 1));
    expect(a.top3).toEqual(a.signs.slice(0, 3).map((s) => s.sign));
    const colorNames = ["象牙白", "新柳绿", "雾烟蓝", "胭脂粉", "杏沙黄"];
    for (const s of a.signs) {
      expect(colorNames).toContain(s.color.name);
      expect(s.number).toBeGreaterThanOrEqual(1);
      expect(s.number).toBeLessThanOrEqual(9);
    }
  });
  it("非法日期 fail-fast", () => {
    expect(() => xzDailyBoard("2026-2-30x")).toThrow(/invalid date/);
    expect(() => xzDailyBoard("2026-7-1")).toThrow(/invalid date/);
  });
  it("指数区间：TOP3 90-99，其余 60-89，降序", () => {
    const b = xzDailyBoard("2026-07-12");
    for (const s of b.signs) {
      if (s.rank <= 3) expect(s.index).toBeGreaterThanOrEqual(90);
      else { expect(s.index).toBeGreaterThanOrEqual(60); expect(s.index).toBeLessThan(90); }
    }
    const idx = b.signs.map((s) => s.index);
    expect([...idx].sort((x, y) => y - x)).toEqual(idx);
  });
  it("轮转不变量：连续两天 TOP3 不相交；任一星座 4 天内必进 TOP3", () => {
    const days = Array.from({ length: 30 }, (_, i) =>
      new Date(Date.UTC(2026, 6, 1 + i)).toISOString().slice(0, 10));
    for (let i = 1; i < days.length; i++) {
      const prev = new Set(xzDailyBoard(days[i - 1]).top3);
      for (const s of xzDailyBoard(days[i]).top3) expect(prev.has(s)).toBe(false);
    }
    for (const sign of SIGNS) {
      for (let i = 0; i + 4 <= days.length; i += 4) {
        const window = days.slice(i, i + 4).flatMap((d) => xzDailyBoard(d).top3);
        expect(window).toContain(sign);
      }
    }
  });
});
