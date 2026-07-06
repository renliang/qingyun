import { afterEach, describe, expect, it, vi } from "vitest";
import { signUrl, sendMarkdown } from "./dingtalk";

afterEach(() => vi.unstubAllEnvs());

describe("signUrl", () => {
  it("加签算法与 coin alerts/dingtalk.py 对齐（固定输入快照）", () => {
    const url = signUrl("https://oapi.dingtalk.com/robot/send?access_token=tok", "SECabc", 1700000000000);
    expect(url).toContain("access_token=tok");
    expect(url).toContain("&timestamp=1700000000000&sign=");
    expect(url).toMatchSnapshot();
  });
  it("webhook 无 query 时用 ? 连接", () => {
    expect(signUrl("https://x/robot", "SECabc", 1)).toMatch(/robot\?timestamp=1&sign=/);
  });
});

describe("sendMarkdown", () => {
  it("未配置 webhook → false，且不发请求", async () => {
    vi.stubEnv("DINGTALK_WEBHOOK", "");
    const fetchFn = vi.fn();
    expect(await sendMarkdown("t", "x", { fetchFn })).toBe(false);
    expect(fetchFn).not.toHaveBeenCalled();
  });
  it("errcode=0 → true；payload 为 markdown 类型", async () => {
    const fetchFn = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ errcode: 0 }), { status: 200 }),
    );
    const ok = await sendMarkdown("标题", "**正文**", {
      webhook: "https://x/robot?access_token=t", secret: "", fetchFn,
    });
    expect(ok).toBe(true);
    const body = JSON.parse(vi.mocked(fetchFn).mock.calls[0][1]!.body as string);
    expect(body).toEqual({ msgtype: "markdown", markdown: { title: "标题", text: "**正文**" } });
  });
  it("网络错误 / errcode 非 0 → false 不抛", async () => {
    const boom = vi.fn().mockRejectedValue(new Error("net"));
    expect(await sendMarkdown("t", "x", { webhook: "https://x", secret: "", fetchFn: boom })).toBe(false);
    const denied = vi.fn().mockResolvedValue(new Response(JSON.stringify({ errcode: 310000 })));
    expect(await sendMarkdown("t", "x", { webhook: "https://x", secret: "", fetchFn: denied })).toBe(false);
  });
});
