import { Check } from "lucide-react";
import type { AgentStatus } from "@/lib/types";
import { cn } from "@/lib/utils";

interface FilterStatusPickerProps {
  value: AgentStatus[];
  onChange: (next: AgentStatus[]) => void;
}

const OPTIONS: { id: AgentStatus; label: string; dotClass: string }[] = [
  { id: "waiting", label: "Waiting", dotClass: "bg-amber-500" },
  { id: "running", label: "Running", dotClass: "bg-green-500" },
  { id: "idle", label: "Idle", dotClass: "bg-[var(--text-muted)]" },
];

export function FilterStatusPicker({ value, onChange }: FilterStatusPickerProps) {
  const toggle = (status: AgentStatus) => {
    if (value.includes(status)) {
      onChange(value.filter((s) => s !== status));
      return;
    }
    // Preserve a canonical display order so config.toml diffs stay deterministic.
    const next = OPTIONS.map((o) => o.id).filter((id) => value.includes(id) || id === status);
    onChange(next);
  };

  return (
    <div className="px-3.5 py-2.5">
      <div className="grid grid-cols-3 gap-2">
        {OPTIONS.map((opt) => {
          const checked = value.includes(opt.id);
          return (
            <button
              key={opt.id}
              type="button"
              role="checkbox"
              aria-checked={checked}
              aria-label={opt.label}
              onClick={() => toggle(opt.id)}
              className={cn(
                "flex items-center gap-2 rounded-md border px-2.5 py-2 text-left transition-colors hover:bg-[var(--row-hover)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]",
                checked
                  ? "border-[var(--accent)] bg-[var(--row-hover)]"
                  : "border-[var(--border-subtle)]",
              )}
            >
              <span
                aria-hidden
                className={cn(
                  "flex h-3 w-3 shrink-0 items-center justify-center rounded-[3px] border transition-colors",
                  checked
                    ? "border-[var(--accent)] bg-[var(--accent)] text-white"
                    : "border-[var(--text-tertiary)] bg-transparent",
                )}
              >
                {checked && <Check size={9} strokeWidth={3} />}
              </span>
              <span className={cn("h-1.5 w-1.5 shrink-0 rounded-full", opt.dotClass)} />
              <span className="text-[11px] font-medium text-[var(--text-primary)]">
                {opt.label}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
