import { describe, it, expect } from "vitest";
import { srcQueryString } from "./src-param";

describe("srcQueryString", () => {
  it("src=share → ?src=share", () => {
    expect(srcQueryString("share")).toBe("?src=share");
  });

  it("src=mp → ?src=mp", () => {
    expect(srcQueryString("mp")).toBe("?src=mp");
  });

  it("非法 src（不在白名单）→ 空串", () => {
    expect(srcQueryString("evil")).toBe("");
  });

  it("undefined/null → 空串", () => {
    expect(srcQueryString(undefined)).toBe("");
    expect(srcQueryString(null)).toBe("");
  });
});
