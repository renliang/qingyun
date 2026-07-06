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
  it("目录为空 → throw", async () => {
    await expect(listMaterials()).rejects.toThrow(/素材/);
  });
  it("目录缺失 → throw", async () => {
    vi.stubEnv("MPT_MATERIALS_DIR", path.join(dir, "nope"));
    await expect(listMaterials()).rejects.toThrow();
  });
});
