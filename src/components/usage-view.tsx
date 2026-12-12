import { RefreshCw } from "lucide-react";
import { IconPreset } from "@/components/icons/source-icon";
import type { Usage, UsageLimit, UsageProvider, UsageReports } from "@/lib/types";

const resetTime = new Intl.DateTimeFormat(undefined, {
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
});

function QuotaRow({ limit }: { limit: UsageLimit }) {
  return (
    <div className="space-y-1">
      <div className="flex items-baseline gap-2 text-[11px] tabular-nums text-[var(--text-secondary)]">
        <span>{limit.window}</span>
        <span className="font-semibold text-[var(--text-primary)]">
          {limit.remainingPercent}% left
        </span>
        {limit.resetsAt && (
          <time className="ml-auto text-[var(--text-tertiary)]" dateTime={limit.resetsAt}>
            Resets {resetTime.format(new Date(limit.resetsAt))}
          </time>
        )}
      </div>
      <div className="h-1 overflow-hidden rounded-full bg-[var(--hover-bg-strong)]">
        <div
          className="h-full rounded-full bg-[var(--badge-notif-text)]"
          style={{ width: `${limit.remainingPercent}%` }}
        />
      </div>
    </div>
  );
}

function ProviderUsage({
  provider,
  report,
  onRefresh,
}: {
  provider: UsageProvider;
  report?: Usage;
  onRefresh: () => void;
}) {
  const title = provider === "codex" ? "Codex" : "Antigravity";

  return (
    <section className="space-y-3 rounded-xl bg-[var(--surface-card)] p-3 shadow-[var(--shadow-card)]">
      <div className="flex items-center gap-2 text-[var(--text-primary)]">
        <IconPreset icon={provider === "codex" ? "codex" : "antigravity"} />
        <h2 className="text-xs font-semibold">{title}</h2>
        <button
          type="button"
          title={`Refresh ${title} usage`}
          disabled={!report}
          onClick={onRefresh}
          className="ml-auto rounded-md p-1 text-[var(--text-secondary)] hover:bg-[var(--hover-bg-strong)] disabled:opacity-50"
        >
          <RefreshCw size={13} className={report ? "" : "animate-spin"} />
        </button>
      </div>
      {!report || report.error ? (
        <p role="status" className="text-[11px] text-[var(--text-secondary)]">
          {report?.error ?? "Checking usage…"}
        </p>
      ) : (
        report.limits.map((limit, index) => (
          <div key={`${limit.group}-${limit.window}-${index}`} className="space-y-1">
            {limit.group !== report.limits[index - 1]?.group && limit.group !== provider && (
              <h3 className="text-[11px] font-medium text-[var(--text-primary)]">{limit.group}</h3>
            )}
            <QuotaRow limit={limit} />
          </div>
        ))
      )}
    </section>
  );
}

export function UsageView({
  reports,
  onRefresh,
}: {
  reports: UsageReports;
  onRefresh: (provider: UsageProvider) => void;
}) {
  return (
    <div className="h-full space-y-3 overflow-y-auto p-3">
      <ProviderUsage provider="codex" report={reports.codex} onRefresh={() => onRefresh("codex")} />
      <ProviderUsage provider="agy" report={reports.agy} onRefresh={() => onRefresh("agy")} />
    </div>
  );
}

// Each provider may have multiple model groups sharing the same window length.
function Summary({ provider, report }: { provider: UsageProvider; report?: Usage }) {
  const windows = new Map<string, number>();
  for (const row of report?.limits ?? []) {
    windows.set(row.window, Math.min(windows.get(row.window) ?? 100, row.remainingPercent));
  }
  const ordered = ["5h", "Weekly", ...windows.keys()].filter(
    (key, i, keys) => windows.has(key) && keys.indexOf(key) === i,
  );
  const name = provider === "codex" ? "Codex" : "Antigravity";
  return (
    <span
      className="flex items-center gap-1"
      title={report?.error ?? `${name} · Lowest remaining quota per window`}
    >
      <IconPreset icon={provider === "codex" ? "codex" : "antigravity"} size={13} />
      <span className="sr-only">{name} remaining quota</span>
      {!report
        ? "…"
        : report.error
          ? "—"
          : ordered.slice(0, 2).map((key) => (
              <span key={key}>
                <span className="text-[var(--text-tertiary)]">{key === "Weekly" ? "7d" : key}</span>{" "}
                {windows.get(key)}%
              </span>
            ))}
    </span>
  );
}

export function UsageFooter({
  reports,
  active,
  onToggle,
  onHelp,
}: {
  reports: UsageReports;
  active: boolean;
  onToggle: () => void;
  onHelp: () => void;
}) {
  return (
    <footer className="flex shrink-0 items-center gap-2 border-t border-[var(--border-primary)] px-3 text-[10px] text-[var(--text-secondary)]">
      <button
        type="button"
        tabIndex={-1}
        onClick={onToggle}
        title={active ? "Back to notifications (u)" : "Show usage (u)"}
        aria-expanded={active}
        className="flex flex-1 items-center gap-2 py-1.5 whitespace-nowrap tabular-nums hover:text-[var(--text-primary)]"
      >
        {active ? (
          "Remaining quota by model group"
        ) : (
          <>
            <Summary provider="codex" report={reports.codex} />
            <Summary provider="agy" report={reports.agy} />
          </>
        )}
        <span className="ml-auto flex items-center gap-1">
          <kbd className="rounded border border-[var(--border-primary)] px-1 font-mono">u</kbd>
          {active ? "Back" : "Usage"}
        </span>
      </button>
      <button
        type="button"
        tabIndex={-1}
        title="Keyboard shortcuts (?)"
        onClick={onHelp}
        className="h-4 w-4 rounded-full border border-[var(--text-tertiary)] text-[var(--text-tertiary)] hover:text-[var(--text-primary)]"
      >
        ?
      </button>
    </footer>
  );
}
