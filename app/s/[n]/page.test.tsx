import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";

vi.mock("server-only", () => ({}));

// headers()：无 cookie（匿名访客视角）
const headersMock = vi.fn(async () => new Headers());
vi.mock("next/headers", () => ({ headers: () => headersMock() }));

// notFound()：抛哨兵错误以便断言（真实 next 行为也是 throw）
const NOT_FOUND = new Error("NEXT_NOT_FOUND");
vi.mock("next/navigation", () => ({
  notFound: vi.fn(() => {
    throw NOT_FOUND;
  }),
}));

const { default: SharedSlipPage, generateMetadata } = await import("./page");
const { getSlip } = await import("@/lib/divination/slips");

function props(n: string, d?: string) {
  return {
    params: Promise.resolve({ n }),
    searchParams: Promise.resolve({ d }),
  };
}

describe("/s/[n] 签文承接页", () => {
  let info: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    info = vi.spyOn(console, "info").mockImplementation(() => {});
    return () => info.mockRestore();
  });

  it("正常渲染：签号 / 等级 / 签题 / 签诗 / 当前维度解读 / CTA href", async () => {
    const slip = getSlip(7);
    render(await SharedSlipPage(props("7", "career")));

    expect(screen.getByText(`第 ${slip.number} 签`)).toBeInTheDocument();
    expect(screen.getByText(slip.level)).toBeInTheDocument();
    expect(screen.getByText(slip.title)).toBeInTheDocument();
    expect(screen.getByText(slip.poem)).toBeInTheDocument();
    expect(
      screen.getByText(slip.categoryReadings["事业学业"]),
    ).toBeInTheDocument();

    const cta = screen.getByRole("link", { name: /我也求一签/ });
    expect(cta).toHaveAttribute("href", "/s/7/go?d=career");
  });

  it("d 非法 → 降级综合运势（不 404）", async () => {
    const slip = getSlip(7);
    render(await SharedSlipPage(props("7", "bogus")));
    expect(
      screen.getByText(slip.categoryReadings["综合运势"]),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /我也求一签/ })).toHaveAttribute(
      "href",
      "/s/7/go?d=overall",
    );
  });

  it("n 越界 / 非数字 → notFound", async () => {
    await expect(SharedSlipPage(props("0"))).rejects.toThrow("NEXT_NOT_FOUND");
    await expect(SharedSlipPage(props("101"))).rejects.toThrow("NEXT_NOT_FOUND");
    await expect(SharedSlipPage(props("abc"))).rejects.toThrow("NEXT_NOT_FOUND");
  });

  it("匿名访问打 landing 埋点行", async () => {
    render(await SharedSlipPage(props("7", "career")));
    expect(info).toHaveBeenCalledWith("[slip-share] landing slip=7 d=career");
  });

  it("generateMetadata：标题含签号等级签题，og:image 指向签图 API", async () => {
    const slip = getSlip(7);
    const meta = await generateMetadata(props("7", "wealth"));
    expect(meta.title).toContain(`第 ${slip.number} 签`);
    expect(meta.title).toContain(slip.title);
    expect(meta.description).toBe(slip.poem);
    const og = meta.openGraph?.images;
    expect(JSON.stringify(og)).toContain(
      `/api/divination/slip-image/7?category=${encodeURIComponent("财运")}`,
    );
  });

  it("generateMetadata：非法 n 不炸，回退站名", async () => {
    const meta = await generateMetadata(props("999"));
    expect(meta.title).toBe("轻运 AI");
  });
});
