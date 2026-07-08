"use client";

import { useState } from "react";

interface PublishRetryButtonProps {
  /** 缺省 = 服务端今日（API 缺 date 时用 getDayPillar().date） */
  date?: string;
}

/** 202 异步模式：触发后提示刷新查看，不轮询（spec auto-publish §4） */
export function PublishRetryButton({ date }: PublishRetryButtonProps) {
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);

  async function retry() {
    if (busy) return;
    setBusy(true);
    setMsg("");
    try {
      const r = await fetch("/api/mp-daily/publish/regenerate", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(date ? { date } : {}),
      });
      if (r.status === 202) setMsg("已开始分发，约 10 分钟后刷新查看");
      else if (r.status === 409) setMsg("已有分发任务进行中，稍后刷新查看");
      else setMsg(`触发失败：HTTP ${r.status}`);
    } catch {
      setMsg("触发失败：网络错误");
    } finally {
      setBusy(false);
    }
  }

  return (
    <span>
      <button onClick={retry} disabled={busy} style={{ padding: "4px 12px" }}>
        {busy ? "提交中…" : "重试分发"}
      </button>
      {msg ? <span style={{ marginLeft: 8, fontSize: 13, color: "#8a7a9a" }}>{msg}</span> : null}
    </span>
  );
}
