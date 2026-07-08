import { beforeEach, describe, expect, it } from "vitest";
import { clearFailures, isLockedOut, recordFailure, resetAllForTest } from "./login-limiter";

// 路由层 key 恒为 "global"（XFF 可伪造，见 app/api/login/route.ts）；
// 「换 XFF 仍共享同一锁」的语义断言在 app/api/login/route.test.ts。
describe("login-limiter", () => {
  beforeEach(() => resetAllForTest());
  const T0 = 1_800_000_000_000; // ms

  it("5 次失败内不锁，第 5 次后锁定", () => {
    for (let i = 0; i < 5; i++) {
      expect(isLockedOut("global", T0)).toBe(false);
      recordFailure("global", T0);
    }
    expect(isLockedOut("global", T0)).toBe(true);
  });

  it("窗口（15 分钟）过后自动解锁", () => {
    for (let i = 0; i < 5; i++) recordFailure("global", T0);
    expect(isLockedOut("global", T0 + 15 * 60_000 + 1)).toBe(false);
  });

  it("成功登录清零", () => {
    for (let i = 0; i < 5; i++) recordFailure("global", T0);
    clearFailures("global");
    expect(isLockedOut("global", T0)).toBe(false);
  });
});
