import { useEffect, useState, useCallback, useRef, useMemo } from "react";
import { listen } from "@tauri-apps/api/event";
import { invoke } from "@tauri-apps/api/core";
import { getVersion } from "@tauri-apps/api/app";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { useNotifications } from "@/hooks/use-notifications";
import { useMute } from "@/hooks/use-mute";
import { useSessions } from "@/hooks/use-sessions";
import { useAppsAllowedApps } from "@/hooks/use-apps-allowed-apps";
import { useUsage } from "@/hooks/use-usage";
import { PanelHeader } from "@/components/panel-header";
import { AppsView } from "@/components/apps-view";
import { UsageFooter, UsageView } from "@/components/usage-view";
import { RepoGroup } from "@/components/repo-group";
import { KeybindHelp } from "@/components/keybind-help";
import { SearchBar } from "@/components/search-bar";
import { Bell } from "lucide-react";
import { fuzzyScore } from "@/lib/fuzzy";
import type {
  AgentStatus,
  Notification,
  PanelView,
  UnifiedGroup,
  FlatItem,
  PaneItem,
  TmuxPane,
  TmuxPaneGroup,
} from "@/lib/types";

export function App() {
  const { notifications, loading, deleteNotification, deleteByPanes, deleteAll, newIds } =
    useNotifications();

  const { globalMuted, isRepoMuted, toggleGlobalMute, toggleRepoMute } = useMute();

  const { groups: sessionGroups, fetchVersion, statusReady } = useSessions();

  const [appVersion, setAppVersion] = useState("");
  const { allowedApps, iconMap: appIconMap } = useAppsAllowedApps();
  const [activeView, setActiveView] = useState<PanelView>("main");
  const { reports, checkUsage } = useUsage(activeView === "usage");
  const [appsSelectedIndex, setAppsSelectedIndex] = useState(0);

  useEffect(() => {
    getVersion()
      .then(setAppVersion)
      .catch(() => {});
  }, []);

  const [selectedKey, setSelectedKey] = useState<SelectedKey | null>(null);
  const [showHelp, setShowHelp] = useState(false);
  const [filterNotifiedOnly, setFilterNotifiedOnly] = useState(false);
  const [filterStatuses, setFilterStatuses] = useState<AgentStatus[]>(["waiting", "running"]);
  const [showNonAgentPanes, setShowNonAgentPanes] = useState(false);
  const [manuallyToggledGroups, setManuallyToggledGroups] = useState<Set<string>>(new Set());
  const [autoExpandedPaneId, setAutoExpandedPaneId] = useState<string | null>(null);
  const autoExpandTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [recentlyCopiedPaneId, setRecentlyCopiedPaneId] = useState<string | null>(null);
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Ephemeral pane injected by the lowercase `t` shortcut when the real
  // focused tmux pane is hidden (non-agent + showNonAgentPanes=false).
  // Cleared the moment the cursor moves to a different row.
  const [ephemeralPane, setEphemeralPane] = useState<TmuxPane | null>(null);

  const [searchActive, setSearchActive] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchCursor, setSearchCursor] = useState(0);
  const savedKeyBeforeSearchRef = useRef<SelectedKey | null>(null);

  const needFetchVersionRef = useRef(-1);
  const repositionCancelledRef = useRef(false);
  const pendingJumpToActiveRef = useRef(false);
  const gPressedAtRef = useRef(0);
  const fetchVersionRef = useRef(fetchVersion);
  fetchVersionRef.current = fetchVersion;

  // Load filter settings from config on mount and stay in sync with Settings edits
  useEffect(() => {
    invoke<boolean>("get_filter_notified_only")
      .then((v) => setFilterNotifiedOnly(v))
      .catch(() => {});
    invoke<AgentStatus[]>("get_filter_statuses")
      .then((v) => setFilterStatuses(v))
      .catch(() => {});
    invoke<boolean>("get_show_non_agent_panes")
      .then((v) => setShowNonAgentPanes(v))
      .catch(() => {});
    const unlisten = listen<AgentStatus[]>("settings:filter_statuses_changed", (event) => {
      setFilterStatuses(event.payload);
    });
    return () => {
      unlisten.then((f) => f()).catch(() => {});
    };
  }, []);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const selectedKeyRef = useRef(selectedKey);
  selectedKeyRef.current = selectedKey;
  const lastIndexRef = useRef(-1);

  const toggleGroupExpanded = useCallback((groupKey: string) => {
    setManuallyToggledGroups((prev) => {
      const next = new Set(prev);
      if (next.has(groupKey)) {
        next.delete(groupKey);
      } else {
        next.add(groupKey);
      }
      return next;
    });
  }, []);

  // Inject the ephemeral pane (set by lowercase `t`) into the session groups
  // so the rest of the pipeline (unifiedGroups → flatItems) treats it like a
  // normal pane for one render. Skips injection when the pane already exists
  // in the live data so duplicates can't appear if showNonAgentPanes flips on.
  const effectiveSessionGroups = useMemo<TmuxPaneGroup[]>(() => {
    if (!ephemeralPane) return sessionGroups;
    const alreadyPresent = sessionGroups.some((g) =>
      g.panes.some((p) => p.paneId === ephemeralPane.paneId),
    );
    if (alreadyPresent) return sessionGroups;
    const groupKey = ephemeralPane.gitRepoRoot ?? ephemeralPane.currentPath;
    const matchedIdx = sessionGroups.findIndex((g) => g.currentPath === groupKey);
    if (matchedIdx >= 0) {
      const next = sessionGroups.slice();
      const target = next[matchedIdx];
      next[matchedIdx] = { ...target, panes: [...target.panes, ephemeralPane] };
      return next;
    }
    const repoName =
      groupKey.split("/").filter(Boolean).pop() ?? ephemeralPane.sessionName ?? groupKey;
    return [
      ...sessionGroups,
      {
        repoName,
        currentPath: groupKey,
        gitBranch: ephemeralPane.gitBranch,
        panes: [ephemeralPane],
      },
    ];
  }, [sessionGroups, ephemeralPane]);

  // Merge notifications and session groups into unified groups
  const unifiedGroups = useMemo(() => {
    // Build tmuxPane -> Notification map (latest notification per pane)
    const paneNotifMap = new Map<string, Notification>();

    for (const n of notifications) {
      if (n.tmuxPane) {
        const existing = paneNotifMap.get(n.tmuxPane);
        if (!existing || n.createdAt > existing.createdAt) {
          paneNotifMap.set(n.tmuxPane, n);
        }
      }
    }

    const map = new Map<string, UnifiedGroup>();

    // Process session groups: create pane items with matched notifications
    for (const sg of effectiveSessionGroups) {
      const groupKey = sg.currentPath;
      const repoName = sg.repoName;
      const gitBranch = sg.gitBranch;

      if (!map.has(groupKey)) {
        map.set(groupKey, {
          groupKey,
          repoName,
          gitBranch,
          paneItems: [],
        });
      }
      const ug = map.get(groupKey)!;

      for (const pane of sg.panes) {
        const notif = paneNotifMap.get(pane.paneId) ?? null;
        ug.paneItems.push({ pane, notification: notif });
      }
    }

    // Collect matched tmuxPanes
    const matchedPanes = new Set<string>();
    for (const ug of map.values()) {
      for (const pi of ug.paneItems) {
        if (pi.pane.paneId) matchedPanes.add(pi.pane.paneId);
      }
    }

    // Add orphaned notifications (not matched to any session pane) grouped by repo
    for (const n of notifications) {
      if (n.tmuxPane && matchedPanes.has(n.tmuxPane)) continue;

      const repoKey = n.repo || "__no_repo__";
      const repoLabel = n.repo || "Notifications";

      // Try to find existing group with same repoName
      let targetGroup: UnifiedGroup | undefined;
      for (const ug of map.values()) {
        if (ug.repoName === repoLabel) {
          targetGroup = ug;
          break;
        }
      }

      if (!targetGroup) {
        const groupKey = `orphan:${repoKey}`;
        if (!map.has(groupKey)) {
          map.set(groupKey, {
            groupKey,
            repoName: repoLabel,
            gitBranch: null,
            paneItems: [],
          });
        }
        targetGroup = map.get(groupKey)!;
      }

      targetGroup.paneItems.push({
        pane: {
          paneId: n.tmuxPane || `notif-${n.id}`,
          panePid: 0,
          sessionName: "",
          windowName: "",
          currentPath: "",
          isActive: false,
          agentType: null,
          agentStatus: null,
          waitingReason: null,
          agentModes: [],
          teamRole: null,
          teamName: null,
          gitRepoRoot: null,
          gitBranch: null,
          currentCommand: null,
        },
        notification: n,
      });
    }

    const result = Array.from(map.values());

    // Sort panes within each group: notified panes first (latest notification on top),
    // then waiting panes, then everything else in a stable order driven by pane
    // identity so running↔idle flips during polling don't reshuffle siblings.
    for (const ug of result) {
      ug.paneItems.sort((a, b) => {
        if (a.notification && b.notification) {
          return b.notification.createdAt.localeCompare(a.notification.createdAt);
        }
        if (a.notification && !b.notification) return -1;
        if (!a.notification && b.notification) return 1;

        const aPri = getPaneAgentPriority(a);
        const bPri = getPaneAgentPriority(b);
        if (aPri !== bPri) return aPri - bPri;

        const bySession = a.pane.sessionName.localeCompare(b.pane.sessionName);
        if (bySession !== 0) return bySession;
        const byWindow = a.pane.windowName.localeCompare(b.pane.windowName);
        if (byWindow !== 0) return byWindow;
        return a.pane.paneId.localeCompare(b.pane.paneId);
      });
    }

    // Consolidate team panes: all teams first (lead first per team), then solo panes.
    // This ensures flatItems order matches the visual render order in ExpandedPanes,
    // which always renders teamGroups before soloItems.
    for (const ug of result) {
      if (!ug.paneItems.some((pi) => pi.pane.teamRole)) continue;

      const teamMap = new Map<string, PaneItem[]>();
      const solos: PaneItem[] = [];
      for (const pi of ug.paneItems) {
        if (!pi.pane.teamRole) {
          solos.push(pi);
        } else {
          const key = `${pi.pane.sessionName}:${pi.pane.windowName}`;
          if (!teamMap.has(key)) teamMap.set(key, []);
          teamMap.get(key)!.push(pi);
        }
      }

      const reordered: PaneItem[] = [];
      for (const members of teamMap.values()) {
        const lead = members.find((p) => p.pane.teamRole === "lead");
        const teammates = members
          .filter((p) => p.pane.teamRole === "teammate")
          .sort((a, b) => (a.pane.teamName ?? "").localeCompare(b.pane.teamName ?? ""));
        if (lead) reordered.push(lead);
        reordered.push(...teammates);
      }
      reordered.push(...solos);
      ug.paneItems = reordered;
    }

    // Sort: notifications first (createdAt desc), then waiting groups, then
    // alphabetical by repoName with groupKey as a stable secondary key so
    // worktree siblings (same repoName, different paths) don't swap on polls.
    result.sort((a, b) => {
      const aLatestTime = getLatestTime(a);
      const bLatestTime = getLatestTime(b);
      if (aLatestTime && bLatestTime) {
        return bLatestTime.localeCompare(aLatestTime);
      }
      if (aLatestTime && !bLatestTime) return -1;
      if (!aLatestTime && bLatestTime) return 1;

      const aPriority = getGroupAgentPriority(a);
      const bPriority = getGroupAgentPriority(b);
      if (aPriority !== bPriority) return aPriority - bPriority;

      const byRepo = a.repoName.localeCompare(b.repoName);
      if (byRepo !== 0) return byRepo;
      return a.groupKey.localeCompare(b.groupKey);
    });

    return result;
  }, [notifications, effectiveSessionGroups]);

  // Filter groups based on filter toggle and configured agent statuses
  const displayGroups = useMemo(() => {
    if (!filterNotifiedOnly) return unifiedGroups;
    const allowed = new Set(filterStatuses);
    return unifiedGroups
      .map((ug) => ({
        ...ug,
        paneItems: ug.paneItems.filter(
          (pi) =>
            pi.notification !== null ||
            (pi.pane.agentStatus !== null && allowed.has(pi.pane.agentStatus)),
        ),
      }))
      .filter((ug) => ug.paneItems.length > 0);
  }, [unifiedGroups, filterNotifiedOnly, filterStatuses]);

  // Auto-collapse groups without notifications (respect manual toggles)
  // When not filtering, always expand the active pane's group
  const collapsedGroups = useMemo(() => {
    const collapsed = new Set<string>();

    // When not filtering, find the active pane's group to keep it expanded
    let activeGroupKey: string | null = null;
    if (!filterNotifiedOnly) {
      for (const ug of displayGroups) {
        if (ug.paneItems.some((pi) => pi.pane.isActive)) {
          activeGroupKey = ug.groupKey;
          break;
        }
      }
    }

    for (const ug of displayGroups) {
      if (manuallyToggledGroups.has(ug.groupKey)) continue;
      if (!groupHasNotifications(ug)) {
        // Don't auto-collapse the active pane's group
        if (ug.groupKey === activeGroupKey) continue;
        collapsed.add(ug.groupKey);
      }
    }
    // Apply manual toggles: toggled groups flip from their auto state
    for (const key of manuallyToggledGroups) {
      const ug = displayGroups.find((g) => g.groupKey === key);
      if (!ug) continue;
      const autoCollapsed = !groupHasNotifications(ug) && key !== activeGroupKey;
      if (autoCollapsed) {
        // Auto would collapse → manual toggle means expanded (don't add)
      } else {
        // Auto would expand → manual toggle means collapsed
        collapsed.add(key);
      }
    }
    return collapsed;
  }, [displayGroups, manuallyToggledGroups, filterNotifiedOnly]);

  // Build flat list of all items for keyboard navigation
  const flatItems = useMemo(() => {
    const result: FlatItem[] = [];
    for (const ug of displayGroups) {
      result.push({ type: "group-header", groupKey: ug.groupKey });
      if (!collapsedGroups.has(ug.groupKey)) {
        for (const pi of ug.paneItems) {
          result.push({ type: "pane-item", groupKey: ug.groupKey, paneItem: pi });
        }
      }
    }
    return result;
  }, [displayGroups, collapsedGroups]);

  // Group-header indices in document order so n/N traverse linearly, vim style.
  const searchMatches = useMemo(() => {
    const q = searchQuery.trim();
    if (q === "") return [] as number[];
    const out: number[] = [];
    const groupByKey = new Map<string, UnifiedGroup>();
    for (const ug of displayGroups) groupByKey.set(ug.groupKey, ug);
    for (let i = 0; i < flatItems.length; i++) {
      const item = flatItems[i];
      if (item.type !== "group-header") continue;
      const ug = groupByKey.get(item.groupKey);
      if (!ug) continue;
      const target = `${ug.repoName} ${ug.gitBranch ?? ""}`.trim();
      if (fuzzyScore(q, target) !== null) out.push(i);
    }
    return out;
  }, [searchQuery, flatItems, displayGroups]);

  useEffect(() => {
    if (searchMatches.length === 0) {
      if (searchCursor !== 0) setSearchCursor(0);
      return;
    }
    if (searchCursor >= searchMatches.length) setSearchCursor(0);
  }, [searchMatches, searchCursor]);

  // Group keys whose header matched the query — scopes HighlightText so
  // non-matching groups don't show stray amber spans.
  const matchedGroupKeys = useMemo(() => {
    const set = new Set<string>();
    for (const idx of searchMatches) {
      const item = flatItems[idx];
      if (item?.type === "group-header") set.add(item.groupKey);
    }
    return set;
  }, [searchMatches, flatItems]);

  // Read latest matches/items via refs so this effect only fires on query
  // change — subscribing to flatItems would reset the cursor on every poll.
  const searchMatchesRef = useRef(searchMatches);
  searchMatchesRef.current = searchMatches;
  const flatItemsRef = useRef(flatItems);
  flatItemsRef.current = flatItems;
  useEffect(() => {
    if (!searchActive) return;
    const matches = searchMatchesRef.current;
    if (matches.length === 0) return;
    setSearchCursor(0);
    const target = flatItemsRef.current[matches[0]];
    if (target) {
      repositionCancelledRef.current = true;
      setSelectedKey(keyFromItem(target));
    }
  }, [searchQuery, searchActive]);

  // Resolve the numeric index of the currently-selected key. Falls back to the
  // last known index (clamped) when the key disappears so the cursor stays near
  // its old position instead of snapping to the top or activating a random item.
  const selectedIndex = useMemo(() => {
    if (flatItems.length === 0) {
      lastIndexRef.current = -1;
      return -1;
    }
    const hit = indexOfKey(flatItems, selectedKey);
    if (hit >= 0) {
      lastIndexRef.current = hit;
      return hit;
    }
    if (selectedKey === null) {
      return -1;
    }
    const clamped = Math.min(Math.max(lastIndexRef.current, 0), flatItems.length - 1);
    return clamped;
  }, [flatItems, selectedKey]);

  // Move the cursor to the real tmux-focused pane. When the pane is hidden
  // (non-agent + showNonAgentPanes=false), inject it as ephemeral so it
  // shows up for one render. Shared by the `t` shortcut and the panel-open
  // auto-focus.
  const focusOnRealPane = useCallback((real: TmuxPane) => {
    const items = flatItemsRef.current;
    const existing = items.findIndex(
      (f) => f.type === "pane-item" && f.paneItem.pane.paneId === real.paneId,
    );
    repositionCancelledRef.current = true;
    if (existing >= 0) {
      setSelectedKey(keyFromItem(items[existing]));
    } else {
      setEphemeralPane(real);
      setSelectedKey({ kind: "pane", paneId: real.paneId });
    }
  }, []);

  // Esc routing — the Rust side intercepts Esc at the AppKit local-monitor
  // layer and re-delivers it as `panel:esc`. The native event never reaches
  // WebKit, so all Esc semantics inside the panel funnel through here.
  const handleEscRef = useRef<() => void>(() => {});
  handleEscRef.current = () => {
    if (showHelp) {
      setShowHelp(false);
      return;
    }
    if (searchActive) {
      cancelSearch();
      return;
    }
    if (activeView !== "main") {
      setActiveView("main");
      return;
    }
    void invoke("hide_panel");
  };
  useEffect(() => {
    const unlisten = listen("panel:esc", () => handleEscRef.current());
    return () => {
      unlisten.then((f) => f()).catch(() => {});
    };
  }, []);

  // Reset selection when panel is shown
  useEffect(() => {
    const unlisten = listen("panel:shown", () => {
      checkUsage();
      setSelectedKey(null);
      lastIndexRef.current = -1;
      repositionCancelledRef.current = false;
      needFetchVersionRef.current = fetchVersionRef.current;
      // Always start on the main view — the apps view is a one-shot launcher.
      setActiveView("main");
      setAppsSelectedIndex(0);
      // Search state is per-session — clear it on every panel show.
      setSearchActive(false);
      setSearchQuery("");
      setSearchCursor(0);
      savedKeyBeforeSearchRef.current = null;
    });
    // The native panel stays mounted when hidden. Stop usage timers on dismissal.
    const onHidden = listen("panel:hidden", () => setActiveView("main"));
    return () => {
      unlisten.then((f) => f()).catch(() => {});
      onHidden.then((f) => f()).catch(() => {});
    };
  }, [checkUsage]);

  // Pick the initial cursor position when fresh data arrives and no selection
  // exists yet. Once a key is set, we never overwrite it here — the derived
  // selectedIndex memo handles "item disappeared" via nearest-index fallback.
  useEffect(() => {
    if (flatItems.length === 0) {
      if (selectedKey !== null) setSelectedKey(null);
      return;
    }
    if (selectedKey !== null) return;
    if (repositionCancelledRef.current) return;
    // Wait until sessions data is fresh after panel show
    if (needFetchVersionRef.current >= 0 && fetchVersion <= needFetchVersionRef.current) {
      return;
    }

    // Hold selection if the active pane's group is manually collapsed.
    // The auto-expand useEffect will remove it from manuallyToggledGroups,
    // re-render will include the active pane in flatItems, and this effect
    // will re-run and pick the active pane below.
    if (!filterNotifiedOnly) {
      const activeGroup = displayGroups.find((ug) => ug.paneItems.some((pi) => pi.pane.isActive));
      if (
        activeGroup &&
        manuallyToggledGroups.has(activeGroup.groupKey) &&
        collapsedGroups.has(activeGroup.groupKey)
      ) {
        return;
      }
    }

    needFetchVersionRef.current = -1;

    // If notifications exist, focus the pane with the most recent notification
    let latest: { idx: number; at: string } | null = null;
    for (let i = 0; i < flatItems.length; i++) {
      const f = flatItems[i];
      if (f.type === "pane-item" && f.paneItem.notification) {
        if (!latest || f.paneItem.notification.createdAt > latest.at) {
          latest = { idx: i, at: f.paneItem.notification.createdAt };
        }
      }
    }
    if (latest) {
      setSelectedKey(keyFromItem(flatItems[latest.idx]));
      return;
    }

    // Prefer the first pane, but fall back to the first header so collapsed
    // groups (filter mode / no-notification groups) still get a selection —
    // otherwise Enter on a freshly opened panel hides the panel instead of
    // expanding the group.
    const selectFirstItem = (items: FlatItem[]) => {
      if (items.length === 0) return;
      const paneIdx = items.findIndex((f) => f.type !== "group-header");
      setSelectedKey(keyFromItem(items[paneIdx >= 0 ? paneIdx : 0]));
    };

    // No notifications — mirror the real tmux focused pane (covers
    // non-agent panes that backend promotion would otherwise hide).
    if (!filterNotifiedOnly) {
      let cancelled = false;
      void (async () => {
        const real = await invoke<TmuxPane | null>("get_focused_pane").catch(() => null);
        if (cancelled) return;
        if (selectedKeyRef.current !== null) return;
        if (real) focusOnRealPane(real);
        else selectFirstItem(flatItemsRef.current);
      })();
      return () => {
        cancelled = true;
      };
    }

    selectFirstItem(flatItems);
  }, [
    flatItems,
    filterNotifiedOnly,
    fetchVersion,
    selectedKey,
    displayGroups,
    manuallyToggledGroups,
    collapsedGroups,
    focusOnRealPane,
  ]);

  // On panel show, auto-expand the active pane's group if it was manually
  // collapsed, so the cursor can reach the active pane. Runs only while the
  // initial cursor positioning is pending (no selection, no user interaction).
  useEffect(() => {
    if (selectedKeyRef.current !== null) return;
    if (repositionCancelledRef.current) return;
    if (filterNotifiedOnly) return;
    if (needFetchVersionRef.current >= 0 && fetchVersion <= needFetchVersionRef.current) {
      return;
    }
    const activeGroup = displayGroups.find((ug) => ug.paneItems.some((pi) => pi.pane.isActive));
    if (!activeGroup) return;
    if (!manuallyToggledGroups.has(activeGroup.groupKey)) return;
    if (!collapsedGroups.has(activeGroup.groupKey)) return;
    setManuallyToggledGroups((prev) => {
      if (!prev.has(activeGroup.groupKey)) return prev;
      const next = new Set(prev);
      next.delete(activeGroup.groupKey);
      return next;
    });
  }, [displayGroups, manuallyToggledGroups, collapsedGroups, filterNotifiedOnly, fetchVersion]);

  // Shift+T: jump cursor to the currently active tmux pane once it appears in flatItems
  useEffect(() => {
    if (!pendingJumpToActiveRef.current) return;
    const activeIdx = flatItems.findIndex(
      (f) => f.type === "pane-item" && f.paneItem.pane.isActive,
    );
    if (activeIdx >= 0) {
      pendingJumpToActiveRef.current = false;
      repositionCancelledRef.current = true;
      setSelectedKey(keyFromItem(flatItems[activeIdx]));
    }
  }, [flatItems]);

  // Drop the ephemeral pane (set by lowercase `t`) the moment the cursor moves
  // to a different row, or whenever showNonAgentPanes flips on (since all
  // non-agent panes become visible naturally).
  useEffect(() => {
    if (!ephemeralPane) return;
    if (showNonAgentPanes) {
      setEphemeralPane(null);
      return;
    }
    if (selectedKey?.kind !== "pane" || selectedKey.paneId !== ephemeralPane.paneId) {
      setEphemeralPane(null);
    }
  }, [selectedKey, ephemeralPane, showNonAgentPanes]);

  // Scroll selected item into view
  useEffect(() => {
    const container = scrollContainerRef.current;
    if (!container) return;
    const el = container.querySelector(`[data-nav-index="${selectedIndex}"]`);
    if (el) {
      el.scrollIntoView({ block: "nearest" });
    }
  }, [selectedIndex]);

  // Delayed auto-expand: after 300ms on a selected pane with body text, expand it
  useEffect(() => {
    if (autoExpandTimerRef.current) {
      clearTimeout(autoExpandTimerRef.current);
      autoExpandTimerRef.current = null;
    }
    setAutoExpandedPaneId(null);

    if (selectedIndex < 0) return;
    const item = flatItems[selectedIndex];
    if (item?.type !== "pane-item" || !item.paneItem.notification?.body) return;

    const paneId = item.paneItem.pane.paneId;
    autoExpandTimerRef.current = setTimeout(() => {
      setAutoExpandedPaneId(paneId);
      autoExpandTimerRef.current = null;
    }, 300);

    return () => {
      if (autoExpandTimerRef.current) {
        clearTimeout(autoExpandTimerRef.current);
        autoExpandTimerRef.current = null;
      }
    };
  }, [selectedIndex, flatItems]);

  // Scroll into view after auto-expand (card height may change)
  useEffect(() => {
    if (!autoExpandedPaneId) return;
    const container = scrollContainerRef.current;
    if (!container) return;
    const el = container.querySelector(`[data-nav-index="${selectedIndex}"]`);
    if (el) {
      el.scrollIntoView({ block: "nearest" });
    }
  }, [autoExpandedPaneId, selectedIndex]);

  const cancelSearch = useCallback(() => {
    setSearchActive(false);
    setSearchQuery("");
    setSearchCursor(0);
    if (savedKeyBeforeSearchRef.current) {
      repositionCancelledRef.current = true;
      setSelectedKey(savedKeyBeforeSearchRef.current);
      savedKeyBeforeSearchRef.current = null;
    }
  }, []);

  const jumpToMatch = useCallback(
    (direction: 1 | -1) => {
      const matches = searchMatches;
      if (matches.length === 0) return;
      const next = (searchCursor + direction + matches.length) % matches.length;
      const target = flatItems[matches[next]];
      if (!target) return;
      repositionCancelledRef.current = true;
      setSearchCursor(next);
      setSelectedKey(keyFromItem(target));
    },
    [searchMatches, searchCursor, flatItems],
  );

  const activatePaneItem = useCallback((paneItem: PaneItem) => {
    if (paneItem.notification) {
      void invoke("delete_notifications_by_pane", {
        tmuxPane: paneItem.notification.tmuxPane,
      });
    }
    void invoke("focus_terminal", {
      tmuxPane: paneItem.pane.paneId,
      terminalBundleId: paneItem.notification?.terminalBundleId ?? "",
    });
  }, []);

  const activateAppByBundleId = useCallback((bundleId: string) => {
    void invoke("activate_app", { bundleId }).catch((err) => {
      // Activation can fail when the app is no longer running — keep the
      // panel responsive and log instead of throwing in the UI.
      console.warn("activate_app failed:", err);
    });
    void invoke("hide_panel");
  }, []);

  const toggleUsageView = () => {
    setActiveView((view) => (view === "usage" ? "main" : "usage"));
  };

  // Keyboard navigation — ref callback pattern for stable listener.
  // Esc is intercepted at the AppKit level and re-delivered via `panel:esc`
  // (handled by handleEscRef above), so this handler never sees it.
  const keyHandlerRef = useRef<(e: KeyboardEvent) => void>(() => {});
  keyHandlerRef.current = (e: KeyboardEvent) => {
    // While the search input is mounted, swallow keystrokes so j/k/d don't
    // fire underneath the typing cursor.
    if (searchActive) return;
    if (e.key === "?") {
      e.preventDefault();
      setShowHelp((prev) => !prev);
      return;
    }
    if (e.key === "u" && !showHelp && !e.metaKey && !e.ctrlKey && !e.altKey) {
      e.preventDefault();
      if (!e.repeat) toggleUsageView();
      return;
    }
    if (activeView === "usage") return;
    // Apps view has its own (much smaller) navigation surface. Handle it
    // inline so the main-view branch below stays focused on the unified
    // group/pane list.
    if (activeView === "apps") {
      switch (e.key) {
        case "j":
        case "ArrowDown":
          if (showHelp) return;
          e.preventDefault();
          if (allowedApps.length > 0) {
            setAppsSelectedIndex((prev) => Math.min(prev + 3, allowedApps.length - 1));
          }
          return;
        case "k":
        case "ArrowUp":
          if (showHelp) return;
          e.preventDefault();
          if (allowedApps.length > 0) {
            setAppsSelectedIndex((prev) => Math.max(prev - 3, 0));
          }
          return;
        case "h":
        case "ArrowLeft":
          if (showHelp) return;
          e.preventDefault();
          if (allowedApps.length > 0) {
            setAppsSelectedIndex((prev) => Math.max(prev - 1, 0));
          }
          return;
        case "l":
        case "ArrowRight":
          if (showHelp) return;
          e.preventDefault();
          if (allowedApps.length > 0) {
            setAppsSelectedIndex((prev) => Math.min(prev + 1, allowedApps.length - 1));
          }
          return;
        case "Enter":
          if (showHelp) return;
          e.preventDefault();
          if (allowedApps.length > 0) {
            const target = allowedApps[Math.min(appsSelectedIndex, allowedApps.length - 1)];
            if (target) activateAppByBundleId(target.bundleId);
          }
          return;
        case "g":
          if (showHelp || e.shiftKey) return;
          e.preventDefault();
          {
            const now = Date.now();
            if (now - gPressedAtRef.current < 500) {
              gPressedAtRef.current = 0;
              if (allowedApps.length > 0) setAppsSelectedIndex(0);
            } else {
              gPressedAtRef.current = now;
            }
          }
          return;
        case "G":
          if (showHelp) return;
          e.preventDefault();
          gPressedAtRef.current = 0;
          if (allowedApps.length > 0) {
            setAppsSelectedIndex(allowedApps.length - 1);
          }
          return;
        default:
          // Apps view swallows other keys so main-view shortcuts (d/D/C/E/F/T/Tab)
          // don't fire while the user is browsing pinned apps.
          return;
      }
    }
    switch (e.key) {
      case "a":
        if (showHelp) break;
        e.preventDefault();
        setAppsSelectedIndex(0);
        setActiveView("apps");
        break;
      case "j":
        if (showHelp) break;
        e.preventDefault();
        repositionCancelledRef.current = true;
        if (flatItems.length > 0) {
          const cur = indexOfKey(flatItems, selectedKeyRef.current);
          const base = cur >= 0 ? cur : lastIndexRef.current;
          const nextIdx = Math.min(base + 1, flatItems.length - 1);
          setSelectedKey(keyFromItem(flatItems[nextIdx]));
        }
        break;
      case "k":
        if (showHelp) break;
        e.preventDefault();
        repositionCancelledRef.current = true;
        if (flatItems.length > 0) {
          const cur = indexOfKey(flatItems, selectedKeyRef.current);
          const base = cur >= 0 ? cur : lastIndexRef.current;
          const nextIdx = Math.max(base - 1, 0);
          setSelectedKey(keyFromItem(flatItems[nextIdx]));
        }
        break;
      case "Enter": {
        if (showHelp) break;
        e.preventDefault();
        repositionCancelledRef.current = true;
        // Resolve by key at keypress time — protects against flatItems having
        // been re-sorted (e.g. a new notification) between last render and now.
        const resolvedIdx = indexOfKey(flatItems, selectedKeyRef.current);
        const item = resolvedIdx >= 0 ? flatItems[resolvedIdx] : undefined;
        if (!item) {
          void invoke("hide_panel");
          break;
        }
        if (item.type === "group-header") {
          toggleGroupExpanded(item.groupKey);
        } else if (item.type === "pane-item") {
          void invoke("hide_panel");
          activatePaneItem(item.paneItem);
        }
        break;
      }
      case "d": {
        if (showHelp || e.shiftKey) break;
        e.preventDefault();
        const resolvedIdx = indexOfKey(flatItems, selectedKeyRef.current);
        const item = resolvedIdx >= 0 ? flatItems[resolvedIdx] : undefined;
        if (!item) break;
        if (item.type === "group-header") {
          const ug = unifiedGroups.find((g) => g.groupKey === item.groupKey);
          if (ug) {
            const paneIds = ug.paneItems.map((pi) => pi.pane.paneId);
            void deleteByPanes(paneIds);
          }
        } else if (item.type === "pane-item" && item.paneItem.notification) {
          void deleteNotification(item.paneItem.notification.id);
        }
        break;
      }
      case "D": {
        if (showHelp) break;
        e.preventDefault();
        void deleteAll();
        break;
      }
      case "C": {
        if (showHelp) break;
        e.preventDefault();
        setManuallyToggledGroups(() => {
          const next = new Set<string>();
          for (const ug of unifiedGroups) {
            if (groupHasNotifications(ug)) {
              next.add(ug.groupKey);
            } else if (!filterNotifiedOnly && ug.paneItems.some((pi) => pi.pane.isActive)) {
              // Active group is auto-expanded, so toggle it to collapse
              next.add(ug.groupKey);
            }
          }
          return next;
        });
        if (flatItems.length > 0) {
          setSelectedKey(keyFromItem(flatItems[0]));
        } else {
          setSelectedKey(null);
        }
        break;
      }
      case "E": {
        if (showHelp) break;
        e.preventDefault();
        setManuallyToggledGroups(() => {
          const next = new Set<string>();
          for (const ug of unifiedGroups) {
            if (!groupHasNotifications(ug)) {
              // Skip the active group — it's already auto-expanded
              if (!filterNotifiedOnly && ug.paneItems.some((pi) => pi.pane.isActive)) {
                continue;
              }
              next.add(ug.groupKey);
            }
          }
          return next;
        });
        break;
      }
      case "F": {
        if (showHelp) break;
        e.preventDefault();
        setFilterNotifiedOnly((prev) => {
          const next = !prev;
          void invoke("save_filter_notified_only", { value: next });
          return next;
        });
        // flatItems will be rebuilt on the next render; clear key so the
        // reposition effect picks the new cursor the same way it does on open.
        setSelectedKey(null);
        repositionCancelledRef.current = false;
        break;
      }
      case "T": {
        if (showHelp) break;
        e.preventDefault();
        pendingJumpToActiveRef.current = true;
        setShowNonAgentPanes((prev) => {
          const next = !prev;
          void invoke("save_show_non_agent_panes", { value: next });
          return next;
        });
        break;
      }
      case "t": {
        if (showHelp || e.shiftKey || e.metaKey || e.ctrlKey || e.altKey) break;
        e.preventDefault();
        void (async () => {
          const real = await invoke<TmuxPane | null>("get_focused_pane").catch(() => null);
          if (!real) return;
          focusOnRealPane(real);
        })();
        break;
      }
      case "y": {
        if (showHelp || e.shiftKey) break;
        e.preventDefault();
        const resolvedIdx = indexOfKey(flatItems, selectedKeyRef.current);
        const item = resolvedIdx >= 0 ? flatItems[resolvedIdx] : undefined;
        if (!item || item.type !== "pane-item") break;
        const paneId = item.paneItem.pane.paneId;
        void writeText(`Please take a look at tmux pane ${paneId}.`).then(() => {
          setRecentlyCopiedPaneId(paneId);
          if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
          copiedTimerRef.current = setTimeout(() => {
            setRecentlyCopiedPaneId(null);
            copiedTimerRef.current = null;
          }, 1000);
        });
        break;
      }
      case "g": {
        if (showHelp || e.shiftKey) break;
        e.preventDefault();
        const now = Date.now();
        if (now - gPressedAtRef.current < 500) {
          gPressedAtRef.current = 0;
          repositionCancelledRef.current = true;
          if (flatItems.length > 0) {
            setSelectedKey(keyFromItem(flatItems[0]));
          }
        } else {
          gPressedAtRef.current = now;
        }
        break;
      }
      case "G": {
        if (showHelp) break;
        e.preventDefault();
        gPressedAtRef.current = 0;
        repositionCancelledRef.current = true;
        if (flatItems.length > 0) {
          setSelectedKey(keyFromItem(flatItems[flatItems.length - 1]));
        }
        break;
      }
      case "Tab": {
        if (showHelp) break;
        e.preventDefault();
        repositionCancelledRef.current = true;
        const direction = e.shiftKey ? -1 : 1;
        const target = findNextPaneByPredicate(
          displayGroups,
          selectedKeyRef.current,
          direction,
          (pi) => pi.notification !== null,
        );
        if (target) {
          if (collapsedGroups.has(target.groupKey)) {
            toggleGroupExpanded(target.groupKey);
          }
          setSelectedKey({ kind: "pane", paneId: target.paneId });
        }
        break;
      }
      case "r":
      case "R": {
        if (showHelp || e.metaKey || e.ctrlKey || e.altKey) break;
        if (e.key === "r" && e.shiftKey) break;
        e.preventDefault();
        repositionCancelledRef.current = true;
        const direction = e.key === "R" ? -1 : 1;
        const target = findNextPaneByPredicate(
          displayGroups,
          selectedKeyRef.current,
          direction,
          (pi) => pi.pane.agentStatus === "running",
        );
        if (target) {
          if (collapsedGroups.has(target.groupKey)) {
            toggleGroupExpanded(target.groupKey);
          }
          setSelectedKey({ kind: "pane", paneId: target.paneId });
        }
        break;
      }
      case "/": {
        if (showHelp) break;
        e.preventDefault();
        savedKeyBeforeSearchRef.current = selectedKeyRef.current;
        setSearchQuery("");
        setSearchCursor(0);
        setSearchActive(true);
        break;
      }
      case "n": {
        if (showHelp || e.shiftKey || e.metaKey || e.ctrlKey || e.altKey) break;
        if (searchMatches.length === 0) break;
        e.preventDefault();
        jumpToMatch(1);
        break;
      }
      case "N": {
        if (showHelp || e.metaKey || e.ctrlKey || e.altKey) break;
        if (searchMatches.length === 0) break;
        e.preventDefault();
        jumpToMatch(-1);
        break;
      }
    }
  };
  useEffect(() => {
    const handler = (e: KeyboardEvent) => keyHandlerRef.current(e);
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, []);

  // Derive selected IDs for highlighting
  const currentItem = selectedIndex >= 0 ? flatItems[selectedIndex] : undefined;
  const selectedNotificationId =
    currentItem?.type === "pane-item" && currentItem.paneItem.notification
      ? currentItem.paneItem.notification.id
      : null;
  const selectedPaneId =
    currentItem?.type === "pane-item" ? currentItem.paneItem.pane.paneId : null;
  const selectedGroupHeaderKey = currentItem?.type === "group-header" ? currentItem.groupKey : null;

  const isEmpty = displayGroups.length === 0;

  return (
    <div className="h-screen flex flex-col items-center px-4 pb-4 pt-0.5 bg-transparent">
      <div className="tray-arrow" />
      <div className="w-full flex-1 min-h-0 flex flex-col bg-[var(--panel-bg)] backdrop-blur-xl rounded-xl border border-[var(--border-primary)] overflow-hidden">
        <PanelHeader
          globalMuted={globalMuted}
          filterNotifiedOnly={filterNotifiedOnly}
          filterStatuses={filterStatuses}
          showNonAgentPanes={showNonAgentPanes}
          appsViewActive={activeView === "apps"}
          onToggleFilter={() => {
            setFilterNotifiedOnly((prev) => {
              const next = !prev;
              void invoke("save_filter_notified_only", { value: next });
              return next;
            });
          }}
          onToggleShowNonAgentPanes={() => {
            setShowNonAgentPanes((prev) => {
              const next = !prev;
              void invoke("save_show_non_agent_panes", { value: next });
              return next;
            });
          }}
          onDeleteAll={() => void deleteAll()}
          onToggleGlobalMute={() => void toggleGlobalMute()}
          appVersion={appVersion}
          onToggleAppsView={() => {
            setAppsSelectedIndex(0);
            setActiveView((v) => (v === "apps" ? "main" : "apps"));
          }}
        />

        <div className="relative flex-1 min-h-0">
          {activeView === "usage" ? (
            <UsageView reports={reports} />
          ) : activeView === "apps" ? (
            <div className="h-full overflow-y-auto">
              <AppsView
                allowedApps={allowedApps}
                iconMap={appIconMap}
                selectedIndex={appsSelectedIndex}
                onSelectIndex={setAppsSelectedIndex}
                onActivate={activateAppByBundleId}
              />
            </div>
          ) : (
            <div className="h-full overflow-y-auto" ref={scrollContainerRef}>
              {loading ? (
                <div className="flex items-center justify-center h-full">
                  <div className="text-xs text-[var(--text-muted)]">Loading...</div>
                </div>
              ) : isEmpty ? (
                <div className="flex flex-col items-center justify-center h-full gap-3">
                  <Bell size={32} className="text-[var(--text-faint)]" />
                  <p className="text-xs text-[var(--text-muted)]">No notifications yet</p>
                </div>
              ) : (
                displayGroups.map((ug) => (
                  <RepoGroup
                    key={ug.groupKey}
                    groupKey={ug.groupKey}
                    repoName={ug.repoName}
                    gitBranch={ug.gitBranch}
                    paneItems={ug.paneItems}
                    expanded={!collapsedGroups.has(ug.groupKey)}
                    isMuted={isRepoMuted(ug.groupKey)}
                    isHeaderSelected={selectedGroupHeaderKey === ug.groupKey}
                    headerNavIndex={flatItems.findIndex(
                      (f) => f.type === "group-header" && f.groupKey === ug.groupKey,
                    )}
                    newIds={newIds}
                    selectedId={selectedNotificationId}
                    selectedPaneId={selectedPaneId}
                    flatItems={flatItems}
                    autoExpandedPaneId={autoExpandedPaneId}
                    recentlyCopiedPaneId={recentlyCopiedPaneId}
                    statusReady={statusReady}
                    highlightQuery={matchedGroupKeys.has(ug.groupKey) ? searchQuery : ""}
                    onDeleteNotification={(id) => void deleteNotification(id)}
                    onDeleteByPanes={(paneIds) => void deleteByPanes(paneIds)}
                    onToggleRepoMute={(path) => void toggleRepoMute(path)}
                    onToggleExpand={() => toggleGroupExpanded(ug.groupKey)}
                  />
                ))
              )}
            </div>
          )}
          {showHelp && <KeybindHelp onClose={() => setShowHelp(false)} />}
        </div>
        {!showHelp && !searchActive && (
          <UsageFooter
            reports={reports}
            active={activeView === "usage"}
            onToggle={toggleUsageView}
            onHelp={() => setShowHelp(true)}
          />
        )}
        {searchActive && activeView === "main" && (
          <SearchBar
            query={searchQuery}
            matchCount={searchMatches.length}
            matchPosition={searchMatches.length > 0 ? searchCursor + 1 : 0}
            onChange={setSearchQuery}
            onConfirm={() => setSearchActive(false)}
          />
        )}
      </div>
    </div>
  );
}

