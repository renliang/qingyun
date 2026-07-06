"use client";

import { useState } from "react";

/** 纯文本复制（小红书文案，比 CopyArticleButton 富文本版简单）。降级 execCommand，失败不静默。 */
export function CopyTextButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  async function copy() {
    try { await navigator.clipboard.writeText(text); }
    catch {
      // 降级：textarea + execCommand；彻底失败时给出明确反馈，不静默
      try {
        const ta = document.createElement("textarea");
        ta.value = text;
        ta.style.position = "fixed";
        ta.style.left = "-9999px";
        document.body.appendChild(ta);
        ta.select();
        const ok = document.execCommand("copy");
        ta.remove();
        if (!ok) {
          alert("复制失败，请手动全选文案复制");
          return;
        }
      } catch {
        alert("复制失败，请手动全选文案复制");
        return;
      }
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }
  return <button onClick={copy} style={{ padding: "4px 12px" }}>{copied ? "已复制 ✓" : "复制文案"}</button>;
}
