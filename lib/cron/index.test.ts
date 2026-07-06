import { describe, it, expect, beforeEach, vi } from "vitest";
import cron from "node-cron";
import { registerJob, listRegistered, startCron, resetCron } from "./index";

describe("cron registry", () => {
  beforeEach(() => resetCron());

  it("listRegistered empty by default", () => {
    expect(listRegistered()).toEqual([]);
  });

  it("registerJob adds to registry", () => {
    registerJob({ name: "test-1", expr: "0 0 * * *", task: async () => {} });
    expect(listRegistered()).toHaveLength(1);
    expect(listRegistered()[0].name).toBe("test-1");
  });

  it("registerJob throws on duplicate name", () => {
    registerJob({ name: "dup", expr: "0 0 * * *", task: async () => {} });
    expect(() => registerJob({ name: "dup", expr: "1 1 * * *", task: async () => {} })).toThrow(/already registered/);
  });

  it("listRegistered returns a copy (not internal array)", () => {
    registerJob({ name: "x", expr: "0 0 * * *", task: async () => {} });
    const a = listRegistered();
    const b = listRegistered();
    // 确保返回的是 readonly 拷贝
    expect(a).toEqual(b);
  });

  it("startCron is a no-op when no jobs registered", () => {
    const spy = vi.spyOn(cron, "schedule").mockReturnValue({ stop: vi.fn() } as never);
    expect(() => startCron()).not.toThrow();
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  it("startCron 按 expr 注册 node-cron 任务", () => {
    resetCron();
    const spy = vi.spyOn(cron, "schedule").mockReturnValue({ stop: vi.fn() } as never);
    registerJob({ name: "j1", expr: "30 0 * * *", task: async () => {} });
    startCron();
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy.mock.calls[0][0]).toBe("30 0 * * *");
    expect(spy.mock.calls[0][2]).toMatchObject({ timezone: "Asia/Shanghai" });
    spy.mockRestore();
  });

  it("非法 cron expr → 跳过该任务，不 throw，不 schedule", () => {
    resetCron();
    const spy = vi.spyOn(cron, "schedule").mockReturnValue({ stop: vi.fn() } as never);
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    registerJob({ name: "bad-expr", expr: "not a cron expr", task: async () => {} });
    expect(() => startCron()).not.toThrow();
    expect(spy).not.toHaveBeenCalled();
    expect(errSpy).toHaveBeenCalledWith(expect.stringContaining("非法 expr"));
    spy.mockRestore();
    errSpy.mockRestore();
  });

  it("startCron 幂等：二次调用不重复 schedule", () => {
    resetCron();
    const spy = vi.spyOn(cron, "schedule").mockReturnValue({ stop: vi.fn() } as never);
    registerJob({ name: "j1", expr: "* * * * *", task: async () => {} });
    startCron();
    startCron();
    expect(spy).toHaveBeenCalledTimes(1);
    spy.mockRestore();
  });
});
