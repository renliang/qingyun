import { describe, expect, it } from "vitest";
import { isStaleRunning } from "./stale";

describe("isStaleRunning", () => {
  it("running 状态且已跑超过 1 小时（同一天）→ true", () => {
    const r = { status: "running", started_at: "2026-07-08 00:00:00" };
    const nowSql = "2026-07-08 05:00:00";
    expect(isStaleRunning(r, nowSql)).toBe(true);
  });

  it("running 状态但只跑了 40 分钟 → false", () => {
    const r = { status: "running", started_at: "2026-07-08 04:00:00" };
    const nowSql = "2026-07-08 04:40:00";
    expect(isStaleRunning(r, nowSql)).toBe(false);
  });

  it("success 状态无论跑多久都不算 stale", () => {
    const r = { status: "success", started_at: "2026-07-01 00:00:00" };
    const nowSql = "2026-07-08 05:00:00";
    expect(isStaleRunning(r, nowSql)).toBe(false);
  });

  it("跨天：昨天 23:00 开始，今天 05:00 仍 running → true", () => {
    const r = { status: "running", started_at: "2026-07-07 23:00:00" };
    const nowSql = "2026-07-08 05:00:00";
    expect(isStaleRunning(r, nowSql)).toBe(true);
  });
});
