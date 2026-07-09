import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { ReplyWorkshop } from "./ReplyWorkshop";

beforeEach(() => {
  vi.clearAllMocks();
});

/** 填签号并点「生成回复」 */
function fillSlipAndGenerate(slip: string) {
  fireEvent.change(screen.getByPlaceholderText("签号 1-100"), { target: { value: slip } });
  fireEvent.click(screen.getByRole("button", { name: "生成回复" }));
}

describe("ReplyWorkshop", () => {
  it("签号非法（abc / 101）→ 显示校验错误且不发 fetch", () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    render(<ReplyWorkshop />);

    fillSlipAndGenerate("abc");
    expect(screen.getByText("签号需为 1-100 的整数")).toBeTruthy();

    fillSlipAndGenerate("101");
    expect(screen.getByText("签号需为 1-100 的整数")).toBeTruthy();

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("成功 → POST 正确 body 并渲染 2 条回复 + 复制按钮", async () => {
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ replies: ["回复一", "回复二"], degraded: false }), { status: 200 }),
    );
    vi.stubGlobal("fetch", fetchMock);
    render(<ReplyWorkshop />);

    fillSlipAndGenerate("42");

    await waitFor(() => expect(screen.getByText("回复一")).toBeTruthy());
    expect(screen.getByText("回复二")).toBeTruthy();
    // 每条回复带一个 CopyTextButton
    expect(screen.getAllByRole("button", { name: "复制文案" })).toHaveLength(2);
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/mp-daily/xhs-reply",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ kind: "slip", slipNumber: 42 }),
      }),
    );
  });

  it("degraded:true → 显示 AI 降级横幅", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(JSON.stringify({ replies: ["模板一", "模板二"], degraded: true }), { status: 200 }),
      ),
    );
    render(<ReplyWorkshop />);

    fillSlipAndGenerate("1");

    await waitFor(() => expect(screen.getByText(/AI 降级/)).toBeTruthy());
  });

  it("HTTP 500 → 显示错误（优先上游 error 文案）；且上次的 degraded 横幅被重置", async () => {
    // 第一次：降级成功 → 横幅出现
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ replies: ["模板一"], degraded: true }), { status: 200 }),
      )
      // 第二次：500 且带上游 error → 优先显示上游文案，横幅消失
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: "主应用不可达" }), { status: 500 }),
      );
    vi.stubGlobal("fetch", fetchMock);
    render(<ReplyWorkshop />);

    fillSlipAndGenerate("7");
    await waitFor(() => expect(screen.getByText(/AI 降级/)).toBeTruthy());

    fireEvent.click(screen.getByRole("button", { name: "生成回复" }));
    await waitFor(() => expect(screen.getByText("主应用不可达")).toBeTruthy());
    expect(screen.queryByText(/AI 降级/)).toBeNull();
  });

  it("HTTP 500 无上游 error → 落回 HTTP 状态码文案", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 500 })));
    render(<ReplyWorkshop />);

    fillSlipAndGenerate("7");

    await waitFor(() => expect(screen.getByText("生成失败：HTTP 500")).toBeTruthy());
  });

  it("网络错误 → 显示网络错误文案", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("network down");
      }),
    );
    render(<ReplyWorkshop />);

    fillSlipAndGenerate("7");

    await waitFor(() => expect(screen.getByText("生成失败：网络错误")).toBeTruthy());
  });
});
