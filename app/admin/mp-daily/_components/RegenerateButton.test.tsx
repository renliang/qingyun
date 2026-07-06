import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { RegenerateButton } from "./RegenerateButton";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh, push: vi.fn() }),
}));

const alertMock = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("alert", alertMock);
});

describe("RegenerateButton", () => {
  it("fetch 200 → POST 带 date + router.refresh 被调", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 })),
    );
    render(<RegenerateButton date="2026-07-06" />);

    fireEvent.click(screen.getByRole("button", { name: "重新生成" }));

    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
    expect(global.fetch).toHaveBeenCalledWith(
      "/api/admin/mp-daily/regenerate",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ date: "2026-07-06" }),
      }),
    );
    expect(alertMock).not.toHaveBeenCalled();
  });

  it("fetch 非 ok → alert 被调且 busy 复位（按钮回到可点状态）", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(null, { status: 500 })),
    );
    render(<RegenerateButton date="2026-07-06" />);

    fireEvent.click(screen.getByRole("button", { name: "重新生成" }));

    await waitFor(() => {
      expect(alertMock).toHaveBeenCalledWith("重新生成失败：HTTP 500");
    });
    await waitFor(() => {
      const btn = screen.getByRole("button", { name: "重新生成" });
      expect(btn).not.toBeDisabled();
    });
  });

  it("label prop 覆盖文案；缺省 date POST 空 body 对象", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 })),
    );
    render(<RegenerateButton label="生成今日文章" />);

    fireEvent.click(screen.getByRole("button", { name: "生成今日文章" }));

    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
    expect(global.fetch).toHaveBeenCalledWith(
      "/api/admin/mp-daily/regenerate",
      expect.objectContaining({ body: JSON.stringify({}) }),
    );
  });
});
