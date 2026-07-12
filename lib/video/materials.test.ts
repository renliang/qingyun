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
  it("默认只取 guofeng- 前缀，映射为 MPT 容器内路径，排序稳定", async () => {
    await fs.writeFile(path.join(dir, "guofeng-01.mp4"), "");
    await fs.writeFile(path.join(dir, "guofeng-02.jpg"), "");
    await fs.writeFile(path.join(dir, "notes.txt"), "");
    expect(await listMaterials()).toEqual([
      "/MoneyPrinterTurbo/storage/local_videos/guofeng-01.mp4",
      "/MoneyPrinterTurbo/storage/local_videos/guofeng-02.jpg",
    ]);
  });
  it("前缀分线：xingzuo-* 不进日运清单，传前缀可取星座素材（2026-07-12 素材串线事故回归）", async () => {
    await fs.writeFile(path.join(dir, "guofeng-01.jpg"), "");
    await fs.writeFile(path.join(dir, "xingzuo-01.jpg"), "");
    expect(await listMaterials()).toEqual([
      "/MoneyPrinterTurbo/storage/local_videos/guofeng-01.jpg",
    ]);
    expect(await listMaterials("xingzuo-")).toEqual([
      "/MoneyPrinterTurbo/storage/local_videos/xingzuo-01.jpg",
    ]);
  });
  it("MPT 运镜缓存 .jpg.mp4 被排除（同图双份）", async () => {
    await fs.writeFile(path.join(dir, "guofeng-01.jpg"), "");
    await fs.writeFile(path.join(dir, "guofeng-01.jpg.mp4"), "");
    await fs.writeFile(path.join(dir, "guofeng-01.JPG.MP4"), "");
    expect(await listMaterials()).toEqual([
      "/MoneyPrinterTurbo/storage/local_videos/guofeng-01.jpg",
    ]);
  });
  it("大写 .MP4 被收录，映射结果保留原文件名大小写", async () => {
    await fs.writeFile(path.join(dir, "guofeng-CLOUD.MP4"), "");
    await fs.writeFile(path.join(dir, "guofeng-mist.mp4"), "");
    expect(await listMaterials()).toEqual([
      "/MoneyPrinterTurbo/storage/local_videos/guofeng-CLOUD.MP4",
      "/MoneyPrinterTurbo/storage/local_videos/guofeng-mist.mp4",
    ]);
  });
  it("名字以 .mp4 结尾的子目录被排除", async () => {
    await fs.mkdir(path.join(dir, "guofeng-fake.mp4"));
    await fs.writeFile(path.join(dir, "guofeng-mist.mp4"), "");
    expect(await listMaterials()).toEqual([
      "/MoneyPrinterTurbo/storage/local_videos/guofeng-mist.mp4",
    ]);
  });
  it("目录里只有别线前缀 → throw（等同为空）", async () => {
    await fs.writeFile(path.join(dir, "xingzuo-01.jpg"), "");
    await expect(listMaterials()).rejects.toThrow(/guofeng/);
  });
  it("目录为空 → throw", async () => {
    await expect(listMaterials()).rejects.toThrow(/素材/);
  });
  it("目录缺失 → throw", async () => {
    vi.stubEnv("MPT_MATERIALS_DIR", path.join(dir, "nope"));
    await expect(listMaterials()).rejects.toThrow();
  });
});
