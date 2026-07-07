import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { VideoRegenerateButton } from "./VideoRegenerateButton";

beforeEach(() => {
  vi.clearAllMocks();
});

describe("VideoRegenerateButton", () => {
  it("202 → POST 带 date + 显示已开始生成提示", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ accepted: true }), { status: 202 })),
    );
    render(<VideoRegenerateButton date="2026-07-08" />);

    fireEvent.click(screen.getByRole("button", { name: "重新生成视频" }));

    await waitFor(() => expect(screen.getByText(/约 15 分钟/)).toBeTruthy());
    expect(global.fetch).toHaveBeenCalledWith(
      "/api/admin/mp-daily/video/regenerate",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ date: "2026-07-08" }),
      }),
    );
  });

  it("409 → 提示已有任务进行中；缺省 date POST 空 body 对象", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 409 })));
    render(<VideoRegenerateButton />);

    fireEvent.click(screen.getByRole("button", { name: "重新生成视频" }));

    await waitFor(() => expect(screen.getByText(/进行中/)).toBeTruthy());
    expect(global.fetch).toHaveBeenCalledWith(
      "/api/admin/mp-daily/video/regenerate",
      expect.objectContaining({ body: JSON.stringify({}) }),
    );
  });

  it("其他状态码 → 显示触发失败 HTTP 码且 busy 复位", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 500 })));
    render(<VideoRegenerateButton />);

    fireEvent.click(screen.getByRole("button", { name: "重新生成视频" }));

    await waitFor(() => expect(screen.getByText("触发失败：HTTP 500")).toBeTruthy());
    const btn = screen.getByRole("button", { name: "重新生成视频" });
    expect(btn).not.toBeDisabled();
  });

  it("网络错误 → 显示网络错误提示", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("network down");
      }),
    );
    render(<VideoRegenerateButton />);

    fireEvent.click(screen.getByRole("button", { name: "重新生成视频" }));

    await waitFor(() => expect(screen.getByText("触发失败：网络错误")).toBeTruthy());
  });
});
