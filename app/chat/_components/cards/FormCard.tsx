"use client";
import * as React from "react";
import { GlassCard, Sparkle } from "@/components/su";
import { cn } from "@/lib/utils";

export interface FormField {
  key: string;
  label: string;
  type?: "text" | "textarea" | "select" | "number";
  required?: boolean;
  max?: number;
  placeholder?: string;
  options?: { value: string; label: string }[];
  min?: number;
  maxValue?: number;
}

export interface FormCardProps {
  title: string;
  fields: readonly FormField[];
  submitLabel: string;
  onSubmit: (values: Record<string, string>) => void;
  busy?: boolean;
  className?: string;
}

/**
 * 通用表单卡 — dream_precise / bazi_quick / meihua_number 等复用
 *
 * - 必填校验：required 字段空值时 submit 按钮 disabled
 * - max 字数自动截断
 * - 文本字段超过 50 字默认 textarea
 */
export function FormCard({
  title,
  fields,
  submitLabel,
  onSubmit,
  busy,
  className,
}: FormCardProps) {
  const [values, setValues] = React.useState<Record<string, string>>(() =>
    Object.fromEntries(fields.map((f) => [f.key, ""])),
  );

  const setField = (key: string, raw: string) => {
    const f = fields.find((x) => x.key === key);
    const truncated = f?.max ? raw.slice(0, f.max) : raw;
    setValues((prev) => ({ ...prev, [key]: truncated }));
  };

  const canSubmit =
    !busy &&
    fields.every((f) => !f.required || (values[f.key] ?? "").trim().length > 0);

  return (
    <GlassCard className={cn("space-y-3 p-4", className)}>
      <div className="flex items-center justify-between">
        <p className="text-sm font-[family-name:var(--font-serif)] tracking-ritual text-[var(--color-ink-plum)]">
          {title}
        </p>
        <Sparkle size={10} variant="diamond" />
      </div>
      {fields.map((f) => (
        <div key={f.key} className="space-y-1">
          <label className="text-xs tracking-ritual2 text-[var(--color-ink-fade)]">
            {f.label}
            {f.required && (
              <span className="ml-0.5 text-[var(--color-wuxing-fire)]">*</span>
            )}
          </label>
          {f.type === "textarea" || (f.max !== undefined && f.max > 50) ? (
            <textarea
              rows={3}
              value={values[f.key] ?? ""}
              disabled={busy}
              placeholder={f.placeholder ?? f.label}
              onChange={(e) => setField(f.key, e.target.value)}
              className="w-full resize-none rounded-[10px] border border-[var(--color-accent-lavender)]/30 bg-[var(--color-night-panel-2)]/50 px-3 py-2 text-sm text-[var(--color-ink-plum)] placeholder:text-[var(--color-ink-fade)] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[var(--color-accent-lavender)]"
            />
          ) : f.type === "select" ? (
            <select
              value={values[f.key] ?? ""}
              disabled={busy}
              onChange={(e) => setField(f.key, e.target.value)}
              className="w-full rounded-[10px] border border-[var(--color-accent-lavender)]/30 bg-[var(--color-night-panel-2)]/50 px-3 py-2 text-sm text-[var(--color-ink-plum)]"
            >
              <option value="">（选择）</option>
              {f.options?.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          ) : (
            <input
              type={f.type === "number" ? "number" : "text"}
              inputMode={f.type === "number" ? "numeric" : undefined}
              value={values[f.key] ?? ""}
              disabled={busy}
              placeholder={f.placeholder ?? f.label}
              min={f.min}
              max={f.maxValue}
              onChange={(e) => setField(f.key, e.target.value)}
              className="w-full rounded-[10px] border border-[var(--color-accent-lavender)]/30 bg-[var(--color-night-panel-2)]/50 px-3 py-2 text-sm text-[var(--color-ink-plum)]"
            />
          )}
          {f.max && (
            <p className="text-right text-[10px] text-[var(--color-ink-fade)]">
              {(values[f.key] ?? "").length} / {f.max}
            </p>
          )}
        </div>
      ))}
      <button
        type="button"
        disabled={!canSubmit}
        onClick={() => onSubmit(values)}
        className={cn(
          "h-11 w-full rounded-[10px] transition-all",
          "bg-[var(--color-night-cta)] text-[var(--color-night-cta-text)] shadow-pill",
          "font-[family-name:var(--font-serif)] text-sm tracking-ritual",
          "hover:opacity-90 active:scale-[0.98]",
          "disabled:cursor-not-allowed disabled:opacity-40",
        )}
      >
        {busy ? "提交中…" : submitLabel}
      </button>
    </GlassCard>
  );
}
