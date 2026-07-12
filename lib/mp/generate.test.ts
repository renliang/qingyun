import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { mpArticles } from "@/lib/db/schema";
import { generateDailyArticle, ensureTodayArticle } from "./generate";

const TEST_DATE = "2031-01-15"; // 用遥远日期避免与真实跑批数据冲突

afterEach(() => {
  getDb().delete(mpArticles).where(eq(mpArticles.date, TEST_DATE)).run();
  for (const suffix of [".png", "-videocover.png", "-xhs.png", "-xhs-2.png", "-xhs-3.png", "-interactive.png"]) {
    fs.rmSync(path.join(process.cwd(), `data/mp/${TEST_DATE}${suffix}`), { force: true });
  }
  vi.restoreAllMocks();
});

const okAi = async () => ({ text: "事业稳。财运顺。感情和。", tokensUsed: 10 });

describe("generateDailyArticle", () => {
  it("生成落库：content_html / ai_text / card_image_path 齐备", async () => {
    const r = await generateDailyArticle(TEST_DATE, { ai: okAi });
    expect(r.created).toBe(true);
    const [row] = getDb().select().from(mpArticles).where(eq(mpArticles.date, TEST_DATE)).all();
    expect(row.content_html).toContain("<section");
    expect(row.degraded).toBe(false);
    expect(row.card_image_path).toBe(`data/mp/${TEST_DATE}.png`);
  });

  it("同批产出无二维码视频封面版（-videocover.png），renderCard 第二次以 qr:false 调用", async () => {
    const renderCard = vi.fn(async (_input: unknown, o?: { qr?: boolean }) =>
      Buffer.from(o?.qr === false ? "NOQR" : "QR"));
    const r = await generateDailyArticle(TEST_DATE, { ai: okAi, renderCard });
    expect(r.created).toBe(true);
    expect(renderCard).toHaveBeenCalledTimes(2);
    expect(renderCard.mock.calls[1][1]).toEqual({ qr: false });
    const noQr = path.join(process.cwd(), `data/mp/${TEST_DATE}-videocover.png`);
    expect(fs.readFileSync(noQr, "utf8")).toBe("NOQR");
  });

  it("视频封面版渲染失败 → 主卡片照常落库落盘", async () => {
    const renderCard = vi.fn(async (_input: unknown, o?: { qr?: boolean }) => {
      if (o?.qr === false) throw new Error("noqr boom");
      return Buffer.from("QR");
    });
    const r = await generateDailyArticle(TEST_DATE, { ai: okAi, renderCard });
    expect(r.created).toBe(true);
    const [row] = getDb().select().from(mpArticles).where(eq(mpArticles.date, TEST_DATE)).all();
    expect(row.card_image_path).toBe(`data/mp/${TEST_DATE}.png`);
    expect(fs.existsSync(path.join(process.cwd(), `data/mp/${TEST_DATE}-videocover.png`))).toBe(false);
  });

  it("幂等：已存在且非 force → 不重新生成（AI 不被调用）", async () => {
    await generateDailyArticle(TEST_DATE, { ai: okAi });
    const spy = vi.fn(okAi);
    const r = await generateDailyArticle(TEST_DATE, { ai: spy });
    expect(r.created).toBe(false);
    expect(spy).not.toHaveBeenCalled();
  });

  it("force=true → 覆盖重生成", async () => {
    await generateDailyArticle(TEST_DATE, { ai: okAi });
    const r = await generateDailyArticle(TEST_DATE, {
      ai: async () => ({ text: "新解读。", tokensUsed: 5 }), force: true,
    });
    expect(r.created).toBe(true);
    const [row] = getDb().select().from(mpArticles).where(eq(mpArticles.date, TEST_DATE)).all();
    expect(row.ai_text).toBe("新解读。");
  });

  it("卡片渲染失败 → 文章照常落库，card_image_path 空串", async () => {
    const r = await generateDailyArticle(TEST_DATE, {
      ai: okAi,
      renderCard: async () => { throw new Error("canvas boom"); },
    });
    expect(r.created).toBe(true);
    const [row] = getDb().select().from(mpArticles).where(eq(mpArticles.date, TEST_DATE)).all();
    expect(row.card_image_path).toBe("");
  });

  it("同批产出小红书素材：xhs_text 与竖图路径落库", async () => {
    const r = await generateDailyArticle(TEST_DATE, { ai: okAi });
    expect(r.created).toBe(true);
    const [row] = getDb().select().from(mpArticles).where(eq(mpArticles.date, TEST_DATE)).all();
    expect(row.xhs_text).toContain("#今日运势");
    expect(row.xhs_image_path).toBe(`data/mp/${TEST_DATE}-xhs.png`);
    expect(row.xhs_image_count).toBe(3);
    expect(row.xhs_interactive_text).toContain("玩法");
    for (const suffix of ["-xhs.png", "-xhs-2.png", "-xhs-3.png"]) {
      expect(fs.existsSync(path.join(process.cwd(), `data/mp/${TEST_DATE}${suffix}`))).toBe(true);
    }
  });

  it("小红书素材生成失败 → 不阻塞文章，字段空串", async () => {
    const r = await generateDailyArticle(TEST_DATE, {
      ai: okAi,
      renderXhsImages: async () => { throw new Error("boom"); },
    });
    expect(r.created).toBe(true);
    const [row] = getDb().select().from(mpArticles).where(eq(mpArticles.date, TEST_DATE)).all();
    expect(row.xhs_image_path).toBe("");
    expect(row.xhs_text).not.toBe(""); // 文案是纯函数不会失败，只有图会
    expect(row.xhs_image_count).toBe(0);
  });

  it("三图失败后清理半截图集：磁盘与 count=0 语义一致", async () => {
    // 预放一个假文件模拟「写盘中途失败」的残留（清理逻辑对渲染失败与写盘失败是同一个 catch）
    fs.mkdirSync(path.join(process.cwd(), "data/mp"), { recursive: true });
    fs.writeFileSync(path.join(process.cwd(), `data/mp/${TEST_DATE}-xhs.png`), "stale");
    await generateDailyArticle(TEST_DATE, {
      ai: okAi,
      renderXhsImages: async () => { throw new Error("boom"); },
    });
    for (const suffix of ["-xhs.png", "-xhs-2.png", "-xhs-3.png"]) {
      expect(fs.existsSync(path.join(process.cwd(), `data/mp/${TEST_DATE}${suffix}`))).toBe(false);
    }
  });

  it("互动帖封面失败不阻塞：文案照常落库", async () => {
    await generateDailyArticle(TEST_DATE, {
      ai: okAi,
      renderInteractiveCover: async () => { throw new Error("boom"); },
    });
    const [row] = getDb().select().from(mpArticles).where(eq(mpArticles.date, TEST_DATE)).all();
    expect(row.xhs_interactive_text).not.toBe("");
  });
});

describe("ensureTodayArticle", () => {
  it("缺行才生成（幂等复用 generateDailyArticle）", async () => {
    const spy = vi.fn(okAi);
    await ensureTodayArticle({ ai: spy, date: TEST_DATE });
    expect(spy).toHaveBeenCalledTimes(1);
    await ensureTodayArticle({ ai: spy, date: TEST_DATE });
    expect(spy).toHaveBeenCalledTimes(1);
  });
});
