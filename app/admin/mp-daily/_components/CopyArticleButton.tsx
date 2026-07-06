"use client";

import { useState } from "react";

/** 富文本复制：微信编辑器认 text/html 剪贴板（spec §4）。降级 execCommand。 */
export function CopyArticleButton({ html }: { html: string }) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.write([
        new ClipboardItem({
          "text/html": new Blob([html], { type: "text/html" }),
          "text/plain": new Blob([html.replace(/<[^>]+>/g, "")], { type: "text/plain" }),
        }),
      ]);
    } catch {
      // 降级：选区 + execCommand；彻底失败时给出明确反馈，不静默
      try {
        const el = document.createElement("div");
        el.innerHTML = html;
        el.style.position = "fixed";
        el.style.left = "-9999px";
        document.body.appendChild(el);
        const range = document.createRange();
        range.selectNodeContents(el);
        const sel = window.getSelection();
        sel?.removeAllRanges();
        sel?.addRange(range);
        const ok = document.execCommand("copy");
        sel?.removeAllRanges();
        el.remove();
        if (!ok) {
          alert("复制失败，请手动全选预览区内容复制");
          return;
        }
      } catch {
        alert("复制失败，请手动全选预览区内容复制");
        return;
      }
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  return (
    <button onClick={copy} style={{ padding: "4px 12px" }}>
      {copied ? "已复制 ✓" : "复制全文"}
    </button>
  );
}
