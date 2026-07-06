"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

interface RegenerateButtonProps {
  /** 缺省 = 服务端今日（API 缺 date 时用 getDayPillar().date） */
  date?: string;
  /** 按钮文案，缺省"重新生成"；跨日补生成入口传"生成今日文章" */
  label?: string;
}

export function RegenerateButton({ date, label = "重新生成" }: RegenerateButtonProps) {
  const [busy, setBusy] = useState(false);
  const router = useRouter();

  async function regen() {
    if (busy) return;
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
      {busy ? "生成中…" : label}
    </button>
  );
}
