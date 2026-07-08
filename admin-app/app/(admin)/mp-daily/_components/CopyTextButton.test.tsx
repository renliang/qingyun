import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, act } from "@testing-library/react";
import { CopyTextButton } from "./CopyTextButton";

const clipboardWriteText = vi.fn();
const alertMock = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("alert", alertMock);
  Object.defineProperty(navigator, "clipboard", {
    value: { writeText: clipboardWriteText },
    configurable: true,
  });
  document.execCommand = vi.fn(() => true);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("CopyTextButton", () => {
  it("clipboard.writeText 成功 → 按钮文案变 已复制 ✓", async () => {
    clipboardWriteText.mockResolvedValue(undefined);
    render(<CopyTextButton text={"标题\n\n正文"} />);

    fireEvent.click(screen.getByRole("button", { name: "复制文案" }));

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "已复制 ✓" })).toBeInTheDocument();
    });
    expect(clipboardWriteText).toHaveBeenCalledWith("标题\n\n正文");
    expect(document.execCommand).not.toHaveBeenCalled();
  });

  it("clipboard.writeText reject → execCommand 降级被调用，仍显示已复制", async () => {
    clipboardWriteText.mockRejectedValue(new Error("denied"));
    render(<CopyTextButton text="降级文案" />);

    fireEvent.click(screen.getByRole("button", { name: "复制文案" }));

    await waitFor(() => {
      expect(document.execCommand).toHaveBeenCalledWith("copy");
    });
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "已复制 ✓" })).toBeInTheDocument();
    });
    expect(alertMock).not.toHaveBeenCalled();
  });

  it("clipboard 与 execCommand 都失败 → alert 提示手动复制，不显示已复制", async () => {
    clipboardWriteText.mockRejectedValue(new Error("denied"));
    document.execCommand = vi.fn(() => false); // 返回 false 的失败形态
    render(<CopyTextButton text="失败文案" />);

    fireEvent.click(screen.getByRole("button", { name: "复制文案" }));

    await waitFor(() => {
      expect(alertMock).toHaveBeenCalledWith("复制失败，请手动全选文案复制");
    });
    expect(screen.getByRole("button", { name: "复制文案" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "已复制 ✓" })).not.toBeInTheDocument();
  });

  it("execCommand 抛错 → alert 提示手动复制，无 unhandled rejection", async () => {
    clipboardWriteText.mockRejectedValue(new Error("denied"));
    document.execCommand = vi.fn(() => {
      throw new Error("unsupported");
    });
    render(<CopyTextButton text="抛错文案" />);

    fireEvent.click(screen.getByRole("button", { name: "复制文案" }));

    await waitFor(() => {
      expect(alertMock).toHaveBeenCalledWith("复制失败，请手动全选文案复制");
    });
    expect(screen.getByRole("button", { name: "复制文案" })).toBeInTheDocument();
  });

  it("2 秒后按钮文案还原为 复制文案", async () => {
    clipboardWriteText.mockResolvedValue(undefined);
    vi.useFakeTimers({ shouldAdvanceTime: true });
    render(<CopyTextButton text="文案" />);

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "复制文案" }));
    });
    expect(screen.getByRole("button", { name: "已复制 ✓" })).toBeInTheDocument();

    await act(async () => {
      vi.advanceTimersByTime(2000);
    });
    expect(screen.getByRole("button", { name: "复制文案" })).toBeInTheDocument();
    vi.useRealTimers();
  });
});
