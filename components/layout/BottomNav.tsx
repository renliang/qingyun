"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";
import { Sparkle } from "@/components/su";

const TABS = [
  { href: "/", key: "home", label: "今日" },
  { href: "/chat", key: "chat", label: "问山" },
  { href: "/me", key: "me", label: "我的" },
] as const;

function isActive(pathname: string, href: string) {
  if (href === "/") return pathname === "/";
  return pathname === href || pathname.startsWith(href + "/");
}

// 这些路径下隐藏底栏：
//   - /chat /chat/*：底部 sticky 输入栏与底栏重叠，且需要更大对话区
//   - /onboarding：多步建档专心填表
//   - /fortune/*：单页详情滑屏
//   - /feedback：表单页
const HIDE_NAV_PREFIXES = ["/chat", "/onboarding", "/fortune", "/feedback"];

function shouldHideNav(pathname: string) {
  return HIDE_NAV_PREFIXES.some(
    (p) => pathname === p || pathname.startsWith(p + "/"),
  );
}

export function BottomNav() {
  const pathname = usePathname();
  if (shouldHideNav(pathname)) return null;
  return (
    <nav className="glass sticky bottom-0 z-30 flex h-14 border-t border-[var(--color-night-line)]">
      {TABS.map((t) => {
        const active = isActive(pathname, t.href);
        return (
          <Link
            key={t.key}
            href={t.href}
            className={cn(
              "relative flex flex-1 flex-col items-center justify-center gap-0.5 transition-colors duration-300 ease-out",
              active
                ? "text-[var(--color-night-snow)]"
                : "text-[var(--color-ink-ghost)] hover:text-[var(--color-ink-fade)]",
            )}
          >
            {active && (
              <span className="absolute -top-1.5">
                <Sparkle size={8} variant="diamond" />
              </span>
            )}
            <span className="text-[10px] tracking-ritual">{t.label}</span>
          </Link>
        );
      })}
    </nav>
  );
}
