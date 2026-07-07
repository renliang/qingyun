import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/auth/session", () => ({
  requireUserId: vi.fn(),
  UnauthenticatedError: class extends Error {},
}));
vi.mock("@/lib/auth/admin", () => ({ isAdminUser: vi.fn() }));
vi.mock("@/lib/video/generate", () => ({
  generateDailyVideo: vi.fn(),
  isVideoInFlight: vi.fn(),
}));

import { POST } from "./route";
import { requireUserId, UnauthenticatedError } from "@/lib/auth/session";
import { isAdminUser } from "@/lib/auth/admin";
import { generateDailyVideo, isVideoInFlight } from "@/lib/video/generate";

afterEach(() => vi.clearAllMocks());

function req(body: unknown = {}): Request {
  return new Request("http://x/api/admin/mp-daily/video/regenerate", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

function asAdmin() {
  vi.mocked(requireUserId).mockResolvedValue("u1");
  vi.mocked(isAdminUser).mockReturnValue(true);
  vi.mocked(isVideoInFlight).mockReturnValue(false);
}

describe("POST /api/admin/mp-daily/video/regenerate", () => {
  it("未登录 → 401", async () => {
    vi.mocked(requireUserId).mockRejectedValue(new UnauthenticatedError());
    expect((await POST(req())).status).toBe(401);
  });

  it("非白名单 → 404（掩护）", async () => {
    vi.mocked(requireUserId).mockResolvedValue("u1");
    vi.mocked(isAdminUser).mockReturnValue(false);
    expect((await POST(req())).status).toBe(404);
  });

  it("in-flight → 409，不触发生成", async () => {
    asAdmin();
    vi.mocked(isVideoInFlight).mockReturnValue(true);
    expect((await POST(req())).status).toBe(409);
    expect(generateDailyVideo).not.toHaveBeenCalled();
  });

  it("白名单 → 202 异步触发 force，不 await 完成", async () => {
    asAdmin();
    let resolve!: (v: { created: boolean }) => void;
    vi.mocked(generateDailyVideo).mockReturnValue(
      new Promise((r) => {
        resolve = r;
      }),
    );
    const r = await POST(req({ date: "2026-07-08" }));
    expect(r.status).toBe(202);
    expect(await r.json()).toMatchObject({ accepted: true, date: "2026-07-08" });
    expect(generateDailyVideo).toHaveBeenCalledWith("2026-07-08", { force: true });
    resolve({ created: true });
  });

  it("非法 date → 400", async () => {
    asAdmin();
    expect((await POST(req({ date: "07/08" }))).status).toBe(400);
    expect(generateDailyVideo).not.toHaveBeenCalled();
  });

  it("过了正则但语义非法的 date（如 2026-02-31）→ 400，不静默 202", async () => {
    asAdmin();
    const r = await POST(req({ date: "2026-02-31" }));
    expect(r.status).toBe(400);
    expect(generateDailyVideo).not.toHaveBeenCalled();
  });
});
