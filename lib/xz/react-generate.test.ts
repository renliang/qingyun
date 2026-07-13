import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import fs from "node:fs/promises";
import path from "node:path";
import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { xzReactDaily } from "@/lib/db/schema";
import { generateReactVideo, isReactVideoInFlight, pickReactBgm } from "./react-generate";
import type { RenderRequest } from "@/lib/video/render";

const TEST_DATE = "1999-02-02"; // 历史日期，避免与真实跑批数据冲突
const db = getDb();

/** 注入 render：默认把产物写到 outPath，模拟原生合成落盘 */
function fakeRender(impl?: (req: RenderRequest) => Promise<void>): Mock {
  return vi.fn().mockImplementation(impl ?? (async (req: RenderRequest) => {
    await fs.mkdir(path.dirname(req.outPath), { recursive: true });
    await fs.writeFile(req.outPath, "MP4");
  }));
}

const okAi = async () => ({ text: "反应梗口播稿正文，我是问山。", tokensUsed: 1 });
const materials = async () => [
  "/app/mpt-materials/xingzuo-01.jpg",
  "/app/mpt-materials/guofeng-01.jpg", // 必须被 xingzuo- 过滤掉
];
const fakePrependOk = vi.fn().mockImplementation(async (o: { outPath: string }) => {
  await fs.writeFile(o.outPath, "MP4+COVER");
  return true;
});

function getRow(date: string) {
  const [row] = db.select().from(xzReactDaily).where(eq(xzReactDaily.date, date)).all();
  return row;
}

beforeEach(() => {
  vi.stubEnv("VOLCANO_TTS_APPID", "app1");
  vi.stubEnv("VOLCANO_TTS_TOKEN", "tok1");
  fakePrependOk.mockClear();
});
afterEach(async () => {
  vi.unstubAllEnvs();
  db.delete(xzReactDaily).where(eq(xzReactDaily.date, TEST_DATE)).run();
  await fs.rm(path.join(process.cwd(), `data/videos/${TEST_DATE}-xzreact.mp4`), { force: true });
  await fs.rm(path.join(process.cwd(), `data/videos/${TEST_DATE}-xzreact.mp4.tmp`), { force: true });
  await fs.rm(path.join(process.cwd(), `data/videos/${TEST_DATE}-xzreact.mp4.cover.tmp`), { force: true });
  await fs.rm(path.join(process.cwd(), `data/mp/${TEST_DATE}-xzreact.png`), { force: true });
});

describe("pickReactBgm", () => {
  it("按日期确定性、相对运势榜错位（+1）、在 xingzuo 目录", () => {
    expect(pickReactBgm("2026-07-14")).toBe(pickReactBgm("2026-07-14"));
    const three = ["2026-07-14", "2026-07-15", "2026-07-16"].map(pickReactBgm);
    expect(new Set(three).size).toBe(3);
    for (const f of three) expect(f.replace(/\\/g, "/")).toMatch(/xingzuo\/star-0[123]\.mp3$/);
  });
  it("非法日期 → throw", () => {
    expect(() => pickReactBgm("not-a-date")).toThrow(/invalid date/);
  });
});

