import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { CopyArticleButton } from "./CopyArticleButton";

/** jsdom 没有 ClipboardItem / navigator.clipboard，逐测试 stub */
class FakeClipboardItem {
  constructor(public items: Record<string, Blob>) {}
}

const clipboardWrite = vi.fn();
const alertMock = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("ClipboardItem", FakeClipboardItem);
  vi.stubGlobal("alert", alertMock);
  Object.defineProperty(navigator, "clipboard", {
    value: { write: clipboardWrite },
    configurable: true,
  });
  document.execCommand = vi.fn(() => true);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("CopyArticleButton", () => {
  it("clipboard.write 成功 → 按钮文案变 已复制 ✓", async () => {
    clipboardWrite.mockResolvedValue(undefined);
    render(<CopyArticleButton html="<p>你好</p>" />);

    fireEvent.click(screen.getByRole("button", { name: "复制全文" }));

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "已复制 ✓" })).toBeInTheDocument();
    });
    expect(clipboardWrite).toHaveBeenCalledTimes(1);
    expect(document.execCommand).not.toHaveBeenCalled();
  });

  it("clipboard.write reject → execCommand 降级被调用且不抛错", async () => {
    clipboardWrite.mockRejectedValue(new Error("denied"));
    render(<CopyArticleButton html="<p>你好</p>" />);

    fireEvent.click(screen.getByRole("button", { name: "复制全文" }));

    await waitFor(() => {
      expect(document.execCommand).toHaveBeenCalledWith("copy");
    });
    // 降级成功仍显示已复制反馈，无未捕获错误
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "已复制 ✓" })).toBeInTheDocument();
    });
    expect(alertMock).not.toHaveBeenCalled();
  });

  it("clipboard.write reject 且 execCommand 返回 false → alert 提示手动复制，不显示已复制", async () => {
    clipboardWrite.mockRejectedValue(new Error("denied"));
    document.execCommand = vi.fn(() => false);
    render(<CopyArticleButton html="<p>你好</p>" />);

    fireEvent.click(screen.getByRole("button", { name: "复制全文" }));

    await waitFor(() => {
      expect(alertMock).toHaveBeenCalledWith("复制失败，请手动全选预览区内容复制");
    });
    expect(screen.getByRole("button", { name: "复制全文" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "已复制 ✓" })).not.toBeInTheDocument();
  });

  it("clipboard.write 与 execCommand 都失败 → alert 提示手动复制，不显示已复制", async () => {
    clipboardWrite.mockRejectedValue(new Error("denied"));
    document.execCommand = vi.fn(() => {
      throw new Error("unsupported");
    });
    render(<CopyArticleButton html="<p>你好</p>" />);

    fireEvent.click(screen.getByRole("button", { name: "复制全文" }));

    await waitFor(() => {
      expect(alertMock).toHaveBeenCalledWith("复制失败，请手动全选预览区内容复制");
    });
    expect(screen.getByRole("button", { name: "复制全文" })).toBeInTheDocument();
  });
});
