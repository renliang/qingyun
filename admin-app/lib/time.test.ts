import { describe, expect, it } from "vitest";
import { parseUtcMs } from "./time";

describe("parseUtcMs", () => {
  it("解析主应用写入的完整 ISO 串（自带 Z）", () => {
    expect(parseUtcMs("2026-07-08T00:30:00.013Z")).toBe(Date.UTC(2026, 6, 8, 0, 30, 0, 13));
  });

  it("解析 SQL UTC 串（无 T 无 Z）", () => {
    expect(parseUtcMs("2026-07-08 00:30:00")).toBe(Date.UTC(2026, 6, 8, 0, 30, 0));
  });

  it("解析 ISO 无时区串（补 Z 按 UTC）", () => {
    expect(parseUtcMs("2026-07-08T00:30:00")).toBe(Date.UTC(2026, 6, 8, 0, 30, 0));
  });

  it("带偏移量的串不重复加 Z", () => {
    expect(parseUtcMs("2026-07-08T08:30:00+08:00")).toBe(Date.UTC(2026, 6, 8, 0, 30, 0));
  });

  it("非法输入返回 NaN 而不抛错", () => {
    expect(parseUtcMs("")).toBeNaN();
    expect(parseUtcMs("garbage")).toBeNaN();
    expect(parseUtcMs("2026-07-08T00:30:00.013ZZ")).toBeNaN();
  });
});
