import type { DivinationDim } from "./slips";

/**
 * 维度 ↔ URL 短 slug（分享落地页 /s/[n]?d=<slug>）
 *
 * 刻意不用中文维度名进 URL：percent-encode 后 URL 长 3 倍，
 * 108px 签图 QR 的模块密度会逼近可扫极限（spec B1）。
 */
export const DIM_TO_SLUG = {
  综合运势: "overall",
  事业学业: "career",
  财运: "wealth",
  感情姻缘: "love",
  人际贵人: "social",
  平安健康: "health",
} as const satisfies Record<DivinationDim, string>;

export type DimSlug = (typeof DIM_TO_SLUG)[DivinationDim];

const SLUG_TO_DIM: Readonly<Record<string, DivinationDim>> = Object.fromEntries(
  (Object.entries(DIM_TO_SLUG) as [DivinationDim, DimSlug][]).map(([dim, slug]) => [
    slug,
    dim,
  ]),
);

export function slugOfDim(dim: DivinationDim): DimSlug {
  return DIM_TO_SLUG[dim];
}

/** 非法/缺失 slug 降级综合运势 — 与 slip-image 对非法 category 的容错一致（spec B3） */
export function dimOfSlug(slug: string | null | undefined): DivinationDim {
  if (!slug) return "综合运势";
  return SLUG_TO_DIM[slug] ?? "综合运势";
}
