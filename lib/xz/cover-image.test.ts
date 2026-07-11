import { describe, expect, it } from "vitest";
import { renderXzBoardCover } from "./cover-image";
import { xzDailyBoard } from "./attributes";

describe("renderXzBoardCover", () => {
  it("输出 PNG buffer（魔数校验），TOP3 输入不抛", async () => {
    const buf = await renderXzBoardCover(xzDailyBoard("2026-07-12"));
    expect(buf.subarray(0, 8)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    expect(buf.length).toBeGreaterThan(10_000);
  });
});
