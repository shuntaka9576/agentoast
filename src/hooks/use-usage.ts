import { useCallback, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { Usage, UsageProvider, UsageReports } from "@/lib/types";

const CACHE_MS = 5 * 60 * 1000;

export function useUsage() {
  const [reports, setReports] = useState<UsageReports>({});
  const pending = useRef(new Set<UsageProvider>());
  const expiresAt = useRef({ codex: 0, agy: 0 });

  const refresh = useCallback(async (provider: UsageProvider, force = false) => {
    if (pending.current.has(provider)) return;
    if (!force && Date.now() < expiresAt.current[provider]) return;
    pending.current.add(provider);
    setReports((prev) => ({ ...prev, [provider]: undefined }));
    const report = await invoke<Usage>("get_usage", { provider }).catch(() => ({
      provider,
      limits: [],
      error: "Could not check usage. Try again.",
    }));
    pending.current.delete(provider);
    // Recheck when a window resets, even if the cached sample is still recent.
    const now = Date.now();
    const resets = report.limits
      .map((row) => Date.parse(row.resetsAt ?? ""))
      .filter((t) => t > now);
    expiresAt.current[provider] = Math.min(now + CACHE_MS, ...resets);
    setReports((prev) => ({ ...prev, [provider]: { ...report, sampledAt: now } }));
  }, []);

  const checkUsage = useCallback(() => {
    void refresh("codex");
    void refresh("agy");
  }, [refresh]);

  return { reports, checkUsage, refresh };
}
