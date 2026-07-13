import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { bgmDir, pickDailyBgm } from "./bgm";

let dir: string;
beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "bgm-"));
  vi.stubEnv("BGM_DIR", dir);
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await fs.rm(dir, { recursive: true, force: true });
});

describe("bgmDir", () => {
  it("BGM_DIR 未配置回落 /app/bgm", () => {
    vi.unstubAllEnvs();
    delete process.env.BGM_DIR;
    expect(bgmDir()).toBe("/app/bgm");
  });
});

describe("pickDailyBgm", () => {
  it("daily 子目录缺失 → undefined（无 BGM 出片）", async () => {
    expect(await pickDailyBgm("2026-07-13")).toBeUndefined();
  });
  it("目录存在但无 mp3 → undefined", async () => {
    await fs.mkdir(path.join(dir, "daily"));
    await fs.writeFile(path.join(dir, "daily", "readme.txt"), "");
    expect(await pickDailyBgm("2026-07-13")).toBeUndefined();
  });
  it("按日期确定性轮换", async () => {
    await fs.mkdir(path.join(dir, "daily"));
    await fs.writeFile(path.join(dir, "daily", "a.mp3"), "");
    await fs.writeFile(path.join(dir, "daily", "b.mp3"), "");
    const d1 = await pickDailyBgm("2026-07-13");
    expect(d1).toBe(await pickDailyBgm("2026-07-13"));
    expect(d1).toMatch(/[ab]\.mp3$/);
    expect(d1).not.toBe(await pickDailyBgm("2026-07-14")); // 两首必轮换
  });
  it("非法日期且目录非空 → throw", async () => {
    await fs.mkdir(path.join(dir, "daily"));
    await fs.writeFile(path.join(dir, "daily", "a.mp3"), "");
    await expect(pickDailyBgm("not-a-date")).rejects.toThrow(/invalid date/);
  });
});
