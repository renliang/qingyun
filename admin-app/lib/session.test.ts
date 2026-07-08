import { describe, expect, it } from "vitest";
import { SESSION_COOKIE, SESSION_TTL_SEC, signSession, verifySession } from "./session";

const SECRET = "unit-test-secret";

describe("session", () => {
  it("签发→校验往返通过", async () => {
    const now = 1_800_000_000;
    const v = await signSession(now + SESSION_TTL_SEC, SECRET);
    expect(await verifySession(v, SECRET, now)).toBe(true);
  });

  it("过期拒绝", async () => {
    const now = 1_800_000_000;
    const v = await signSession(now - 1, SECRET);
    expect(await verifySession(v, SECRET, now)).toBe(false);
  });

  it("篡改 exp 拒绝", async () => {
    const now = 1_800_000_000;
    const v = await signSession(now + 100, SECRET);
    const [, mac] = v.split(".");
    expect(await verifySession(`${now + 999999}.${mac}`, SECRET, now)).toBe(false);
  });

  it("错误 secret 拒绝；undefined/空/坏格式拒绝；空 secret 恒拒（fail-closed）", async () => {
    const now = 1_800_000_000;
    const v = await signSession(now + 100, SECRET);
    expect(await verifySession(v, "other-secret", now)).toBe(false);
    expect(await verifySession(undefined, SECRET, now)).toBe(false);
    expect(await verifySession("", SECRET, now)).toBe(false);
    expect(await verifySession("no-dot", SECRET, now)).toBe(false);
    expect(await verifySession(v, "", now)).toBe(false);
  });

  it("cookie 名与 TTL 常量", () => {
    expect(SESSION_COOKIE).toBe("qyadmin_session");
    expect(SESSION_TTL_SEC).toBe(7 * 24 * 3600);
  });
});
