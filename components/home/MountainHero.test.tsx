import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { MountainHero, greetingForHour } from "./MountainHero";

describe("greetingForHour", () => {
  it("时段问候", () => {
    expect(greetingForHour(6)).toBe("早安");
    expect(greetingForHour(13)).toBe("午后好");
    expect(greetingForHour(20)).toBe("晚上好");
    expect(greetingForHour(2)).toBe("夜深了");
  });

  it("边界时刻各落对侧", () => {
    expect(greetingForHour(4)).toBe("夜深了");
    expect(greetingForHour(5)).toBe("早安");
    expect(greetingForHour(10)).toBe("早安");
    expect(greetingForHour(11)).toBe("午后好");
    expect(greetingForHour(17)).toBe("午后好");
    expect(greetingForHour(18)).toBe("晚上好");
  });
});

describe("MountainHero", () => {
  it("渲染问候 + 日期行", () => {
    render(<MountainHero nickname="山下人" dateLine="七月六日 · 辛巳日" hour={20} />);
    expect(screen.getByText("晚上好，山下人")).toBeInTheDocument();
    expect(screen.getByText("七月六日 · 辛巳日")).toBeInTheDocument();
  });
});
