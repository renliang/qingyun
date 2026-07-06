import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// share-metrics.ts → session.ts imports "server-only"；jsdom 下 stub 掉
vi.mock("server-only", () => ({}));

const { logSlipImageView, refererHost, logShareLandingView, logShareCta, logShareConvert } = await import("./share-metrics");

describe("refererHost", () => {
  it("null referer → direct（扫码/直接粘链）", () => {
    expect(refererHost(null)).toBe("direct");
  });

  it("正常 referer 取 host", () => {
    expect(refererHost("https://mp.weixin.qq.com/s/abc")).toBe("mp.weixin.qq.com");
    expect(refererHost("http://192.144.226.27:3000/chat")).toBe("192.144.226.27:3000");
  });

  it("非法 referer → invalid", () => {
    expect(refererHost("not a url")).toBe("invalid");
  });
});

describe("logSlipImageView (A0 埋点)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("无 cookie → 记点并打 [slip-share] 行", () => {
    const spy = vi.spyOn(console, "info").mockImplementation(() => {});
    const logged = logSlipImageView({
      slipNumber: 7,
      category: "综合运势",
      referer: "https://mp.weixin.qq.com/s/x",
      cookieHeader: null,
    });
    expect(logged).toBe(true);
    expect(spy).toHaveBeenCalledWith(
      expect.stringContaining("[slip-share] view slip=7 category=综合运势 referer=mp.weixin.qq.com"),
    );
  });

  it("有 session cookie → 不记点（登录用户看自己签图不算传播）", () => {
    const spy = vi.spyOn(console, "info").mockImplementation(() => {});
    const logged = logSlipImageView({
      slipNumber: 7,
      referer: null,
      cookieHeader: "qy_uid=abc-123; other=1",
    });
    expect(logged).toBe(false);
    expect(spy).not.toHaveBeenCalled();
  });

  it("无 category → 打 '-' 占位", () => {
    const spy = vi.spyOn(console, "info").mockImplementation(() => {});
    logSlipImageView({ slipNumber: 42, referer: null, cookieHeader: null });
    expect(spy).toHaveBeenCalledWith(
      expect.stringContaining("[slip-share] view slip=42 category=- referer=direct"),
    );
  });

  it("cookie 里无 qy_uid（如仅第三方 cookie）→ 视为未登录，记点", () => {
    const spy = vi.spyOn(console, "info").mockImplementation(() => {});
    const logged = logSlipImageView({
      slipNumber: 1,
      referer: null,
      cookieHeader: "_ga=GA1.1; foo=bar",
    });
    expect(logged).toBe(true);
    expect(spy).toHaveBeenCalled();
  });
});

describe("share-metrics — landing / cta / convert（A0 漏斗后三段）", () => {
  let info: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    info = vi.spyOn(console, "info").mockImplementation(() => {});
  });
  afterEach(() => {
    info.mockRestore();
  });

  it("landing：无 session 记一行 [slip-share] landing", () => {
    const logged = logShareLandingView({
      slipNumber: 7,
      dimSlug: "career",
      cookieHeader: null,
    });
    expect(logged).toBe(true);
    expect(info).toHaveBeenCalledWith(
      "[slip-share] landing slip=7 d=career",
    );
  });

  it("landing：带 session cookie 不记（自己看自己不算回流）", () => {
    const logged = logShareLandingView({
      slipNumber: 7,
      dimSlug: "career",
      cookieHeader: "qy_uid=abc-123",
    });
    expect(logged).toBe(false);
    expect(info).not.toHaveBeenCalled();
  });

  it("cta：登录/未登录都记，session=0/1 区分，返回登录态供跳转分流", () => {
    expect(
      logShareCta({ slipNumber: 7, dimSlug: "overall", cookieHeader: null }),
    ).toBe(false);
    expect(info).toHaveBeenCalledWith(
      "[slip-share] cta slip=7 d=overall session=0",
    );

    expect(
      logShareCta({
        slipNumber: 7,
        dimSlug: "overall",
        cookieHeader: "qy_uid=abc-123",
      }),
    ).toBe(true);
    expect(info).toHaveBeenCalledWith(
      "[slip-share] cta slip=7 d=overall session=1",
    );
  });

  it("convert：记 action，不传 src 默认 share（向后兼容既有调用点）", () => {
    logShareConvert("update");
    expect(info).toHaveBeenCalledWith(
      "[slip-share] convert action=update src=share",
    );
  });

  it("logShareConvert 日志行带 src 渠道", () => {
    logShareConvert("create", "mp");
    expect(info.mock.calls[0][0]).toContain("[slip-share] convert");
    expect(info.mock.calls[0][0]).toContain("src=mp");
    expect(info.mock.calls[0][0]).toContain("action=create");
  });
});
