"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

export default function LoginPage() {
  const [user, setUser] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const router = useRouter();

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const r = await fetch("/api/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ user, password }),
      });
      if (r.ok) {
        router.push("/");
        router.refresh();
        return;
      }
      const data = (await r.json().catch(() => null)) as { error?: string } | null;
      setError(data?.error ?? `登录失败：HTTP ${r.status}`);
    } catch {
      setError("登录失败：网络错误");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main style={{ maxWidth: 320, margin: "15vh auto 0", padding: 16 }}>
      <h1 style={{ fontSize: 18, marginBottom: 16 }}>问山 · 运营后台</h1>
      <form onSubmit={submit} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <input
          value={user}
          onChange={(e) => setUser(e.target.value)}
          placeholder="用户名"
          autoComplete="username"
          style={{ padding: 8, border: "1px solid #ddd", borderRadius: 6 }}
        />
        <input
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder="密码"
          autoComplete="current-password"
          style={{ padding: 8, border: "1px solid #ddd", borderRadius: 6 }}
        />
        <button type="submit" disabled={busy} style={{ padding: 8, borderRadius: 6, border: 0, background: "#7c5cbf", color: "#fff" }}>
          {busy ? "登录中…" : "登录"}
        </button>
        {error ? <p style={{ color: "#c0392b", fontSize: 13 }}>{error}</p> : null}
      </form>
      <p style={{ marginTop: 24, fontSize: 12, color: "#8a7a9a" }}>
        提示：本页走 http 直连，请使用强密码；连续失败 5 次将锁定 15 分钟。
      </p>
    </main>
  );
}