type SelectedKey = { kind: "pane"; paneId: string } | { kind: "group"; groupKey: string };

function keyFromItem(f: FlatItem): SelectedKey {
  if (f.type === "group-header") {
    return { kind: "group", groupKey: f.groupKey };
  }
  return { kind: "pane", paneId: f.paneItem.pane.paneId };
}

function findNextPaneByPredicate(
  displayGroups: UnifiedGroup[],
  currentKey: SelectedKey | null,
  direction: 1 | -1,
  predicate: (pi: PaneItem) => boolean,
): { groupKey: string; paneId: string } | null {
  type FlatPane = { groupKey: string; paneItem: PaneItem };
  const allPanes: FlatPane[] = [];
  for (const ug of displayGroups) {
    for (const pi of ug.paneItems) {
      allPanes.push({ groupKey: ug.groupKey, paneItem: pi });
    }
  }
  const total = allPanes.length;
  if (total === 0) return null;
  const outOfBounds = direction === 1 ? -1 : total;

  let startIdx: number;
  if (currentKey?.kind === "pane") {
    const idx = allPanes.findIndex((p) => p.paneItem.pane.paneId === currentKey.paneId);
    startIdx = idx < 0 ? outOfBounds : idx;
  } else if (currentKey?.kind === "group") {
    const first = allPanes.findIndex((p) => p.groupKey === currentKey.groupKey);
    startIdx = first < 0 ? outOfBounds : direction === 1 ? first - 1 : first;
  } else {
    startIdx = outOfBounds;
  }

  for (let step = 1; step <= total; step++) {
    const raw = startIdx + direction * step;
    const idx = ((raw % total) + total) % total;
    const fp = allPanes[idx];
    if (predicate(fp.paneItem)) {
      return { groupKey: fp.groupKey, paneId: fp.paneItem.pane.paneId };
    }
  }
  return null;
}

