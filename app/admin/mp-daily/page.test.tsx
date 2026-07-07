import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";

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
  // RegenerateButton（client 组件）用 useRouter().refresh()
  useRouter: () => ({ refresh: vi.fn() }),
}));

// getDb 链式查询 mock：测试用 dbRows 控制返回行
const dbRows: Record<string, unknown>[] = [];
vi.mock("@/lib/db/client", () => ({
  getDb: () => ({
    select: () => ({
      from: () => ({
        orderBy: () => ({
          limit: () => ({ all: () => dbRows }),
        }),
      }),
    }),
  }),
}));
vi.mock("@/lib/bazi/today", () => ({
  getDayPillar: () => ({ date: "2026-07-08" }),
}));

import Page from "./page";
import { getCurrentUserId } from "@/lib/auth/session";
import { isAdminUser } from "@/lib/auth/admin";

afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllEnvs();
  dbRows.length = 0;
});

function articleRow(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    date: "2026-07-08",
    content_html: "<p>今日运势</p>",
    ai_text: "今日运势",
    degraded: false,
    card_image_path: "data/mp/2026-07-08.png",
    xhs_text: "",
    xhs_image_path: "",
    video_path: "",
    created_at: "2026-07-08 00:30:00",
    ...overrides,
  };
}

function arrangeAdmin() {
  vi.mocked(getCurrentUserId).mockResolvedValue("u1");
  vi.mocked(isAdminUser).mockReturnValue(true);
  vi.stubEnv("SESSION_SECRET", "test-secret");
}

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

  it("video_path 非空 → 渲染 <video> 预览 + 下载链接（带 token）", async () => {
    arrangeAdmin();
    dbRows.push(articleRow({ video_path: "data/videos/2026-07-08.mp4" }));

    const { container } = render(await Page());

    const src = container.querySelector("video")?.getAttribute("src");
    expect(src).toMatch(/^\/api\/mp-assets\/2026-07-08\?v=video&token=[0-9a-f]{32}$/);

    const link = screen.getByRole("link", { name: "下载视频" });
    expect(link.getAttribute("href")).toBe(src);
    expect(link).toHaveAttribute("download", "2026-07-08.mp4");
  });

  it("video_path 空 → 显示未生成 + 重新生成按钮", async () => {
    arrangeAdmin();
    dbRows.push(articleRow({ video_path: "" }));

    render(await Page());

    expect(screen.getByText(/今日视频未生成/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "重新生成视频" })).toBeInTheDocument();
  });
});
