import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { nextUsageRefresh } from "@/lib/quota-pace";
import type { Usage, UsageProvider, UsageReports } from "@/lib/types";

const PROVIDERS = ["codex", "agy"] as const;
const CACHE_MS = 5 * 60 * 1000;

export function useUsage(active: boolean) {
  const [reports, setReports] = useState<UsageReports>({});
  const pending = useRef(new Set<UsageProvider>());
  const expiresAt = useRef({ codex: 0, agy: 0 });

  const refresh = useCallback(async (provider: UsageProvider) => {
    if (pending.current.has(provider)) return;
    pending.current.add(provider);
    // Keep the previous reading visible while the CLI runs.
    const report = await invoke<Usage>("get_usage", { provider }).catch(() => ({
      provider,
      limits: [],
      error: "Could not check usage.",
    }));
    pending.current.delete(provider);
    const now = Date.now();
    const resets = report.limits
      .map((row) => Date.parse(row.resetsAt ?? ""))
      .filter((t) => t > now);
    expiresAt.current[provider] = Math.min(now + CACHE_MS, ...resets);
    setReports((prev) => ({ ...prev, [provider]: { ...report, sampledAt: now } }));
  }, []);

  const checkUsage = useCallback(() => {
    for (const provider of PROVIDERS) {
      if (Date.now() >= expiresAt.current[provider]) void refresh(provider);
    }
  }, [refresh]);

  // Only the footer uses the five-minute cache. Opening Usage requests fresh readings.
  useEffect(() => {
    if (active) {
      for (const provider of PROVIDERS) void refresh(provider);
    }
  }, [active, refresh]);

  useEffect(() => {
    if (!active) return;
    const timers = Object.values(reports).map((report) =>
      window.setTimeout(() => void refresh(report.provider), nextUsageRefresh(report) - Date.now()),
    );
    return () => timers.forEach((timer) => window.clearTimeout(timer));
  }, [active, reports, refresh]);

  return { reports, checkUsage };
}
