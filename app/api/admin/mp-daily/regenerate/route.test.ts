import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/auth/session", () => ({
  requireUserId: vi.fn(),
  UnauthenticatedError: class extends Error {},
}));
vi.mock("@/lib/auth/admin", () => ({ isAdminUser: vi.fn() }));
vi.mock("@/lib/mp/generate", () => ({ generateDailyArticle: vi.fn() }));

import { POST } from "./route";
import { requireUserId, UnauthenticatedError } from "@/lib/auth/session";
import { isAdminUser } from "@/lib/auth/admin";
import { generateDailyArticle } from "@/lib/mp/generate";

afterEach(() => vi.clearAllMocks());

function req(body: unknown = {}): Request {
  return new Request("http://x/api/admin/mp-daily/regenerate", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("POST /api/admin/mp-daily/regenerate", () => {
  it("未登录 → 401", async () => {
    vi.mocked(requireUserId).mockRejectedValue(new UnauthenticatedError());
    expect((await POST(req())).status).toBe(401);
  });
  it("非白名单 → 404（掩护）", async () => {
    vi.mocked(requireUserId).mockResolvedValue("u1");
    vi.mocked(isAdminUser).mockReturnValue(false);
    expect((await POST(req())).status).toBe(404);
  });
  it("白名单 → force 重生成，回 degraded", async () => {
    vi.mocked(requireUserId).mockResolvedValue("u1");
    vi.mocked(isAdminUser).mockReturnValue(true);
    vi.mocked(generateDailyArticle).mockResolvedValue({ created: true, degraded: false });
    const r = await POST(req({ date: "2026-07-07" }));
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ ok: true, degraded: false });
    expect(generateDailyArticle).toHaveBeenCalledWith("2026-07-07", { force: true });
  });
  it("非法 date → 400", async () => {
    vi.mocked(requireUserId).mockResolvedValue("u1");
    vi.mocked(isAdminUser).mockReturnValue(true);
    expect((await POST(req({ date: "07/07" }))).status).toBe(400);
  });
  it("date 过了正则但非法（如 2026-02-31）导致 generateDailyArticle 抛错 → 400", async () => {
    vi.mocked(requireUserId).mockResolvedValue("u1");
    vi.mocked(isAdminUser).mockReturnValue(true);
    vi.mocked(generateDailyArticle).mockRejectedValue(new Error("invalid lunar date"));
    const r = await POST(req({ date: "2026-02-31" }));
    expect(r.status).toBe(400);
    expect(await r.json()).toMatchObject({ error: "generate failed" });
  });
});
