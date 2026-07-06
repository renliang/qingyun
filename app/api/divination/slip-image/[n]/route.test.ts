import { describe, it, expect, vi } from "vitest";

vi.mock("server-only", () => ({}));

const renderSpy = vi.fn(async (_input: { shareUrl?: string }) => Buffer.alloc(40_000));
vi.mock("@/lib/canvas/slip-render", () => ({
  renderSlipToBuffer: renderSpy,
}));

const { GET } = await import("./route");

function ctx(n: string) {
  return { params: Promise.resolve({ n }) };
}

describe("slip-image route — QR shareUrl 形态（spec B6）", () => {
  it("带 category → shareUrl = base + /s/{n}?d={slug}", async () => {
    await GET(
      new Request("http://localhost:3000/api/divination/slip-image/7?category=事业学业"),
      ctx("7"),
    );
    const input = renderSpy.mock.calls.at(-1)![0];
    expect(input.shareUrl).toMatch(/\/s\/7\?d=career$/);
  });

  it("无 category → 缺省 overall", async () => {
    await GET(
      new Request("http://localhost:3000/api/divination/slip-image/7"),
      ctx("7"),
    );
    const input = renderSpy.mock.calls.at(-1)![0];
    expect(input.shareUrl).toMatch(/\/s\/7\?d=overall$/);
  });
});
