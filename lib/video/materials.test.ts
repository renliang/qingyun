import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { listMaterials } from "./materials";

let dir: string;
beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "mpt-mat-"));
  vi.stubEnv("MPT_MATERIALS_DIR", dir);
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await fs.rm(dir, { recursive: true, force: true });
});

describe("listMaterials", () => {
  it("只取 .mp4，映射为 MPT 容器内路径，排序稳定", async () => {
    await fs.writeFile(path.join(dir, "mist_01.mp4"), "");
    await fs.writeFile(path.join(dir, "bamboo_02.mp4"), "");
    await fs.writeFile(path.join(dir, "notes.txt"), "");
    expect(await listMaterials()).toEqual([
      "/MoneyPrinterTurbo/storage/local_videos/bamboo_02.mp4",
      "/MoneyPrinterTurbo/storage/local_videos/mist_01.mp4",
    ]);
  });
  it("大写 .MP4 被收录，映射结果保留原文件名大小写", async () => {
    await fs.writeFile(path.join(dir, "CLOUD_03.MP4"), "");
    await fs.writeFile(path.join(dir, "mist_01.mp4"), "");
    expect(await listMaterials()).toEqual([
      "/MoneyPrinterTurbo/storage/local_videos/CLOUD_03.MP4",
      "/MoneyPrinterTurbo/storage/local_videos/mist_01.mp4",
    ]);
  });
  it("名字以 .mp4 结尾的子目录被排除", async () => {
    await fs.mkdir(path.join(dir, "fake_dir.mp4"));
    await fs.writeFile(path.join(dir, "mist_01.mp4"), "");
    expect(await listMaterials()).toEqual([
      "/MoneyPrinterTurbo/storage/local_videos/mist_01.mp4",
    ]);
  });
  it("目录为空 → throw", async () => {
    await expect(listMaterials()).rejects.toThrow(/素材/);
  });
  it("目录缺失 → throw", async () => {
    vi.stubEnv("MPT_MATERIALS_DIR", path.join(dir, "nope"));
    await expect(listMaterials()).rejects.toThrow();
  });
});
