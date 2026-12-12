import { expect, test } from "bun:test";
import { quotaPace } from "../src/lib/quota-pace";

const hour = 3_600_000;
const day = 24 * hour;
const now = Date.parse("2026-01-01T12:00:00Z");

test("60% used after two hours projects another 80 minutes", () => {
  expect(quotaPace("5h", 60, now + 3 * hour, now)).toEqual({
    percent: 40,
    limitAt: now + 80 * 60_000,
  });
});

test("weekly pace uses seven days", () => {
  expect(quotaPace("Weekly", 50, now + 5 * day, now)?.limitAt).toBe(now + 2 * day);
});

test("only warn above even pace and below the limit", () => {
  for (const used of [0, 25, 40, 100]) {
    expect(quotaPace("5h", used, now + 3 * hour, now)).toEqual({ percent: 40, limitAt: null });
  }
});

test("skip unknown windows and resets outside the active window", () => {
  expect(quotaPace("Daily", 60, now + hour, now)).toBeNull();
  for (const timeLeft of [NaN, -hour, 0, 5 * hour, 6 * hour]) {
    expect(quotaPace("5h", 60, now + timeLeft, now)).toBeNull();
  }
});
