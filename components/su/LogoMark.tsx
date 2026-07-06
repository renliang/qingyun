import { cn } from "@/lib/utils";

interface LogoMarkProps {
  size?: number;
  className?: string;
}

/**
 * 问山 logo（design prompts §1 home header 第 104 行）
 *
 * 圆环描边 + 中心 ✦，夜山金 --color-night-gold（经 --color-accent-lavender 别名），零外部资源（纯 SVG）。
 */
export function LogoMark({ size = 28, className }: LogoMarkProps) {
  return (
    <svg
      aria-label="问山"
      role="img"
      width={size}
      height={size}
      viewBox="0 0 32 32"
      className={cn("text-[var(--color-accent-lavender)]", className)}
    >
      <circle
        cx="16"
        cy="16"
        r="14"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.2"
        opacity="0.9"
      />
      <text
        x="16"
        y="22"
        textAnchor="middle"
        fontSize="16"
        fill="currentColor"
        opacity="0.85"
        fontFamily="serif"
      >
        ✦
      </text>
    </svg>
  );
}
