import { describe, expect, it } from "vitest";
import { buildXhsNote, parseXhsPlainText } from "./xhs-content";
import type { ArticleContent } from "./article-content";

const content: ArticleContent = {
  date: "2026-07-07",
  ganzhi: "甲子",
  yi: ["祭祀"], ji: ["动土"],
  attributes: {
    color: { name: "雾烟蓝", hex: "#A4B8E8" }, direction: "正北",
    hour: { branch: "申", range: "15:00-17:00" }, number: 6,
    flower: "白茉莉", item: "钥匙扣", accessory: "银饰", food: "汤面",
  },
  aiText: "事业：稳步推进手头事项即可。\n财运：适合盘点与记录。\n感情：直接沟通胜过揣摩。",
  degraded: false,
};

describe("buildXhsNote", () => {
  const note = buildXhsNote(content);
  it("标题 ≤20 字且含日期要素", () => {
    expect(note.title.length).toBeLessThanOrEqual(20);
    expect(note.title).toContain("7.7");
  });
  it("正文含幸运属性与 AI 要点，无 HTML", () => {
    expect(note.body).toContain("雾烟蓝");
    expect(note.body).toContain("事业");
    expect(note.body).not.toMatch(/<[a-z]/);
  });
  it("话题标签固定组", () => {
    expect(note.tags).toContain("#今日运势");
    expect(note.tags).toContain("#每日黄历");
  });
  it("toPlainText 拼成一段可直接粘贴的文本（标题+正文+标签）", () => {
    const t = buildXhsNote(content).toPlainText();
    expect(t.startsWith(note.title)).toBe(true);
    expect(t).toContain("#今日运势");
  });
});

describe("parseXhsPlainText", () => {
  it("toPlainText 往返：title/body/tags 还原", () => {
    const note = buildXhsNote(content);
    const parsed = parseXhsPlainText(note.toPlainText());
    expect(parsed).not.toBeNull();
    expect(parsed!.title).toBe(note.title);
    expect(parsed!.body).toBe(note.body.trim());
    expect(parsed!.tags).toEqual(["今日运势", "每日黄历", "玄学日常", "幸运色"]);
  });

  it("末段非 # 开头 → 无 tags，并入 body", () => {
    const parsed = parseXhsPlainText("标题\n\n正文一\n\n正文二");
    expect(parsed).toEqual({ title: "标题", body: "正文一\n\n正文二", tags: [] });
  });

  it("空串/仅标题 → null（不猜）", () => {
    expect(parseXhsPlainText("")).toBeNull();
    expect(parseXhsPlainText("只有一行")).toBeNull();
  });
});
