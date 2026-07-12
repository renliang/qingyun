import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs/promises";
import path from "node:path";
import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { mpArticles } from "@/lib/db/schema";
import { generateDailyVideo, isVideoInFlight } from "./generate";
import type { MptClient } from "./mpt-client";

const TEST_DATE = "1999-02-02"; // 历史日期，避免与真实跑批数据冲突
const db = getDb();

function seedArticle(overrides: Partial<typeof mpArticles.$inferInsert> = {}) {
  db.delete(mpArticles).where(eq(mpArticles.date, TEST_DATE)).run();
  db.insert(mpArticles).values({
    date: TEST_DATE, content_html: "<p>x</p>", ai_text: "事业稳。财运稳。感情稳。",
    card_image_path: "", ...overrides,
  }).run();
}

function fakeMpt(overrides: Partial<MptClient> = {}): MptClient {
  return {
    submit: vi.fn().mockResolvedValue("task-1"),
    poll: vi.fn().mockResolvedValue(undefined),
    download: vi.fn().mockImplementation(async (_id: string, dest: string) => {
      await fs.mkdir(path.dirname(dest), { recursive: true });
      await fs.writeFile(dest, "MP4");
    }),
    ...overrides,
  };
}

const okAi = async () => ({ text: "口播稿正文，我是问山。", tokensUsed: 1 });
const okMaterials = async () => ["/MoneyPrinterTurbo/storage/local_videos/a.mp4"];
// 文章兜底注入 no-op：TEST_DATE 行由 seedArticle 控制，不让真实 ensureTodayArticle 走 AI
const noopEnsure = async () => {};

beforeEach(() => vi.stubEnv("MPT_API_BASE_URL", "http://mpt:8080"));
afterEach(async () => {
  vi.unstubAllEnvs();
  db.delete(mpArticles).where(eq(mpArticles.date, TEST_DATE)).run();
  await fs.rm(path.join(process.cwd(), `data/videos/${TEST_DATE}.mp4`), { force: true });
  await fs.rm(path.join(process.cwd(), `data/videos/${TEST_DATE}.mp4.tmp`), { force: true });
  await fs.rm(path.join(process.cwd(), `data/videos/${TEST_DATE}.mp4.cover.tmp`), { force: true });
});

