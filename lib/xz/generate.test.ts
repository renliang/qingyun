import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import fs from "node:fs/promises";
import path from "node:path";
import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { xzDaily } from "@/lib/db/schema";
import { generateXzVideo, isXzVideoInFlight, pickBgm } from "./generate";
import type { RenderRequest } from "@/lib/video/render";

const TEST_DATE = "1999-02-02"; // 历史日期，避免与真实跑批数据冲突（同 lib/video/generate.test.ts 口径）
const db = getDb();

/** 注入 render（替代旧 fakeMpt）：默认把产物写到 outPath，模拟原生合成落盘 */
function fakeRender(impl?: (req: RenderRequest) => Promise<void>): Mock {
  return vi.fn().mockImplementation(impl ?? (async (req: RenderRequest) => {
    await fs.mkdir(path.dirname(req.outPath), { recursive: true });
    await fs.writeFile(req.outPath, "MP4");
  }));
}

const okAi = async () => ({ text: "星座榜口播稿正文，我是问山。", tokensUsed: 1 });
// xingzuo- 前缀过滤对象：guofeng 是日运素材，必须被滤掉
const mixedMaterials = async () => [
  "/app/mpt-materials/xingzuo-01.jpg",
  "/app/mpt-materials/guofeng-01.jpg",
];
const fakePrependOk = vi.fn().mockImplementation(async (o: { outPath: string }) => {
  await fs.writeFile(o.outPath, "MP4+COVER");
  return true;
});

function getXzRow(date: string) {
  const [row] = db.select().from(xzDaily).where(eq(xzDaily.date, date)).all();
  return row;
}

beforeEach(() => {
  vi.stubEnv("VOLCANO_TTS_APPID", "app1");
  vi.stubEnv("VOLCANO_TTS_TOKEN", "tok1");
  fakePrependOk.mockClear();
});
afterEach(async () => {
  vi.unstubAllEnvs();
  db.delete(xzDaily).where(eq(xzDaily.date, TEST_DATE)).run();
  await fs.rm(path.join(process.cwd(), `data/videos/${TEST_DATE}-xz.mp4`), { force: true });
  await fs.rm(path.join(process.cwd(), `data/videos/${TEST_DATE}-xz.mp4.tmp`), { force: true });
  await fs.rm(path.join(process.cwd(), `data/videos/${TEST_DATE}-xz.mp4.cover.tmp`), { force: true });
  await fs.rm(path.join(process.cwd(), `data/mp/${TEST_DATE}-xz.png`), { force: true });
});

describe("pickBgm", () => {
  it("BGM 按日期轮换确定性，路径在 BGM_DIR/xingzuo 下（默认 /app/bgm）", () => {
    expect(pickBgm("2026-07-12")).toBe(pickBgm("2026-07-12"));
    const three = ["2026-07-12", "2026-07-13", "2026-07-14"].map(pickBgm);
    expect(new Set(three).size).toBe(3);
    for (const f of three) {
      expect(f.replace(/\\/g, "/")).toMatch(/^\/app\/bgm\/xingzuo\/star-0[123]\.mp3$/);
    }
  });

  it("BGM_DIR 可覆盖", () => {
    vi.stubEnv("BGM_DIR", "/custom/bgm");
    expect(pickBgm("2026-07-12").replace(/\\/g, "/")).toMatch(/^\/custom\/bgm\/xingzuo\/star-0[123]\.mp3$/);
  });

  it("非法日期 → throw（导出函数可能绕开 xzDailyBoard 校验直接调）", () => {
    expect(() => pickBgm("not-a-date")).toThrow(/invalid date/);
  });
});

