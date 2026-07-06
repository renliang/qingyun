import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/auth/session", () => ({
  requireUserId: vi.fn(),
  UnauthenticatedError: class extends Error {},
}));
vi.mock("@/lib/auth/admin", () => ({ isAdminUser: vi.fn() }));

import { GET } from "./route";
import { requireUserId } from "@/lib/auth/session";
import { isAdminUser } from "@/lib/auth/admin";

afterEach(() => vi.clearAllMocks());

const ctx = (date: string) => ({ params: Promise.resolve({ date }) });
const req = new Request("http://x/api/admin/mp-daily/card/2026-07-07");

describe("GET /api/admin/mp-daily/card/[date]", () => {
  it("非白名单 → 404", async () => {
    vi.mocked(requireUserId).mockResolvedValue("u1");
    vi.mocked(isAdminUser).mockReturnValue(false);
    expect((await GET(req, ctx("2026-07-07"))).status).toBe(404);
  });
  it("路径穿越样式的 date → 400", async () => {
    vi.mocked(requireUserId).mockResolvedValue("u1");
    vi.mocked(isAdminUser).mockReturnValue(true);
    expect((await GET(req, ctx("../etc/passwd"))).status).toBe(400);
  });
  it("文件不存在 → 404", async () => {
    vi.mocked(requireUserId).mockResolvedValue("u1");
    vi.mocked(isAdminUser).mockReturnValue(true);
    expect((await GET(req, ctx("2031-12-31"))).status).toBe(404);
  });
  it("?v=xhs 且竖图文件不存在 → 404（校验分支走通）", async () => {
    vi.mocked(requireUserId).mockResolvedValue("u1");
    vi.mocked(isAdminUser).mockReturnValue(true);
    const xhsReq = new Request("http://x/api/admin/mp-daily/card/2031-12-31?v=xhs");
    expect((await GET(xhsReq, ctx("2031-12-31"))).status).toBe(404);
  });
});
