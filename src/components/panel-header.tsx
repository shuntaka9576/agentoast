import { Bell, BellOff, Filter, Trash2 } from "lucide-react";
import { AppsTabIcon, TmuxIcon } from "@/components/icons/source-icon";
import type { AgentStatus } from "@/lib/types";

interface PanelHeaderProps {
  globalMuted: boolean;
  filterNotifiedOnly: boolean;
  filterStatuses?: AgentStatus[];
  showNonAgentPanes: boolean;
  appsViewActive: boolean;
  onToggleFilter: () => void;
  onToggleShowNonAgentPanes: () => void;
  onDeleteAll: () => void;
  onToggleGlobalMute: () => void;
  appVersion: string;
  onToggleAppsView: () => void;
}

export function PanelHeader({
  globalMuted,
  filterNotifiedOnly,
  filterStatuses = ["waiting", "running"],
  showNonAgentPanes,
  appsViewActive,
  onToggleFilter,
  onToggleShowNonAgentPanes,
  onDeleteAll,
  onToggleGlobalMute,
  appVersion,
  onToggleAppsView,
}: PanelHeaderProps) {
  const filterTargets = ["notified", ...filterStatuses].join(", ");
  return (
    <div className="flex items-center justify-between px-4 py-3 border-b border-[var(--border-primary)]">
      <div className="flex items-center gap-1">
        <button
          tabIndex={-1}
          onClick={onToggleFilter}
          className={`p-1.5 rounded-md hover:bg-[var(--hover-bg-strong)] transition-colors ${
            filterNotifiedOnly
              ? "text-[var(--text-primary)]"
              : "text-[var(--text-tertiary)] hover:text-[var(--text-secondary)]"
          }`}
          title={filterNotifiedOnly ? "Show all (F)" : `Filter: ${filterTargets} (F)`}
        >
          <Filter size={14} fill={filterNotifiedOnly ? "currentColor" : "none"} />
        </button>
        <button
          tabIndex={-1}
          onClick={onToggleShowNonAgentPanes}
          className={`p-1.5 rounded-md hover:bg-[var(--hover-bg-strong)] transition-colors ${
            showNonAgentPanes
              ? "text-[var(--text-primary)]"
              : "text-[var(--text-tertiary)] hover:text-[var(--text-secondary)]"
          }`}
          title={showNonAgentPanes ? "Hide non-agent panes" : "Show non-agent panes"}
        >
          <TmuxIcon size={14} />
        </button>
        <button
          tabIndex={-1}
          onClick={onToggleAppsView}
          className={`p-1.5 rounded-md hover:bg-[var(--hover-bg-strong)] transition-colors ${
            appsViewActive
              ? "text-[var(--text-primary)]"
              : "text-[var(--text-tertiary)] hover:text-[var(--text-secondary)]"
          }`}
          title={appsViewActive ? "Back to notifications (a)" : "Open apps (a)"}
        >
          <AppsTabIcon size={14} />
        </button>
      </div>
      <div className="flex items-center gap-1">
        <button
          tabIndex={-1}
          onClick={onToggleGlobalMute}
          className="p-1.5 rounded-md text-[var(--text-tertiary)] hover:text-[var(--text-secondary)] hover:bg-[var(--hover-bg-strong)] transition-colors"
          title={`${globalMuted ? "Unmute notifications" : "Mute notifications"} — Agentoast v${appVersion}`}
        >
          {globalMuted ? <BellOff size={14} /> : <Bell size={14} />}
        </button>
        <button
          tabIndex={-1}
          onClick={onDeleteAll}
          className="p-1.5 rounded-md text-[var(--text-tertiary)] hover:text-[var(--delete-hover-text)] hover:bg-[var(--hover-bg-strong)] transition-colors"
          title="Delete all"
        >
          <Trash2 size={14} />
        </button>
      </div>
    </div>
  );
}
