import { useEffect, useState } from "react";
import { RefreshCw, TimerReset, TriangleAlert } from "lucide-react";
import { IconPreset } from "@/components/icons/source-icon";
import { quotaPace } from "@/lib/quota-pace";
import type { Usage, UsageLimit, UsageProvider, UsageReports, UsageSample } from "@/lib/types";

// Use an unambiguous month and a 24-hour clock in the user's time zone.
const resetTime = new Intl.DateTimeFormat("en-GB", {
  month: "short",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

const windowOrder = ["5h", "Weekly"];

function windowLabel(window: string) {
  return window === "Weekly" ? "7d" : window;
}

function usedPercent(limit: UsageLimit) {
  return 100 - limit.remainingPercent;
}

function groupLimits(limits: UsageLimit[]) {
  const groups = new Map<string, UsageLimit[]>();
  for (const limit of limits) {
    const rows = groups.get(limit.group) ?? [];
    rows.push(limit);
    groups.set(limit.group, rows);
  }
  const rank = (row: UsageLimit) => {
    const index = windowOrder.indexOf(row.window);
    return index === -1 ? windowOrder.length : index;
  };
  for (const rows of groups.values()) rows.sort((a, b) => rank(a) - rank(b));
  return groups;
}

function countdown(ms: number) {
  if (ms < 60_000) return "<1m";
  const minutes = Math.floor(ms / 60_000);
  const hours = Math.floor(minutes / 60);
  if (hours >= 24) return `${Math.floor(hours / 24)}d ${hours % 24}h`;
  if (hours > 0) return `${hours}h ${minutes % 60}m`;
  return `${minutes}m`;
}

function QuotaRow({
  limit,
  sampledAt,
  now,
  onRefresh,
}: {
  limit: UsageLimit;
  sampledAt: number;
  now: number;
  onRefresh: () => void;
}) {
  const used = usedPercent(limit);
  const reset = limit.resetsAt ? Date.parse(limit.resetsAt) : NaN;
  const currentTime = Math.max(now, sampledAt);
  const expired = reset <= currentTime;
  const localTime = Number.isFinite(reset) ? resetTime.format(reset) : null;
  const remaining = reset > currentTime ? countdown(reset - currentTime) : null;
  const pace = quotaPace(limit.window, used, reset, sampledAt);
  const untilLimit = pace?.limitAt != null ? pace.limitAt - currentTime : null;
  const paceLabel = pace ? `Even pace at last check: ${Math.round(pace.percent)}%` : "";
  const color =
    used === 100
      ? "text-[var(--quota-exhausted)]"
      : untilLimit !== null
        ? "text-[var(--quota-warning)]"
        : "text-[var(--quota-used)]";

  return (
    <div className="grid grid-cols-[26px_1fr_98px] items-center gap-3 tabular-nums">
      <span className="rounded bg-[var(--hover-bg)] py-1 text-center text-[11px] font-medium text-[var(--text-secondary)]">
        {windowLabel(limit.window)}
      </span>
      {expired ? (
        <span className="text-[var(--text-tertiary)]">—</span>
      ) : (
        <div
          className={`space-y-1 ${color}`}
          title={[`${limit.remainingPercent}% left`, paceLabel].filter(Boolean).join(" · ")}
        >
          <div className="flex items-center justify-between leading-4">
            <span className="text-[12px] font-semibold">{used}% used</span>
            {untilLimit !== null &&
              (untilLimit > 0 ? (
                <span className="flex items-center gap-1 text-[10px] font-medium">
                  <TriangleAlert size={11} aria-hidden="true" />
                  Limit in {untilLimit < 60_000 ? "<1m" : `~${countdown(untilLimit)}`}
                </span>
              ) : (
                <button type="button" className="text-[10px]" onClick={onRefresh}>
                  Refresh quota
                </button>
              ))}
          </div>
          <div className="relative">
            <div className="quota-meter" aria-hidden="true">
              <div className="h-full bg-current" style={{ width: `${used}%` }} />
            </div>
            {pace && (
              <span
                className="absolute -inset-y-0.5 w-0.5 -translate-x-1/2 rounded-full bg-[var(--text-primary)] ring-1 ring-[var(--surface-elevated)]"
                style={{ left: `${pace.percent}%` }}
              >
                <span className="sr-only">{paceLabel}</span>
              </span>
            )}
          </div>
        </div>
      )}
      {expired ? (
        <button
          type="button"
          onClick={onRefresh}
          className="justify-self-end text-[11px] text-[var(--quota-used)]"
        >
          Refresh quota
        </button>
      ) : localTime && limit.resetsAt ? (
        <time
          dateTime={limit.resetsAt}
          title={`Resets in ${remaining} · ${localTime} (${resetTime.resolvedOptions().timeZone})`}
          className="flex flex-col items-end"
        >
          <span className="flex items-center gap-1 text-[12px] font-semibold text-[var(--text-primary)]">
            <TimerReset size={13} aria-hidden="true" />
            <span className="sr-only">Resets in</span>
            {remaining}
          </span>
          <span className="text-[10px] text-[var(--text-secondary)]">{localTime}</span>
        </time>
      ) : (
        <span
          className="justify-self-end text-[var(--text-tertiary)]"
          title="No reset time available"
        >
          —
        </span>
      )}
    </div>
  );
}

function ProviderUsage({
  provider,
  now,
  report,
  onRefresh,
}: {
  provider: UsageProvider;
  now: number;
  report?: UsageSample;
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
        Array.from(groupLimits(report.limits), ([group, rows]) => (
          <div key={group} className="space-y-2">
            {group !== provider && (
              <h3 className="text-[11px] font-medium text-[var(--text-primary)]">{group}</h3>
            )}
            {rows.map((limit, index) => (
              <QuotaRow
                key={`${limit.window}-${index}`}
                limit={limit}
                sampledAt={report.sampledAt}
                now={now}
                onRefresh={onRefresh}
              />
            ))}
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
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    // Update the countdown locally without querying either CLI.
    const timer = window.setInterval(() => setNow(Date.now()), 15_000);
    return () => window.clearInterval(timer);
  }, []);

  return (
    <div className="h-full space-y-3 overflow-y-auto p-3">
      <ProviderUsage
        now={now}
        provider="codex"
        report={reports.codex}
        onRefresh={() => onRefresh("codex")}
      />
      <ProviderUsage
        now={now}
        provider="agy"
        report={reports.agy}
        onRefresh={() => onRefresh("agy")}
      />
    </div>
  );
}

// Each provider may have multiple model groups sharing the same window length.
function Summary({ provider, report }: { provider: UsageProvider; report?: Usage }) {
  const windows = new Map<string, number>();
  for (const row of report?.limits ?? []) {
    windows.set(row.window, Math.max(windows.get(row.window) ?? 0, usedPercent(row)));
  }
  const ordered = [...windowOrder, ...windows.keys()].filter(
    (key, i, keys) => windows.has(key) && keys.indexOf(key) === i,
  );
  const name = provider === "codex" ? "Codex" : "Antigravity";
  return (
    <span
      className="flex items-center gap-1"
      title={report?.error ?? `${name} · Highest usage per window`}
    >
      <IconPreset icon={provider === "codex" ? "codex" : "antigravity"} size={13} />
      <span className="sr-only">{name} quota used</span>
      {!report
        ? "…"
        : report.error
          ? "—"
          : ordered.slice(0, 2).map((key) => (
              <span key={key}>
                <span className="text-[var(--text-tertiary)]">{windowLabel(key)}</span>{" "}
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
        className={`flex items-center gap-2 py-1.5 whitespace-nowrap tabular-nums hover:text-[var(--text-primary)] ${active ? "ml-auto" : "flex-1"}`}
      >
        {!active && (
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
