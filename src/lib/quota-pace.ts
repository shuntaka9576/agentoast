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
