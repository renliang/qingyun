"use client";

import { useState } from "react";

interface XzPublishRetryButtonProps {
  /** 缺省 = 主应用默认「明天」Asia/Shanghai */
  date?: string;
}

/**
 * 星座榜「重发」：主应用内部路由 force 默认 true（无视幂等强制重发）。
 * 202 异步模式：触发后提示刷新查看，不轮询（同日运分发口径）。
 */
export function XzPublishRetryButton({ date }: XzPublishRetryButtonProps) {
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);

  async function retry() {
    if (busy) return;
    setBusy(true);
    setMsg("");
    try {
      const r = await fetch("/api/xz/publish/regenerate", {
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
        {busy ? "提交中…" : "重发（force）"}
      </button>
      {msg ? <span style={{ marginLeft: 8, fontSize: 13, color: "#8a7a9a" }}>{msg}</span> : null}
    </span>
  );
}
