import { describe, expect, it } from "vitest";
import { hashPassword, verifyPassword } from "./password";

describe("password", () => {
  it("hash 格式为 scrypt:<salt>:<hash> 且可验证通过", async () => {
    const stored = await hashPassword("s3cret-pass");
    expect(stored).toMatch(/^scrypt:[0-9a-f]{32}:[0-9a-f]{128}$/);
    expect(await verifyPassword("s3cret-pass", stored)).toBe(true);
  });

  it("错误密码验证失败", async () => {
    const stored = await hashPassword("right");
    expect(await verifyPassword("wrong", stored)).toBe(false);
  });

  it("相同密码两次 hash 不同（随机盐）", async () => {
    expect(await hashPassword("x")).not.toBe(await hashPassword("x"));
  });

  it("stored 格式坏掉时返回 false 不抛错", async () => {
    expect(await verifyPassword("x", "garbage")).toBe(false);
    expect(await verifyPassword("x", "scrypt:zz:zz")).toBe(false);
    expect(await verifyPassword("x", "")).toBe(false);
  });
});
