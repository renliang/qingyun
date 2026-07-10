import { describe, expect, it } from "vitest";
import { renderXhsImageSet, renderInteractiveCover } from "./xhs-images";

const input = {
  date: "2026-07-09",
  ganzhi: "己卯",
  colorName: "雾烟蓝",
  colorHex: "#A4B8E8",
  direction: "正北",
  luckyNumber: 6,
  hourLabel: "申时 15:00-17:00",
};

describe("renderXhsImageSet", () => {
  it("三张 1242×1656 PNG，字形真的画进去了（防御 M0.8 同标准）", async () => {
    const set = await renderXhsImageSet(input);
    // 封面/尾图字少阈值放宽到 20KB；详情图沿用 30KB
    expect(set.cover.length).toBeGreaterThan(20_000);
    expect(set.detail.length).toBeGreaterThan(30_000);
    expect(set.tail.length).toBeGreaterThan(20_000);
    for (const buf of [set.cover, set.detail, set.tail]) {
      expect(buf.subarray(0, 4)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47])); // PNG magic
    }
  });
});

describe("renderInteractiveCover（2026-07-10 玩法整改：打卡/幸运色）", () => {
  it("打卡/幸运色两种封面均 >20KB PNG", async () => {
    const checkin = await renderInteractiveCover({ date: "2026-07-10", kind: "checkin" });
    const color = await renderInteractiveCover({ date: "2026-07-09", kind: "color", colorName: "新柳绿" });
    expect(checkin.length).toBeGreaterThan(20_000);
    expect(color.length).toBeGreaterThan(20_000);
    for (const buf of [checkin, color]) {
      expect(buf.subarray(0, 4)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    }
  });
});
