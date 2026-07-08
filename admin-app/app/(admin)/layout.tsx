import Link from "next/link";
import { LogoutButton } from "./_components/LogoutButton";

const NAV = [
  { href: "/", label: "数据看板" },
  { href: "/mp-daily", label: "公众号日运" },
  { href: "/cron", label: "跑批记录" },
];

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  return (
    <div style={{ display: "flex", minHeight: "100vh" }}>
      <aside style={{ width: 160, flexShrink: 0, borderRight: "1px solid #eee", padding: 16, display: "flex", flexDirection: "column", gap: 8 }}>
        <strong style={{ marginBottom: 8 }}>问山 · 后台</strong>
        {NAV.map((n) => (
          <Link key={n.href} href={n.href}>
            {n.label}
          </Link>
        ))}
        <div style={{ marginTop: "auto" }}>
          <LogoutButton />
        </div>
      </aside>
      <main style={{ flex: 1, padding: 24, maxWidth: 860 }}>{children}</main>
    </div>
  );
}