describe("generateXzVideo", () => {
  it("火山 TTS 凭据未配置且未注入 render → 功能关闭，不推送", async () => {
    vi.stubEnv("VOLCANO_TTS_APPID", "");
    vi.stubEnv("VOLCANO_TTS_TOKEN", "");
    const notify = vi.fn();
    const r = await generateXzVideo(TEST_DATE, { notify });
    expect(r.created).toBe(false);
    expect(notify).not.toHaveBeenCalled();
  });

  it("全链路成功：xz_daily 落 script/video_path，render 收到 volcano 音色+主题 bgm+仅 xingzuo 素材，封面烧首帧", async () => {
    const notify = vi.fn().mockResolvedValue(undefined);
    const render = fakeRender();
    const r = await generateXzVideo(TEST_DATE, {
      ai: okAi, render, materials: mixedMaterials, notify, prependCover: fakePrependOk,
    });
    expect(r.created).toBe(true);
    expect(render).toHaveBeenCalledWith(expect.objectContaining({
      script: "星座榜口播稿正文，我是问山。",
      materials: ["/app/mpt-materials/xingzuo-01.jpg"],
      seed: TEST_DATE,
      voice: expect.stringMatching(/^volcano:/),
      bgmVolume: 0.25,
      outPath: path.join(process.cwd(), `data/videos/${TEST_DATE}-xz.mp4.tmp`),
    }));
    const bgmPath = (render.mock.calls[0][0] as RenderRequest).bgmPath!;
    expect(bgmPath.replace(/\\/g, "/")).toMatch(/bgm\/xingzuo\/star-0[123]\.mp3$/);
    const row = getXzRow(TEST_DATE);
    expect(row.script).toBe("星座榜口播稿正文，我是问山。");
    expect(row.degraded).toBe(false);
    expect(row.video_path).toBe(`data/videos/${TEST_DATE}-xz.mp4`);
    expect(JSON.parse(row.top3)).toHaveLength(3);
    // 封面源指向榜单封面卡（-xz.png），且已由本次生成落盘
    const coverPng = path.join(process.cwd(), `data/mp/${TEST_DATE}-xz.png`);
    expect(fakePrependOk).toHaveBeenCalledWith(expect.objectContaining({ coverPath: coverPng }));
    await expect(fs.access(coverPng)).resolves.toBeUndefined();
    const abs = path.join(process.cwd(), `data/videos/${TEST_DATE}-xz.mp4`);
    expect(await fs.readFile(abs, "utf8")).toBe("MP4+COVER");
    await expect(fs.access(`${abs}.tmp`)).rejects.toThrow();
    await expect(fs.access(`${abs}.cover.tmp`)).rejects.toThrow();
    expect(notify).toHaveBeenCalledWith(TEST_DATE);
  });

  it("封面片头失败（false）→ 回落原片，生成照常成功", async () => {
    const notify = vi.fn().mockResolvedValue(undefined);
    const r = await generateXzVideo(TEST_DATE, {
      ai: okAi, render: fakeRender(), materials: mixedMaterials, notify,
      prependCover: vi.fn().mockResolvedValue(false),
    });
    expect(r.created).toBe(true);
    const abs = path.join(process.cwd(), `data/videos/${TEST_DATE}-xz.mp4`);
    expect(await fs.readFile(abs, "utf8")).toBe("MP4");
  });

  it("prependCover 违约抛错 → 同样回落原片不毁生成", async () => {
    const notify = vi.fn().mockResolvedValue(undefined);
    const r = await generateXzVideo(TEST_DATE, {
      ai: okAi, render: fakeRender(), materials: mixedMaterials, notify,
      prependCover: vi.fn().mockRejectedValue(new Error("boom")),
    });
    expect(r.created).toBe(true);
    const abs = path.join(process.cwd(), `data/videos/${TEST_DATE}-xz.mp4`);
    expect(await fs.readFile(abs, "utf8")).toBe("MP4");
  });

  it("notify 违约抛错 → 不外抛、正常收尾复位 in-flight", async () => {
    const notify = vi.fn().mockRejectedValue(new Error("dingtalk down"));
    await expect(generateXzVideo(TEST_DATE, {
      ai: okAi, render: fakeRender(), materials: mixedMaterials, notify, prependCover: fakePrependOk,
    })).resolves.toEqual({ created: true });
    expect(notify).toHaveBeenCalledWith(TEST_DATE);
    expect(isXzVideoInFlight()).toBe(false);
  });

  it("幂等：video_path 非空且非 force → 短路，不调 render 也不推送", async () => {
    db.insert(xzDaily).values({
      date: TEST_DATE, indices_json: "{}", top3: "[]",
      video_path: `data/videos/${TEST_DATE}-xz.mp4`,
    }).run();
    const render = fakeRender();
    const notify = vi.fn();
    const r = await generateXzVideo(TEST_DATE, { ai: okAi, render, materials: mixedMaterials, notify });
    expect(r.created).toBe(false);
    expect(render).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
  });

  it("render 失败：不落 video_path、notify 仍触发、不外抛", async () => {
    const notify = vi.fn().mockResolvedValue(undefined);
    const render = fakeRender(async () => { throw new Error("volcano TTS 单句合成失败"); });
    const r = await generateXzVideo(TEST_DATE, { ai: okAi, render, materials: mixedMaterials, notify });
    expect(r.created).toBe(false);
    const row = getXzRow(TEST_DATE);
    // render 失败前榜单/口播稿已 upsert：xz_daily 行在、video_path 空
    expect(row.video_path).toBe("");
    expect(row.script).toBe("星座榜口播稿正文，我是问山。");
    expect(notify).toHaveBeenCalledWith(TEST_DATE);
  });

  it("素材过滤后为空（无 xingzuo-* 文件）→ 不外抛且不调 render，仍推送", async () => {
    const render = fakeRender();
    const notify = vi.fn();
    const r = await generateXzVideo(TEST_DATE, {
      ai: okAi, render, notify,
      materials: async () => ["/app/mpt-materials/guofeng-01.jpg"],
    });
    expect(r.created).toBe(false);
    expect(render).not.toHaveBeenCalled();
    expect(notify).toHaveBeenCalledWith(TEST_DATE);
  });

  it("force 重生成合成半途失败 → 旧片不损坏、video_path 不变、无 tmp 残留", async () => {
    const rel = `data/videos/${TEST_DATE}-xz.mp4`;
    const abs = path.join(process.cwd(), rel);
    db.insert(xzDaily).values({
      date: TEST_DATE, indices_json: "{}", top3: "[]", video_path: rel,
    }).run();
    await fs.mkdir(path.dirname(abs), { recursive: true });
    await fs.writeFile(abs, "OLD"); // 已有好视频
    const notify = vi.fn().mockResolvedValue(undefined);
    const render = fakeRender(async (req: RenderRequest) => {
      await fs.mkdir(path.dirname(req.outPath), { recursive: true });
      await fs.writeFile(req.outPath, "HALF"); // 写了一半
      throw new Error("connection reset");
    });
    const r = await generateXzVideo(TEST_DATE, {
      force: true, ai: okAi, render, materials: mixedMaterials, notify,
    });
    expect(r.created).toBe(false);
    // 旧片原样保留：render 必须写 tmp，失败不碰正式路径
    expect(await fs.readFile(abs, "utf8")).toBe("OLD");
    expect(getXzRow(TEST_DATE).video_path).toBe(rel);
    await expect(fs.access(`${abs}.tmp`)).rejects.toThrow();
    expect(notify).toHaveBeenCalledWith(TEST_DATE);
  });

  it("in-flight：并发第二次调用直接返回 created=false 不重复 render 且不推送", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const render = fakeRender(async (req: RenderRequest) => {
      await gate;
      await fs.mkdir(path.dirname(req.outPath), { recursive: true });
      await fs.writeFile(req.outPath, "MP4");
    });
    const notify = vi.fn().mockResolvedValue(undefined);
    const p1 = generateXzVideo(TEST_DATE, {
      ai: okAi, render, materials: mixedMaterials, notify, prependCover: fakePrependOk,
    });
    // 等 p1 真正推进到 render 再发第二次调用（同 lib/video/generate.test.ts：
    // 只等 isXzVideoInFlight() 会与 p1 的多跳微任务产生确定性 race）
    await vi.waitFor(() => expect(render).toHaveBeenCalled());
    expect(isXzVideoInFlight()).toBe(true);
    const r2 = await generateXzVideo(TEST_DATE, { ai: okAi, render, materials: mixedMaterials, notify });
    expect(r2.created).toBe(false);
    expect(render).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledTimes(0); // 第二次调用不推送；第一次尚未收尾
    release();
    await p1;
    expect(isXzVideoInFlight()).toBe(false);
    expect(notify).toHaveBeenCalledTimes(1);
  });
});