function indexOfKey(items: FlatItem[], key: SelectedKey | null): number {
  if (key === null) return -1;
  if (key.kind === "pane") {
    return items.findIndex((f) => f.type === "pane-item" && f.paneItem.pane.paneId === key.paneId);
  }
  return items.findIndex((f) => f.type === "group-header" && f.groupKey === key.groupKey);
}

function groupHasNotifications(ug: UnifiedGroup): boolean {
  return ug.paneItems.some((pi) => pi.notification !== null);
}

function getLatestTime(ug: UnifiedGroup): string | null {
  let latest: string | null = null;
  for (const pi of ug.paneItems) {
    if (pi.notification && (!latest || pi.notification.createdAt > latest)) {
      latest = pi.notification.createdAt;
    }
  }
  return latest;
}

// Sort order: waiting → running → idle → none. `running` is surfaced above
// `idle` so actively-working groups float up; the tradeoff is that polling-
// induced running⇔idle flips can reshuffle neighbors. `none` sinks to the
// bottom when shell panes are mixed in via show_non_agent.
function getPaneAgentPriority(pi: PaneItem): number {
  const s = pi.pane.agentStatus;
  if (s === "waiting") return 1;
  if (s === "running") return 2;
  if (s === "idle") return 3;
  return 4;
}

function getGroupAgentPriority(ug: UnifiedGroup): number {
  let best = 4;
  for (const pi of ug.paneItems) {
    const s = pi.pane.agentStatus;
    if (s === "waiting") return 1;
    if (s === "running" && best > 2) best = 2;
    else if (s === "idle" && best > 3) best = 3;
  }
  return best;
}
