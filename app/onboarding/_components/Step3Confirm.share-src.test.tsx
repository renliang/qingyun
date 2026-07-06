// Spec B5：/onboarding?src=share 三步 wizard 不改 URL，Step3Confirm.submit() 读
// window.location.search 把 src=share 透传给 POST/PUT，服务端据此打 convert 埋点。
// 之前这行逻辑没有任何组件级测试覆盖 — 本文件补上。

import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

const apiFetchMock = vi.fn();
vi.mock("@/lib/util/api-fetch", () => ({
  apiFetch: (...args: unknown[]) => apiFetchMock(...args),
}));

import { Step3Confirm } from "./Step3Confirm";
import type { OnboardingForm } from "./schema";

const FORM: OnboardingForm = {
  nickname: "测试小明",
  gender: "male",
  birth: {
    iso: "1995-01-01T12:00:00+08:00",
    calendarType: "solar",
    hour: 12,
    minute: 0,
    rawDate: { year: 1995, month: 1, day: 1 },
  },
  region: {
    province: "北京",
    city: "北京",
    longitude: 116.4074,
    latitude: 39.9042,
  },
};

describe("Step3Confirm — src=share 透传（spec B5）", () => {
  beforeEach(() => {
    apiFetchMock.mockReset();
    apiFetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ data: {} }),
    });
  });

  it("location.search 带 src=share 且 createMode → POST /api/me/profiles?src=share", async () => {
    window.history.replaceState(null, "", "/onboarding?src=share");

    render(<Step3Confirm form={FORM} onPrev={vi.fn()} createMode />);
    fireEvent.click(screen.getByRole("button", { name: /提交并建档/ }));

    await waitFor(() => expect(apiFetchMock).toHaveBeenCalled());
    expect(apiFetchMock).toHaveBeenCalledWith(
      "/api/me/profiles?src=share",
      expect.objectContaining({ method: "POST" }),
    );
  });

  it("location.search 带 src=mp 且 createMode → POST /api/me/profiles?src=mp（公众号导流）", async () => {
    window.history.replaceState(null, "", "/onboarding?src=mp");

    render(<Step3Confirm form={FORM} onPrev={vi.fn()} createMode />);
    fireEvent.click(screen.getByRole("button", { name: /提交并建档/ }));

    await waitFor(() => expect(apiFetchMock).toHaveBeenCalled());
    expect(apiFetchMock).toHaveBeenCalledWith(
      "/api/me/profiles?src=mp",
      expect.objectContaining({ method: "POST" }),
    );
  });

  it("无 src 参数 → POST URL 不带 query", async () => {
    window.history.replaceState(null, "", "/onboarding");

    render(<Step3Confirm form={FORM} onPrev={vi.fn()} createMode />);
    fireEvent.click(screen.getByRole("button", { name: /提交并建档/ }));

    await waitFor(() => expect(apiFetchMock).toHaveBeenCalled());
    expect(apiFetchMock).toHaveBeenCalledWith(
      "/api/me/profiles",
      expect.objectContaining({ method: "POST" }),
    );
  });
});