describe("generateDailyVideo", () => {
  it("MPT_API_BASE_URL 未配置 → 功能关闭，不推送", async () => {
    vi.stubEnv("MPT_API_BASE_URL", "");
    const notify = vi.fn();
    const r = await generateDailyVideo(TEST_DATE, { notify });
    expect(r.created).toBe(false);
    expect(notify).not.toHaveBeenCalled();
  });

  it("成功链路：落盘 + 更新 video_path + 收尾推送", async () => {
    seedArticle();
    const notify = vi.fn().mockResolvedValue(undefined);
    const mpt = fakeMpt();
    const r = await generateDailyVideo(TEST_DATE, { ai: okAi, mpt, materials: okMaterials, notify, ensureArticle: noopEnsure });
    expect(r.created).toBe(true);
    const [row] = db.select().from(mpArticles).where(eq(mpArticles.date, TEST_DATE)).all();
    expect(row.video_path).toBe(`data/videos/${TEST_DATE}.mp4`);
    expect(notify).toHaveBeenCalledWith(TEST_DATE);
    // 干支断言：以 getDayPillar 实际输出为准，实现后跑一次取值再固化
    expect(mpt.submit).toHaveBeenCalledWith("口播稿正文，我是问山。", expect.stringMatching(/^今日运势 .{2}日$/), ["/MoneyPrinterTurbo/storage/local_videos/a.mp4"], {
      voiceName: "volcano:zh_male_wennuanahu_uranus_bigtts", // 2026-07-12 日运切豆包阿虎
    });
  });

  it("封面片头成功 → 正式路径是带片头版本，tmp 清理干净（2026-07-10 封面逻辑）", async () => {
    seedArticle();
    const notify = vi.fn().mockResolvedValue(undefined);
    const mpt = fakeMpt();
    const fakePrepend = vi.fn().mockImplementation(async (o: { outPath: string }) => {
      await fs.writeFile(o.outPath, "MP4+COVER");
      return true;
    });
    const r = await generateDailyVideo(TEST_DATE, {
      ai: okAi, mpt, materials: okMaterials, notify, ensureArticle: noopEnsure, prependCover: fakePrepend,
    });
    expect(r.created).toBe(true);
    const abs = path.join(process.cwd(), `data/videos/${TEST_DATE}.mp4`);
    expect(await fs.readFile(abs, "utf8")).toBe("MP4+COVER");
    // 封面源指向当天卡片图（2026-07-10 用户定：卡片图而非小红书封面图）；
    // TEST_DATE 无 -videocover.png → 回落带码卡片（历史日期兼容路径）
    expect(fakePrepend).toHaveBeenCalledWith(expect.objectContaining({
      coverPath: path.join(process.cwd(), `data/mp/${TEST_DATE}.png`),
    }));
    await expect(fs.access(`${abs}.tmp`)).rejects.toThrow();
    await expect(fs.access(`${abs}.cover.tmp`)).rejects.toThrow();
  });

  it("存在无二维码封面版（-videocover.png）→ 优先用它（2026-07-12 去导流特征）", async () => {
    seedArticle();
    const noQr = path.join(process.cwd(), `data/mp/${TEST_DATE}-videocover.png`);
    await fs.mkdir(path.dirname(noQr), { recursive: true });
    await fs.writeFile(noQr, "NOQR");
    try {
      const fakePrepend = vi.fn().mockImplementation(async (o: { outPath: string }) => {
        await fs.writeFile(o.outPath, "MP4+COVER");
        return true;
      });
      await generateDailyVideo(TEST_DATE, {
        ai: okAi, mpt: fakeMpt(), materials: okMaterials,
        notify: vi.fn().mockResolvedValue(undefined), ensureArticle: noopEnsure, prependCover: fakePrepend,
      });
      expect(fakePrepend).toHaveBeenCalledWith(expect.objectContaining({ coverPath: noQr }));
    } finally {
      await fs.rm(noQr, { force: true });
    }
  });

  it("封面片头失败（false）→ 回落原片，生成照常成功", async () => {
    seedArticle();
    const notify = vi.fn().mockResolvedValue(undefined);
    const mpt = fakeMpt();
    const r = await generateDailyVideo(TEST_DATE, {
      ai: okAi, mpt, materials: okMaterials, notify, ensureArticle: noopEnsure,
      prependCover: vi.fn().mockResolvedValue(false),
    });
    expect(r.created).toBe(true);
    const abs = path.join(process.cwd(), `data/videos/${TEST_DATE}.mp4`);
    expect(await fs.readFile(abs, "utf8")).toBe("MP4");
  });

  it("prependCover 违约抛错 → 同样回落原片不毁生成", async () => {
    seedArticle();
    const notify = vi.fn().mockResolvedValue(undefined);
    const mpt = fakeMpt();
    const r = await generateDailyVideo(TEST_DATE, {
      ai: okAi, mpt, materials: okMaterials, notify, ensureArticle: noopEnsure,
      prependCover: vi.fn().mockRejectedValue(new Error("boom")),
    });
    expect(r.created).toBe(true);
    const abs = path.join(process.cwd(), `data/videos/${TEST_DATE}.mp4`);
    expect(await fs.readFile(abs, "utf8")).toBe("MP4");
  });

  it("幂等：video_path 非空且非 force → 短路，不调 MPT 也不推送", async () => {
    seedArticle({ video_path: `data/videos/${TEST_DATE}.mp4` });
    const mpt = fakeMpt();
    const notify = vi.fn();
    const r = await generateDailyVideo(TEST_DATE, { ai: okAi, mpt, materials: okMaterials, notify, ensureArticle: noopEnsure });
    expect(r.created).toBe(false);
    expect(mpt.submit).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
  });

  it("MPT poll 失败 → 不外抛、video_path 空、仍推送（失败态消息）", async () => {
    seedArticle();
    const notify = vi.fn().mockResolvedValue(undefined);
    const mpt = fakeMpt({ poll: vi.fn().mockRejectedValue(new Error("MPT 任务失败")) });
    const r = await generateDailyVideo(TEST_DATE, { ai: okAi, mpt, materials: okMaterials, notify, ensureArticle: noopEnsure });
    expect(r.created).toBe(false);
    const [row] = db.select().from(mpArticles).where(eq(mpArticles.date, TEST_DATE)).all();
    expect(row.video_path).toBe("");
    expect(notify).toHaveBeenCalledWith(TEST_DATE);
  });

  it("素材列举失败 → 不外抛且不 submit，仍推送", async () => {
    seedArticle();
    const mpt = fakeMpt();
    const notify = vi.fn();
    const r = await generateDailyVideo(TEST_DATE, {
      ai: okAi, mpt, materials: async () => { throw new Error("ENOENT"); }, notify, ensureArticle: noopEnsure,
    });
    expect(r.created).toBe(false);
    expect(mpt.submit).not.toHaveBeenCalled();
    expect(notify).toHaveBeenCalledWith(TEST_DATE);
  });

  it("文章行缺失（ensure 后仍无）→ 放弃且仍推送（推送函数自己会发警示）", async () => {
    db.delete(mpArticles).where(eq(mpArticles.date, TEST_DATE)).run();
    const mpt = fakeMpt();
    const notify = vi.fn();
    const r = await generateDailyVideo(TEST_DATE, { ai: okAi, mpt, materials: okMaterials, notify, ensureArticle: noopEnsure });
    expect(r.created).toBe(false);
    expect(mpt.submit).not.toHaveBeenCalled();
    expect(notify).toHaveBeenCalledWith(TEST_DATE);
  });

  it("force 重生成 download 半途失败 → 旧片不损坏、video_path 不变、无 tmp 残留", async () => {
    const rel = `data/videos/${TEST_DATE}.mp4`;
    const abs = path.join(process.cwd(), rel);
    seedArticle({ video_path: rel });
    await fs.mkdir(path.dirname(abs), { recursive: true });
    await fs.writeFile(abs, "OLD"); // 已有好视频
    const notify = vi.fn().mockResolvedValue(undefined);
    const mpt = fakeMpt({
      download: vi.fn().mockImplementation(async (_id: string, dest: string) => {
        await fs.mkdir(path.dirname(dest), { recursive: true });
        await fs.writeFile(dest, "HALF"); // 写了一半
        throw new Error("connection reset");
      }),
    });
    const r = await generateDailyVideo(TEST_DATE, {
      force: true, ai: okAi, mpt, materials: okMaterials, notify, ensureArticle: noopEnsure,
    });
    expect(r.created).toBe(false);
    // 旧片原样保留：download 必须写 tmp，失败不碰正式路径
    expect(await fs.readFile(abs, "utf8")).toBe("OLD");
    const [row] = db.select().from(mpArticles).where(eq(mpArticles.date, TEST_DATE)).all();
    expect(row.video_path).toBe(rel);
    // tmp 残留已清理
    await expect(fs.access(`${abs}.tmp`)).rejects.toThrow();
    expect(notify).toHaveBeenCalledWith(TEST_DATE);
  });

  it("in-flight：并发第二次调用直接返回 created=false 不重复 submit 且不推送", async () => {
    seedArticle();
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const mpt = fakeMpt({ poll: vi.fn().mockImplementation(() => gate) });
    const notify = vi.fn().mockResolvedValue(undefined);
    const p1 = generateDailyVideo(TEST_DATE, { ai: okAi, mpt, materials: okMaterials, notify, ensureArticle: noopEnsure });
    // 等到 p1 真正推进到 submit（而非仅仅 isVideoInFlight() 已置 true）再发第二次调用：
    // isVideoInFlight() 在 p1 第一个 await 之前就已同步置 true，但 p1 走到 submit 前还要经过
    // ensureArticle / buildVideoScript(内部又 await ai()) / materials 好几跳微任务；
    // 若只等 isVideoInFlight()，微任务排队顺序会让本行断言抢在 p1 到达 submit 之前跑完（确定性 race，非偶发）。
    await vi.waitFor(() => expect(mpt.submit).toHaveBeenCalled());
    expect(isVideoInFlight()).toBe(true);
    const r2 = await generateDailyVideo(TEST_DATE, { ai: okAi, mpt, materials: okMaterials, notify, ensureArticle: noopEnsure });
    expect(r2.created).toBe(false);
    expect(mpt.submit).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledTimes(0); // 第二次调用不推送；第一次尚未收尾
    release();
    await p1;
    expect(isVideoInFlight()).toBe(false);
    expect(notify).toHaveBeenCalledTimes(1);
  });
});
