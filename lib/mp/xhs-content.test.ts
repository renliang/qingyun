import { describe, expect, it } from "vitest";
import { buildXhsNote, parseXhsPlainText, buildXhsInteractiveNote } from "./xhs-content";
import type { ArticleContent } from "./article-content";

const content: ArticleContent = {
  date: "2026-07-07",
  ganzhi: "甲子",
  yi: ["祭祀", "出行"], ji: ["动土"],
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
  it("话题标签固定组，不含 #玄学日常（2026-07-10 违规整改）", () => {
    expect(note.tags).toContain("#今日运势");
    expect(note.tags).toContain("#每日黄历");
    expect(note.tags).not.toContain("玄学");
  });
  it("toPlainText 拼成一段可直接粘贴的文本（标题+正文+标签）", () => {
    const t = buildXhsNote(content).toPlainText();
    expect(t.startsWith(note.title)).toBe(true);
    expect(t).toContain("#今日运势");
  });
});

describe("buildXhsNote 题材整改（spec xhs-growth-pivot §3，2026-07-10 修订）", () => {
  const note = buildXhsNote(content);
  it("宜忌行过滤祭祀类敏感词，保留生活类词条", () => {
    expect(note.body).not.toContain("祭祀");
    expect(note.body).toContain("出行");
  });
  it("宜忌全被过滤时落回缺省词，不出现空串", () => {
    const n = buildXhsNote({ ...content, yi: ["祭祀"], ji: [] });
    expect(n.body).toContain("宜静养");
    expect(n.body).toContain("忌冒进");
  });
  it("正文靠前位置有「仅供参考」免责句", () => {
    const idx = note.body.indexOf("仅供参考");
    expect(idx).toBeGreaterThan(-1);
    expect(idx).toBeLessThan(note.body.indexOf("事业"));
  });
  it("尾句是打卡引导，不再是扣 1 回签的占卜服务式钩子", () => {
    expect(note.body).toContain("打卡");
    expect(note.body).not.toContain("扣 1");
    expect(note.body).not.toContain("签");
  });
  it("标题不用 🔮", () => {
    expect(note.title).not.toContain("🔮");
  });
});

describe("parseXhsPlainText", () => {
  it("toPlainText 往返：title/body/tags 还原", () => {
    const note = buildXhsNote(content);
    const parsed = parseXhsPlainText(note.toPlainText());
    expect(parsed).not.toBeNull();
    expect(parsed!.title).toBe(note.title);
    expect(parsed!.body).toBe(note.body.trim());
    expect(parsed!.tags).toEqual(["今日运势", "每日黄历", "传统文化", "幸运色"]);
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

describe("buildXhsInteractiveNote（2026-07-10 玩法整改：打卡/幸运色，无占卜服务）", () => {
  it("日号偶数 → 打卡帖；奇数 → 幸运色穿搭帖（确定性轮换）", () => {
    const even = buildXhsInteractiveNote({ date: "2026-07-10", ganzhi: "庚辰", colorName: "新柳绿" });
    const odd = buildXhsInteractiveNote({ date: "2026-07-09", ganzhi: "己卯", colorName: "新柳绿" });
    expect(even.kind).toBe("checkin");
    expect(odd.kind).toBe("color");
    expect(even.body).toContain("玩法");
    expect(even.body).toContain("打卡");
    expect(odd.body).toContain("玩法");
    expect(odd.body).toContain("新柳绿");
  });
  it("标题 ≤20 字、toPlainText 可被 parseXhsPlainText 还原", () => {
    const note = buildXhsInteractiveNote({ date: "2026-07-10", ganzhi: "庚辰", colorName: "新柳绿" });
    expect(note.title.length).toBeLessThanOrEqual(20);
    const parsed = parseXhsPlainText(note.toPlainText());
    expect(parsed!.title).toBe(note.title);
  });
});

describe("风控禁词（spec xhs-growth-pivot §3，2026-07-10 增补题材侧）", () => {
  const FORBIDDEN = [
    // 变现导流类（原有）
    "测算", "付费", "加微信", "私聊",
    // 题材/占卜服务类（2026-07-10 违规整改新增）
    "扣 1", "抽签", "签文", "算命", "开光", "祭祀", "祈福", "求嗣", "玄学",
  ];
  it("日运帖与互动帖全文不含禁词/IP", () => {
    const texts = [
      buildXhsNote(content).toPlainText(),
      buildXhsInteractiveNote({ date: "2026-07-10", ganzhi: "庚辰", colorName: "新柳绿" }).toPlainText(),
      buildXhsInteractiveNote({ date: "2026-07-09", ganzhi: "己卯", colorName: "新柳绿" }).toPlainText(),
    ];
    for (const t of texts) {
      for (const w of FORBIDDEN) expect(t).not.toContain(w);
      expect(t).not.toMatch(/\d+\.\d+\.\d+\.\d+/);
    }
  });
});
