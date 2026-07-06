import { describe, expect, it } from "vitest";
import { renderMpCardToBuffer, renderXhsCardToBuffer } from "./card-image";

describe("renderMpCardToBuffer", () => {
  it("产出 >30KB PNG（字形真的画进去了，防御 M0.8 同标准）", async () => {
    const buf = await renderMpCardToBuffer({
      date: "2026-07-07",
      ganzhi: "甲子",
      colorName: "雾烟蓝",
      colorHex: "#A4B8E8",
      direction: "正北",
      luckyNumber: 6,
      hourLabel: "申时 15:00-17:00",
      shareUrl: "https://demo.aifuturex.com?src=mp",
    });
    expect(buf.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a"); // PNG magic
    expect(buf.length).toBeGreaterThan(30_000);
  });
});

describe("renderXhsCardToBuffer", () => {
  it("小红书竖图 1242×1656 PNG > 30KB", async () => {
    const buf = await renderXhsCardToBuffer({
      date: "2026-07-07", ganzhi: "甲子",
      colorName: "雾烟蓝", colorHex: "#A4B8E8",
      direction: "正北", luckyNumber: 6,
      hourLabel: "申时 15:00-17:00",
    });
    expect(buf.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
    expect(buf.length).toBeGreaterThan(30_000);
  });
});
