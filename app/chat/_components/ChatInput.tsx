"use client";

import * as React from "react";
import { Send } from "lucide-react";
import { cn } from "@/lib/utils";
import { Textarea } from "@/components/ui/textarea";
import { useVisualViewportInset } from "@/lib/util/use-visual-viewport-inset";
import { IntentChips } from "./IntentChips";

interface ChatInputProps {
  onSend: (text: string) => void;
  disabled?: boolean;
  placeholder?: string;
  /** AI 正在回复中（spec §4 弱化输入区） */
  busy?: boolean;
  /** 显示意图 chip 行（M2.25, 招呼页 / 空对话页用） */
  showQuickChips?: boolean;
  /** M4.10 ?prefill= 预填初始文本（不自动 send，让用户改后再发） */
  initialText?: string;
  /** 实色背景（chat 主页用 — 透明状态下看不清气泡的边界） */
  solid?: boolean;
  /** SSE 进度提示，挂在 chips 上方一并 sticky */
  progressHint?: string | null;
}

/**
 * Chat 输入栏（spec §3 招呼页 / §4 会话页 通用）
 *
 * - 单行 textarea，Enter 发送 / Shift+Enter 换行
 * - busy=true 时输入禁用 + 浮 "AI 正在回应…"
 * - showQuickChips: 在输入框上方挂 4 个意图 chip（抽签 / 测算 / 解梦 / 八字）
 *   chip 点击直接 onSend(预设话术)，触发关键词层路由（0 token，spec §4.2）
 * - 不做路由/发送 — 纯受控组件，由父决定
 */
export function ChatInput({
  onSend,
  disabled,
  placeholder,
  busy,
  showQuickChips,
  initialText,
  solid,
  progressHint,
}: ChatInputProps) {
  const [text, setText] = React.useState(initialText ?? "");
  const taRef = React.useRef<HTMLTextAreaElement | null>(null);
  const keyboardInset = useVisualViewportInset();

  // 简易自适应高度
  React.useEffect(() => {
    const el = taRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 120)}px`;
  }, [text]);

  function submit() {
    const trimmed = text.trim();
    if (!trimmed) return;
    onSend(trimmed);
    setText("");
  }

  const handleChipPick = React.useCallback(
    (chipText: string) => {
      if (busy || disabled) return;
      onSend(chipText);
    },
    [busy, disabled, onSend],
  );

  const finalPlaceholder = busy ? "AI 正在回应…" : placeholder ?? "把想问的写给我…";

  return (
    <div
      className={cn(
        // 在 chat layout (h-[100dvh] flex-col) 里，MessageList flex-1 自动让出底部，
        // 这里只需常规 flex 子元素 — 不要 sticky，否则会盖在滚动区上方遮挡最新流式内容
        "shrink-0 flex flex-col gap-0 px-0 py-0",
        "border-t border-[var(--color-night-line)]",
        // iOS Home Bar / 刘海 — 安全区
        "pb-[env(safe-area-inset-bottom,0px)]",
        solid
          ? "bg-[var(--color-bg-paper)]"
          : "glass hairline",
        busy && "opacity-70",
      )}
      // iOS Safari 键盘弹起时 visualViewport 收缩 → 把整体顶上去（仍保留兼容）
      style={keyboardInset > 0 ? { transform: `translateY(-${keyboardInset}px)` } : undefined}
    >
      {progressHint && (
        <p
          aria-live="polite"
          data-testid="progress-hint"
          className="px-4 pt-1 text-[10px] tracking-ritual2 text-[var(--color-ink-fade)]"
        >
          {progressHint}
        </p>
      )}
      {showQuickChips && <IntentChips onPick={handleChipPick} busy={busy} />}
      <div className="flex items-end gap-2 px-3 pb-3 pt-1">
        <Textarea
          ref={taRef}
          rows={1}
          value={text}
          disabled={disabled || busy}
          placeholder={finalPlaceholder}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              submit();
            }
          }}
          className={cn(
            "min-h-10 max-h-32 resize-none rounded-[20px] bg-[var(--color-night-panel-2)]/60 px-4 py-2",
            "text-sm font-[family-name:var(--font-serif)] text-[var(--color-ink-plum)]",
            "placeholder:text-[var(--color-ink-fade)]",
            "focus-visible:ring-1 focus-visible:ring-[var(--color-accent-lavender)]",
          )}
        />
        <button
          type="button"
          aria-label="发送"
          onClick={submit}
          disabled={disabled || busy || !text.trim()}
          className={cn(
            "flex h-10 w-10 shrink-0 items-center justify-center rounded-full transition-all",
            "bg-[var(--color-night-cta)] text-[var(--color-night-cta-text)] shadow-pill",
            "hover:opacity-90 active:scale-95",
            "disabled:cursor-not-allowed disabled:opacity-40",
          )}
        >
          <Send className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}
