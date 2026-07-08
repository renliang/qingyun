import { beforeEach, describe, expect, it } from "vitest";
import { clearFailures, isLockedOut, recordFailure, resetAllForTest } from "./login-limiter";

describe("login-limiter", () => {
  beforeEach(() => resetAllForTest());
  const T0 = 1_800_000_000_000; // ms

  it("5 次失败内不锁，第 5 次后锁定", () => {
    for (let i = 0; i < 5; i++) {
      expect(isLockedOut("1.2.3.4", T0)).toBe(false);
      recordFailure("1.2.3.4", T0);
    }
    expect(isLockedOut("1.2.3.4", T0)).toBe(true);
  });

  it("窗口（15 分钟）过后自动解锁", () => {
    for (let i = 0; i < 5; i++) recordFailure("1.2.3.4", T0);
    expect(isLockedOut("1.2.3.4", T0 + 15 * 60_000 + 1)).toBe(false);
  });

  it("成功登录清零", () => {
    for (let i = 0; i < 5; i++) recordFailure("1.2.3.4", T0);
    clearFailures("1.2.3.4");
    expect(isLockedOut("1.2.3.4", T0)).toBe(false);
  });

  it("不同 IP 互不影响", () => {
    for (let i = 0; i < 5; i++) recordFailure("1.2.3.4", T0);
    expect(isLockedOut("5.6.7.8", T0)).toBe(false);
  });
});
