import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("node:fs/promises", () => ({
  default: { readFile: vi.fn() },
}));

import fs from "node:fs/promises";
import { GET } from "./route";
import { assetToken } from "@/lib/mp/asset-token";

const DATE = "2026-07-08";
beforeEach(() => vi.stubEnv("SESSION_SECRET", "test-secret"));
afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

function call(query: string, headers: Record<string, string> = {}): Promise<Response> {
  const req = new Request(`http://x/api/mp-assets/${DATE}?${query}`, { headers });
  return GET(req, { params: Promise.resolve({ date: DATE }) });
}

describe("GET /api/mp-assets/[date]", () => {
  it("token 缺失/错误/日期不符 → 404（掩护，不区分原因）", async () => {
    expect((await call("v=card")).status).toBe(404);
    expect((await call(`v=card&token=${"0".repeat(32)}`)).status).toBe(404);
    expect((await call(`v=card&token=${assetToken("2026-07-09")}`)).status).toBe(404);
  });

  it("v 非法 → 404", async () => {
    expect((await call(`v=evil&token=${assetToken(DATE)}`)).status).toBe(404);
  });

  it("card/xhs：读 data/mp png，content-type image/png", async () => {
    vi.mocked(fs.readFile).mockResolvedValue(Buffer.from("PNG"));
    const r = await call(`v=card&token=${assetToken(DATE)}`);
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toBe("image/png");
    expect(String(vi.mocked(fs.readFile).mock.calls[0][0]).replace(/\\/g, "/")).toContain(`data/mp/${DATE}.png`);
    await call(`v=xhs&token=${assetToken(DATE)}`);
    expect(String(vi.mocked(fs.readFile).mock.calls[1][0]).replace(/\\/g, "/")).toContain(`data/mp/${DATE}-xhs.png`);
  });

  it("video 无 Range → 200 全量 video/mp4 + accept-ranges", async () => {
    vi.mocked(fs.readFile).mockResolvedValue(Buffer.from("0123456789"));
    const r = await call(`v=video&token=${assetToken(DATE)}`);
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toBe("video/mp4");
    expect(r.headers.get("accept-ranges")).toBe("bytes");
    expect(await r.text()).toBe("0123456789");
  });

  it("video 带 Range → 206 + content-range 片段；开区间 bytes=8-", async () => {
    vi.mocked(fs.readFile).mockResolvedValue(Buffer.from("0123456789"));
    const r = await call(`v=video&token=${assetToken(DATE)}`, { range: "bytes=2-5" });
    expect(r.status).toBe(206);
    expect(r.headers.get("content-range")).toBe("bytes 2-5/10");
    expect(await r.text()).toBe("2345");
    const r2 = await call(`v=video&token=${assetToken(DATE)}`, { range: "bytes=8-" });
    expect(await r2.text()).toBe("89");
  });

  it("Range 越界 → 416", async () => {
    vi.mocked(fs.readFile).mockResolvedValue(Buffer.from("0123456789"));
    const r = await call(`v=video&token=${assetToken(DATE)}`, { range: "bytes=99-" });
    expect(r.status).toBe(416);
  });

  it("xz-cover：读 data/mp/{date}-xz.png，content-type image/png", async () => {
    vi.mocked(fs.readFile).mockResolvedValue(Buffer.from("PNG"));
    const r = await call(`v=xz-cover&token=${assetToken(DATE)}`);
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toBe("image/png");
    expect(String(vi.mocked(fs.readFile).mock.calls[0][0]).replace(/\\/g, "/")).toContain(`data/mp/${DATE}-xz.png`);
  });

  it("xz-video：读 data/videos/{date}-xz.mp4，content-type video/mp4，支持 Range", async () => {
    vi.mocked(fs.readFile).mockResolvedValue(Buffer.from("0123456789"));
    const r = await call(`v=xz-video&token=${assetToken(DATE)}`);
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toBe("video/mp4");
    expect(String(vi.mocked(fs.readFile).mock.calls[0][0]).replace(/\\/g, "/")).toContain(`data/videos/${DATE}-xz.mp4`);
    expect(await r.text()).toBe("0123456789");
    // <video> 拖进度条依赖 Range，xz-video 与 video 同语义
    const r2 = await call(`v=xz-video&token=${assetToken(DATE)}`, { range: "bytes=2-5" });
    expect(r2.status).toBe(206);
    expect(r2.headers.get("content-range")).toBe("bytes 2-5/10");
    expect(await r2.text()).toBe("2345");
  });

  it("xreact-cover/xreact-video：反应梗线直链变体（2026-07-14）", async () => {
    vi.mocked(fs.readFile).mockResolvedValue(Buffer.from("0123456789"));
    const cover = await call(`v=xreact-cover&token=${assetToken(DATE)}`);
    expect(cover.headers.get("content-type")).toBe("image/png");
    expect(String(vi.mocked(fs.readFile).mock.calls[0][0]).replace(/\\/g, "/")).toContain(`data/mp/${DATE}-xzreact.png`);
    const video = await call(`v=xreact-video&token=${assetToken(DATE)}`, { range: "bytes=2-5" });
    expect(video.status).toBe(206);
    expect(video.headers.get("content-range")).toBe("bytes 2-5/10");
    expect(String(vi.mocked(fs.readFile).mock.calls[1][0]).replace(/\\/g, "/")).toContain(`data/videos/${DATE}-xzreact.mp4`);
  });

  it("dl=1 → Content-Disposition attachment（钉钉下载链接强制下载而非 inline 播放）", async () => {
    vi.mocked(fs.readFile).mockResolvedValue(Buffer.from("0123456789"));
    const r = await call(`v=xreact-video&token=${assetToken(DATE)}&dl=1`);
    expect(r.headers.get("content-disposition")).toBe(`attachment; filename="${DATE}-xzreact.mp4"`);
    // 带 Range 的下载分段同样带 attachment
    const r2 = await call(`v=video&token=${assetToken(DATE)}&dl=1`, { range: "bytes=2-5" });
    expect(r2.status).toBe(206);
    expect(r2.headers.get("content-disposition")).toBe(`attachment; filename="${DATE}.mp4"`);
    // 不带 dl → 无 disposition（inline，admin <video> 正常播放）
    const r3 = await call(`v=video&token=${assetToken(DATE)}`);
    expect(r3.headers.get("content-disposition")).toBeNull();
  });

  it("文件缺失 → 404", async () => {
    vi.mocked(fs.readFile).mockRejectedValue(Object.assign(new Error("ENOENT"), { code: "ENOENT" }));
    expect((await call(`v=video&token=${assetToken(DATE)}`)).status).toBe(404);
  });
});
