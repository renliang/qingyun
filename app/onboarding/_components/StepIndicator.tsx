import { cn } from "@/lib/utils";

interface StepIndicatorProps {
  current: number;
  total: number;
  className?: string;
}

/**
 * onboarding 顶部进度点 ●●○ — 设计文档 §2 onboarding
 * 已完成/当前用夜山金填充，未到的步用空圆 + ghost 边框。
 */
export function StepIndicator({ current, total, className }: StepIndicatorProps) {
  return (
    <div className={cn("flex items-center justify-center gap-2", className)} aria-hidden>
      {Array.from({ length: total }).map((_, i) => {
        const reached = i < current;
        return (
          <span
            key={i}
            className={cn(
              "h-2 w-2 rounded-full transition-all duration-300",
              reached
                ? "bg-[var(--color-night-gold)] shadow-pill"
                : "border border-[var(--color-ink-ghost)] bg-transparent",
            )}
          />
        );
      })}
    </div>
  );
}
