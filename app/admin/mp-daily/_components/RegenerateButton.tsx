"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

export function RegenerateButton({ date }: { date?: string }) {
  const [busy, setBusy] = useState(false);
  const router = useRouter();

  async function regen() {
    setBusy(true);
    try {
      const r = await fetch("/api/admin/mp-daily/regenerate", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(date ? { date } : {}),
      });
      if (!r.ok) alert(`重新生成失败：HTTP ${r.status}`);
      router.refresh();
    } catch {
      alert("重新生成失败：网络错误");
    } finally {
      setBusy(false);
    }
  }

  return (
    <button onClick={regen} disabled={busy} style={{ padding: "4px 12px" }}>
      {busy ? "生成中…" : "重新生成"}
    </button>
  );
}
