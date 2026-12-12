import type { UsageSample } from "./types";

const HOUR = 60 * 60 * 1000;

export function quotaPace(window: string, used: number, reset: number, sampledAt: number) {
  const duration = window === "5h" ? 5 * HOUR : window === "Weekly" ? 7 * 24 * HOUR : 0;
  const elapsed = duration - (reset - sampledAt);
  if (!(elapsed > 0 && elapsed < duration)) return null;

  // Anchor the average to the CLI sample so a cached reading keeps the same forecast.
  const percent = (100 * elapsed) / duration;
  const limitAt = used > percent && used < 100 ? sampledAt + (elapsed * (100 - used)) / used : null;
  return { percent, limitAt };
}

export function nextUsageRefresh({ limits, sampledAt }: UsageSample) {
  let next = sampledAt + 60_000;
  for (const limit of limits) {
    const reset = Date.parse(limit.resetsAt ?? "");
    if (reset > sampledAt) next = Math.min(next, reset);
    const pace = quotaPace(limit.window, 100 - limit.remainingPercent, reset, sampledAt);
    // Near the limit, rounded percentages can produce repeated sub-second estimates.
    if (pace?.limitAt != null) next = Math.min(next, Math.max(sampledAt + 15_000, pace.limitAt));
  }
  return next;
}
