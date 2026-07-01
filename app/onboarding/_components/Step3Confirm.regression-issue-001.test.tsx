// Regression: ISSUE-001 — 建档确认页农历日期把"农历"显示了两次（"农历 1994-12-1 · 农历"）
// Found by /qa on 2026-07-01
// Report: .gstack/qa-reports/qa-report-localhost-2026-07-01.md
//
// 根因：Step3Confirm 农历分支的 dateLabel 已带"农历"前缀，第 149 行渲染时又拼
// ` · ${calendarLabel}`（lunar → "农历"），确认页出现两个"农历"。公历路径无此问题。
// 期望：无论历法，出生日期一律呈现为 "{日期} · {历法}" 且历法名只出现一次。

import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

import { Step3Confirm } from "./Step3Confirm";
import type { OnboardingForm } from "./schema";

function makeForm(overrides: Partial<OnboardingForm["birth"]>): OnboardingForm {
  return {
    nickname: "测试小明",
    gender: "male",
    birth: {
      iso: "1995-01-01T12:00:00+08:00",
      calendarType: "lunar",
      hour: 12,
      minute: 0,
      rawDate: { year: 1994, month: 12, day: 1 },
      ...overrides,
    },
    region: {
      province: "北京",
      city: "北京",
      longitude: 116.4074,
      latitude: 39.9042,
    },
  };
}

describe("Step3Confirm 出生日期展示 (ISSUE-001)", () => {
  it("农历：历法名只出现一次，格式为 '{日期} · 农历'", () => {
    render(<Step3Confirm form={makeForm({})} onPrev={vi.fn()} />);
    // 正确形态：日期在前，历法在后，只有一个"农历"
    expect(screen.getByText("1994-12-1 · 农历")).toBeTruthy();
    // 回归断言：绝不能再出现前缀+后缀双重"农历"
    expect(screen.queryByText(/农历.*·.*农历/)).toBeNull();
  });

  it("农历闰月：保留'闰 '前缀，历法名仍只出现一次", () => {
    render(
      <Step3Confirm
        form={makeForm({ rawDate: { year: 1994, month: 12, day: 1, isLeap: true } })}
        onPrev={vi.fn()}
      />,
    );
    expect(screen.getByText("闰 1994-12-1 · 农历")).toBeTruthy();
    expect(screen.queryByText(/农历.*·.*农历/)).toBeNull();
  });

  it("公历：不受影响，格式为 '{日期} · 公历'", () => {
    render(
      <Step3Confirm
        form={makeForm({
          calendarType: "solar",
          rawDate: { year: 1995, month: 1, day: 1 },
        })}
        onPrev={vi.fn()}
      />,
    );
    expect(screen.getByText("1995-01-01 · 公历")).toBeTruthy();
  });
});
