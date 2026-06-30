import { describe, it, expect, vi, beforeEach } from "vitest";
import { render } from "@testing-library/react";

// Regression: ISSUE-001 — /chat 未登录时崩溃（cookies().set 在 Server Component 渲染期）
// Found by /qa on 2026-06-30
// Report: .gstack/qa-reports/qa-report-localhost-2026-06-30.md
//
// ChatPage 曾用 ensureUserId()，无 cookie 时 cookies().set() 铸匿名用户，触发
// Next.js "Cookies can only be modified in a Server Action or Route Handler"，
// 整页崩到错误边界。修复：改用 requireUserId() + catch UnauthenticatedError →
// <LoginGate />（与首页/me/fortune 一致，渲染期只读 cookie 不写）。

const h = vi.hoisted(() => {
  class UnauthenticatedError extends Error {
    constructor() {
      super("用户会话不存在，请刷新页面");
      this.name = "UnauthenticatedError";
    }
  }
  return {
    UnauthenticatedError,
    requireUserId: vi.fn(),
    // ensureUserId 故意抛 —— 若 ChatPage 仍在用它，未登录路径会调到并暴露回归。
    ensureUserId: vi.fn(async () => {
      throw new Error("ensureUserId must NOT be called from a Server Component (ISSUE-001)");
    }),
    dbSelect: vi.fn(),
  };
});

vi.mock("server-only", () => ({}));

vi.mock("@/lib/auth/session", () => ({
  requireUserId: h.requireUserId,
  ensureUserId: h.ensureUserId,
  UnauthenticatedError: h.UnauthenticatedError,
}));

vi.mock("@/components/auth/LoginGate", () => ({
  LoginGate: () => <div data-testid="login-gate">请先登录</div>,
}));

vi.mock("@/components/layout", () => ({
  AppHeader: () => <div data-testid="app-header" />,
}));

vi.mock("./_components/ChatWindow", () => ({
  ChatWindow: () => <div data-testid="chat-window" />,
}));

vi.mock("./_components/HistoryDrawer", () => ({
  HistoryDrawer: () => <div data-testid="history-drawer" />,
}));

vi.mock("@/lib/db/client", () => ({
  getDb: () => ({ select: h.dbSelect }),
}));

import ChatPage from "./page";

function emptySearchParams(overrides: Record<string, string> = {}) {
  return Promise.resolve(overrides);
}

describe("ChatPage auth gating (ISSUE-001 regression)", () => {
  beforeEach(() => {
    h.requireUserId.mockReset();
    h.ensureUserId.mockClear();
    h.dbSelect.mockReset();
  });

  it("未登录时渲染 LoginGate，不抛错、不写 cookie", async () => {
    h.requireUserId.mockRejectedValueOnce(new h.UnauthenticatedError());

    // 不应 throw —— 旧实现在这里崩 "Cookies can only be modified..."
    const element = await ChatPage({ searchParams: emptySearchParams({ intent: "bazi" }) });
    const { getByTestId } = render(element);

    expect(getByTestId("login-gate")).toBeTruthy();
    expect(h.requireUserId).toHaveBeenCalledTimes(1);
    // 关键：绝不能走 ensureUserId（它会在渲染期写 cookie）
    expect(h.ensureUserId).not.toHaveBeenCalled();
    // 未登录路径不应触达 db
    expect(h.dbSelect).not.toHaveBeenCalled();
  });

  it("非 UnauthenticatedError 的异常照常上抛", async () => {
    h.requireUserId.mockRejectedValueOnce(new Error("db down"));

    await expect(
      ChatPage({ searchParams: emptySearchParams() }),
    ).rejects.toThrow("db down");
    expect(h.ensureUserId).not.toHaveBeenCalled();
  });
});
