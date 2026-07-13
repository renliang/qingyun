import { describe, expect, it } from "vitest";
import { splitSentences } from "./split";

describe("splitSentences", () => {
  it("按中文标点切句并丢标点", () => {
    expect(splitSentences("今天的关键词，是稳。先点个赞！我们明天见。")).toEqual([
      "今天的关键词", "是稳", "先点个赞", "我们明天见",
    ]);
  });

  it("英文标点/冒号/顿号/省略号/换行同样切", () => {
    expect(splitSentences("a,b.c:d、e…f\ng")).toEqual(["a", "b", "c", "d", "e", "f", "g"]);
  });

  it("数字间小数点不切（指数 98.5）", () => {
    expect(splitSentences("指数98.5，很高。")).toEqual(["指数98.5", "很高"]);
  });

  it("连续标点/首尾标点产生的空段被过滤", () => {
    expect(splitSentences("。。你好！！")).toEqual(["你好"]);
    expect(splitSentences("")).toEqual([]);
    expect(splitSentences("，。！")).toEqual([]);
  });

  it("无任何标点 → 整段一句", () => {
    expect(splitSentences("整段没有标点")).toEqual(["整段没有标点"]);
  });

  it("段间空白被 trim", () => {
    expect(splitSentences("你好， 世界 。")).toEqual(["你好", "世界"]);
  });
});
