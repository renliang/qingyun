import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { isAdminPhone } from "./admin";

describe("isAdminPhone", () => {
  it("白名单内 → true", () => {
    expect(isAdminPhone("+8613800000001", "+8613800000001,+8613900000002")).toBe(true);
  });
  it("白名单外 → false", () => {
    expect(isAdminPhone("+8613700000000", "+8613800000001")).toBe(false);
  });
  it("空白名单 / null phone → false（默认全拒）", () => {
    expect(isAdminPhone("+8613800000001", "")).toBe(false);
    expect(isAdminPhone(null, "+8613800000001")).toBe(false);
  });
  it("白名单项带空格容错", () => {
    expect(isAdminPhone("+8613800000001", " +8613800000001 , +86139 ")).toBe(true);
  });
});
