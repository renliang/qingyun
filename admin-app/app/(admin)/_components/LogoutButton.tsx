"use client";

import { useRouter } from "next/navigation";

export function LogoutButton() {
  const router = useRouter();
  async function logout() {
    await fetch("/api/logout", { method: "POST" }).catch(() => {});
    router.push("/login");
    router.refresh();
  }
  return (
    <button onClick={logout} style={{ background: "none", border: 0, color: "#8a7a9a", fontSize: 13 }}>
      退出登录
    </button>
  );
}