describe("generateReactVideo", () => {
  it("火山凭据未配且未注入 render → 功能关闭，不推送", async () => {
    vi.stubEnv("VOLCANO_TTS_APPID", "");
    vi.stubEnv("VOLCANO_TTS_TOKEN", "");
    const notify = vi.fn();
    const r = await generateReactVideo(TEST_DATE, { notify });
    expect(r.created).toBe(false);
    expect(notify).not.toHaveBeenCalled();
  });

  it("全链路成功：落 topic/script/video_path，render 收到小何音色+#react seed+仅 xingzuo 素材，封面烧首帧", async () => {
    const notify = vi.fn().mockResolvedValue(undefined);
    const render = fakeRender();
    const r = await generateReactVideo(TEST_DATE, { ai: okAi, render, materials, notify, prependCover: fakePrependOk });
    expect(r.created).toBe(true);
    expect(render).toHaveBeenCalledWith(expect.objectContaining({
      script: "反应梗口播稿正文，我是问山。",
      materials: ["/app/mpt-materials/xingzuo-01.jpg"],
      seed: `${TEST_DATE}#react`,
      voice: expect.stringMatching(/xiaohe/),
      bgmVolume: 0.25,
      outPath: path.join(process.cwd(), `data/videos/${TEST_DATE}-xzreact.mp4.tmp`),
    }));
    const row = getRow(TEST_DATE);
    expect(row.script).toBe("反应梗口播稿正文，我是问山。");
    expect(row.degraded).toBe(false);
    expect(row.topic.length).toBeGreaterThan(0);
    expect(row.video_path).toBe(`data/videos/${TEST_DATE}-xzreact.mp4`);
    const coverPng = path.join(process.cwd(), `data/mp/${TEST_DATE}-xzreact.png`);
    expect(fakePrependOk).toHaveBeenCalledWith(expect.objectContaining({ coverPath: coverPng }));
    await expect(fs.access(coverPng)).resolves.toBeUndefined();
    const abs = path.join(process.cwd(), `data/videos/${TEST_DATE}-xzreact.mp4`);
    expect(await fs.readFile(abs, "utf8")).toBe("MP4+COVER");
    await expect(fs.access(`${abs}.tmp`)).rejects.toThrow();
    expect(notify).toHaveBeenCalledWith(TEST_DATE);
  });

  it("封面失败（false）→ 回落原片，生成照常成功", async () => {
    const r = await generateReactVideo(TEST_DATE, {
      ai: okAi, render: fakeRender(), materials, notify: vi.fn().mockResolvedValue(undefined),
      prependCover: vi.fn().mockResolvedValue(false),
    });
    expect(r.created).toBe(true);
    const abs = path.join(process.cwd(), `data/videos/${TEST_DATE}-xzreact.mp4`);
    expect(await fs.readFile(abs, "utf8")).toBe("MP4");
  });

  it("幂等：video_path 非空且非 force → 短路不调 render 不推送", async () => {
    db.insert(xzReactDaily).values({
      date: TEST_DATE, topic: "x", video_path: `data/videos/${TEST_DATE}-xzreact.mp4`,
    }).run();
    const render = fakeRender();
    const notify = vi.fn();
    const r = await generateReactVideo(TEST_DATE, { ai: okAi, render, materials, notify });
    expect(r.created).toBe(false);
    expect(render).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
  });

  it("render 失败 → 不落 video_path、topic/script 已 upsert、仍推送", async () => {
    const notify = vi.fn().mockResolvedValue(undefined);
    const render = fakeRender(async () => { throw new Error("volcano TTS 单句合成失败"); });
    const r = await generateReactVideo(TEST_DATE, { ai: okAi, render, materials, notify });
    expect(r.created).toBe(false);
    const row = getRow(TEST_DATE);
    expect(row.video_path).toBe("");
    expect(row.script).toBe("反应梗口播稿正文，我是问山。");
    expect(notify).toHaveBeenCalledWith(TEST_DATE);
  });

  it("素材过滤后为空（无 xingzuo-*）→ 不 render 仍推送", async () => {
    const render = fakeRender();
    const notify = vi.fn();
    const r = await generateReactVideo(TEST_DATE, {
      ai: okAi, render, notify, materials: async () => ["/app/mpt-materials/guofeng-01.jpg"],
    });
    expect(r.created).toBe(false);
    expect(render).not.toHaveBeenCalled();
    expect(notify).toHaveBeenCalledWith(TEST_DATE);
  });

  it("force 重生成半途失败 → 旧片不损坏、video_path 不变、无 tmp 残留", async () => {
    const rel = `data/videos/${TEST_DATE}-xzreact.mp4`;
    const abs = path.join(process.cwd(), rel);
    db.insert(xzReactDaily).values({ date: TEST_DATE, topic: "x", video_path: rel }).run();
    await fs.mkdir(path.dirname(abs), { recursive: true });
    await fs.writeFile(abs, "OLD");
    const notify = vi.fn().mockResolvedValue(undefined);
    const render = fakeRender(async (req: RenderRequest) => {
      await fs.mkdir(path.dirname(req.outPath), { recursive: true });
      await fs.writeFile(req.outPath, "HALF");
      throw new Error("connection reset");
    });
    const r = await generateReactVideo(TEST_DATE, { force: true, ai: okAi, render, materials, notify });
    expect(r.created).toBe(false);
    expect(await fs.readFile(abs, "utf8")).toBe("OLD");
    expect(getRow(TEST_DATE).video_path).toBe(rel);
    await expect(fs.access(`${abs}.tmp`)).rejects.toThrow();
    expect(notify).toHaveBeenCalledWith(TEST_DATE);
  });

  it("in-flight：并发第二次直接 created=false 不重复 render 不推送", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const render = fakeRender(async (req: RenderRequest) => {
      await gate;
      await fs.mkdir(path.dirname(req.outPath), { recursive: true });
      await fs.writeFile(req.outPath, "MP4");
    });
    const notify = vi.fn().mockResolvedValue(undefined);
    const p1 = generateReactVideo(TEST_DATE, { ai: okAi, render, materials, notify, prependCover: fakePrependOk });
    await vi.waitFor(() => expect(render).toHaveBeenCalled());
    expect(isReactVideoInFlight()).toBe(true);
    const r2 = await generateReactVideo(TEST_DATE, { ai: okAi, render, materials, notify });
    expect(r2.created).toBe(false);
    expect(render).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledTimes(0);
    release();
    await p1;
    expect(isReactVideoInFlight()).toBe(false);
    expect(notify).toHaveBeenCalledTimes(1);
  });
});
