import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth/session", () => ({ getCurrentUserId: vi.fn() }));
vi.mock("@/lib/auth/admin", () => ({ isAdminUser: vi.fn() }));
vi.mock("next/navigation", () => ({
  notFound: vi.fn(() => {
    throw new Error("NEXT_NOT_FOUND");
  }),
  redirect: vi.fn((url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  }),
}));

import Page from "./page";
import { getCurrentUserId } from "@/lib/auth/session";
import { isAdminUser } from "@/lib/auth/admin";

afterEach(() => vi.clearAllMocks());

describe("/admin/mp-daily", () => {
  it("未登录 → redirect 首页", async () => {
    vi.mocked(getCurrentUserId).mockResolvedValue(null);
    await expect(Page()).rejects.toThrow("NEXT_REDIRECT:/");
  });

  it("登录但非白名单 → notFound", async () => {
    vi.mocked(getCurrentUserId).mockResolvedValue("u1");
    vi.mocked(isAdminUser).mockReturnValue(false);
    await expect(Page()).rejects.toThrow("NEXT_NOT_FOUND");
  });
});
