import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { PublishRetryButton } from "./PublishRetryButton";

beforeEach(() => {
  vi.clearAllMocks();
});

describe("PublishRetryButton", () => {
  it("202 → POST 带 date + 显示已开始分发提示", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ accepted: true }), { status: 202 })),
    );
    render(<PublishRetryButton date="2026-07-08" />);

    fireEvent.click(screen.getByRole("button", { name: "重试分发" }));

    await waitFor(() => expect(screen.getByText(/约 10 分钟/)).toBeTruthy());
    expect(global.fetch).toHaveBeenCalledWith(
      "/api/mp-daily/publish/regenerate",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ date: "2026-07-08" }),
      }),
    );
  });

  it("409 → 提示已有任务进行中；缺省 date POST 空 body 对象", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 409 })));
    render(<PublishRetryButton />);

    fireEvent.click(screen.getByRole("button", { name: "重试分发" }));

    await waitFor(() => expect(screen.getByText(/进行中/)).toBeTruthy());
    expect(global.fetch).toHaveBeenCalledWith(
      "/api/mp-daily/publish/regenerate",
      expect.objectContaining({ body: JSON.stringify({}) }),
    );
  });

  it("其他状态码 → 显示触发失败 HTTP 码且 busy 复位", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 502 })));
    render(<PublishRetryButton />);

    fireEvent.click(screen.getByRole("button", { name: "重试分发" }));

    await waitFor(() => expect(screen.getByText("触发失败：HTTP 502")).toBeTruthy());
    const btn = screen.getByRole("button", { name: "重试分发" });
    expect(btn).not.toBeDisabled();
  });

  it("网络错误 → 显示网络错误提示", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("network down");
      }),
    );
    render(<PublishRetryButton />);

    fireEvent.click(screen.getByRole("button", { name: "重试分发" }));

    await waitFor(() => expect(screen.getByText("触发失败：网络错误")).toBeTruthy());
  });
});
