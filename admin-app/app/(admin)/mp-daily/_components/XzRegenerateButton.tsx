"use client";

import { useState } from "react";

/**
 * 星座榜「重新生成（明日）」：不带 date，主应用内部路由默认「明天」Asia/Shanghai。
 * 202 异步模式：触发后提示刷新查看，不轮询（同日运视频口径）。
 */
export function XzRegenerateButton() {
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);

  async function regen() {
    if (busy) return;
    setBusy(true);
    setMsg("");
    try {
      const r = await fetch("/api/xz/regenerate", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({}),
      });
      if (r.status === 202) setMsg("已开始生成，约 15 分钟后刷新本页查看");
      else if (r.status === 409) setMsg("已有生成任务进行中，稍后刷新查看");
      else setMsg(`触发失败：HTTP ${r.status}`);
    } catch {
      setMsg("触发失败：网络错误");
    } finally {
      setBusy(false);
    }
  }

  return (
    <span>
      <button onClick={regen} disabled={busy} style={{ padding: "4px 12px" }}>
        {busy ? "提交中…" : "重新生成（明日）"}
      </button>
      {msg ? <span style={{ marginLeft: 8, fontSize: 13, color: "#8a7a9a" }}>{msg}</span> : null}
    </span>
  );
}
