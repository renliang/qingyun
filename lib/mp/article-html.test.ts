import { describe, expect, it } from "vitest";
import { renderArticleHtml } from "./article-html";
import type { ArticleContent } from "./article-content";

const content: ArticleContent = {
  date: "2026-07-07",
  ganzhi: "甲子",
  yi: ["祭祀", "出行"],
  ji: ["动土"],
  attributes: {
    color: { name: "雾烟蓝", hex: "#A4B8E8" }, direction: "正北",
    hour: { branch: "申", range: "15:00-17:00" }, number: 6,
    flower: "白茉莉", item: "钥匙扣", accessory: "银饰", food: "汤面",
  },
  aiText: "事业：稳。\n财运：顺。\n感情：和。",
  degraded: false,
};

describe("renderArticleHtml", () => {
  const html = renderArticleHtml(content);
  it("全 inline-style，无 class 无外链资源", () => {
    expect(html).not.toMatch(/class=/);
    expect(html).not.toMatch(/<img/);
    expect(html).not.toMatch(/<link|<script/);
    expect(html).toMatch(/^<section style=/);
  });
  it("包含全部数据段", () => {
    for (const s of ["2026-07-07", "甲子", "祭祀", "动土", "雾烟蓝", "正北", "15:00-17:00", "事业"]) {
      expect(html).toContain(s);
    }
  });
  it("AI 文案换行转 <p> 段落", () => {
    expect(html).toContain("<p");
    expect(html).not.toContain("\n财运");
  });
  it("空宜忌降级为「无」", () => {
    const empty = renderArticleHtml({ ...content, yi: [], ji: [] });
    expect(empty).toContain("宜：无");
    expect(empty).toContain("忌：无");
  });
  it("HTML 转义：aiText 里的尖括号不注入", () => {
    const evil = renderArticleHtml({ ...content, aiText: "<script>alert(1)</script>" });
    expect(evil).not.toContain("<script>");
    expect(evil).toContain("&lt;script&gt;");
  });
});
