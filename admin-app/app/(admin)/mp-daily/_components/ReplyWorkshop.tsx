"use client";

import { useState } from "react";
import { CopyTextButton } from "./CopyTextButton";

const ZODIACS = ["鼠", "牛", "虎", "兔", "龙", "蛇", "马", "羊", "猴", "鸡", "狗", "猪"];

/** 评论回复工坊（spec xhs-growth-pivot §2③）：贴评论 → 出 2 条候选 → 一键复制去小红书粘贴 */
export function ReplyWorkshop() {
  const [kind, setKind] = useState<"slip" | "zodiac">("slip");
  const [slipNumber, setSlipNumber] = useState("");
  const [zodiac, setZodiac] = useState("鼠");
  const [comment, setComment] = useState("");
  const [replies, setReplies] = useState<string[]>([]);
  const [degraded, setDegraded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function generate() {
    if (busy) return;
    const n = Number(slipNumber);
    if (kind === "slip" && (!Number.isInteger(n) || n < 1 || n > 100)) {
      setError("签号需为 1-100 的整数");
      return;
    }
    setBusy(true);
    setError("");
    setReplies([]);
    setDegraded(false);
    try {
      const body =
        kind === "slip"
          ? { kind, slipNumber: n, ...(comment.trim() ? { comment: comment.trim().slice(0, 300) } : {}) }
          : { kind, zodiac, ...(comment.trim() ? { comment: comment.trim().slice(0, 300) } : {}) };
      const r = await fetch("/api/mp-daily/xhs-reply", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = (await r.json().catch(() => null)) as
        | { replies?: string[]; degraded?: boolean; error?: string }
        | null;
      if (!r.ok || !data?.replies?.length) {
        // 优先透出上游 body 的 error 文案（如「主应用不可达」），比裸状态码可读
        setError(typeof data?.error === "string" ? data.error : `生成失败：HTTP ${r.status}`);
        return;
      }
      setReplies(data.replies);
      setDegraded(!!data.degraded);
    } catch {
      setError("生成失败：网络错误");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section style={{ marginTop: 24 }}>
      <h2 style={{ fontSize: 15 }}>评论回复工坊</h2>
      <p style={{ color: "#888", fontSize: 13 }}>
        评论区的签号/生肖 → 2 条候选回复，复制后建议手动改几个字再贴（避免模板痕迹）。
      </p>
      <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
        <select value={kind} onChange={(e) => setKind(e.target.value as "slip" | "zodiac")}>
          <option value="slip">抽签（扣数字）</option>
          <option value="zodiac">生肖（留生肖）</option>
        </select>
        {kind === "slip" ? (
          <input
            value={slipNumber}
            onChange={(e) => setSlipNumber(e.target.value)}
            placeholder="签号 1-100"
            inputMode="numeric"
            style={{ width: 100 }}
          />
        ) : (
          <select value={zodiac} onChange={(e) => setZodiac(e.target.value)}>
            {ZODIACS.map((z) => (
              <option key={z} value={z}>
                {z}
              </option>
            ))}
          </select>
        )}
        <button onClick={generate} disabled={busy} style={{ padding: "4px 12px" }}>
          {busy ? "生成中…" : "生成回复"}
        </button>
      </div>
      <textarea
        value={comment}
        onChange={(e) => setComment(e.target.value)}
        placeholder="（可选）粘贴用户评论原文，回复语气会更贴合"
        rows={2}
        style={{ width: "100%", maxWidth: 480, marginTop: 8 }}
      />
      {error && <p style={{ color: "#c0392b" }}>{error}</p>}
      {degraded && <p style={{ color: "#c0392b" }}>⚠️ AI 降级，以下是模板回复，务必手动润色</p>}
      <ul style={{ paddingLeft: 0, listStyle: "none" }}>
        {replies.map((r, i) => (
          <li key={i} style={{ margin: "8px 0", padding: 8, background: "#f7f4ee" }}>
            <p style={{ whiteSpace: "pre-wrap", margin: "0 0 4px" }}>{r}</p>
            <CopyTextButton text={r} />
          </li>
        ))}
      </ul>
    </section>
  );
}
