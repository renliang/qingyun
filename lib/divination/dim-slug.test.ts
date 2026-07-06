import { describe, it, expect } from "vitest";
import { DIM_TO_SLUG, slugOfDim, dimOfSlug } from "./dim-slug";
import { DIVINATION_DIMS } from "./slips";

describe("dim-slug", () => {
  it("6 个维度各有唯一 slug，且都是短 ASCII", () => {
    const slugs = DIVINATION_DIMS.map((d) => DIM_TO_SLUG[d]);
    expect(new Set(slugs).size).toBe(6);
    for (const s of slugs) {
      expect(s).toMatch(/^[a-z]{4,8}$/);
    }
  });

  it("slugOfDim ↔ dimOfSlug 双向一致", () => {
    for (const dim of DIVINATION_DIMS) {
      expect(dimOfSlug(slugOfDim(dim))).toBe(dim);
    }
  });

  it("综合运势 → overall（QR/落地页缺省维度的锚定断言）", () => {
    expect(slugOfDim("综合运势")).toBe("overall");
  });

  it("非法 / 缺失 slug 降级综合运势（展示性参数不 404）", () => {
    expect(dimOfSlug("bogus")).toBe("综合运势");
    expect(dimOfSlug(null)).toBe("综合运势");
    expect(dimOfSlug(undefined)).toBe("综合运势");
    expect(dimOfSlug("")).toBe("综合运势");
    // 中文全名不是 slug，同样降级（URL 协议只认 slug）
    expect(dimOfSlug("财运")).toBe("综合运势");
  });
});
