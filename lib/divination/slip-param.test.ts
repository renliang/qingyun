import { describe, it, expect } from "vitest";
import { parseSlipNumber } from "./slip-param";

describe("parseSlipNumber", () => {
  it("合法 1-100", () => {
    expect(parseSlipNumber("1")).toBe(1);
    expect(parseSlipNumber("7")).toBe(7);
    expect(parseSlipNumber("100")).toBe(100);
  });
  it("越界/非数字/畸形 → null", () => {
    expect(parseSlipNumber("0")).toBeNull();
    expect(parseSlipNumber("101")).toBeNull();
    expect(parseSlipNumber("abc")).toBeNull();
    expect(parseSlipNumber("7abc")).toBeNull();
    expect(parseSlipNumber("7.5")).toBeNull();
    expect(parseSlipNumber(" 7")).toBeNull();
    expect(parseSlipNumber("")).toBeNull();
  });
});
