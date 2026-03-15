/**
 * Tests for market-session.ts
 *
 * These tests cover: ET time parsing, session window evaluation,
 * candle completeness, and normalisation edge cases.
 */

import { describe, it, expect } from "vitest";
import {
  normalizeHhmm,
  isWithinSessionWindow,
  getCompletedBars,
  isBarComplete,
  getSessionContext,
} from "../market-session";

// ---------------------------------------------------------------------------
// normalizeHhmm
// ---------------------------------------------------------------------------

describe("normalizeHhmm", () => {
  it("passes through a well-formed zero-padded time", () => {
    expect(normalizeHhmm("09:30")).toBe("09:30");
    expect(normalizeHhmm("16:00")).toBe("16:00");
  });

  it("pads a single-digit hour", () => {
    expect(normalizeHhmm("9:30")).toBe("09:30");
    expect(normalizeHhmm("9:05")).toBe("09:05");
  });

  it("strips seconds from PostgreSQL TIME format '09:30:00'", () => {
    expect(normalizeHhmm("09:30:00")).toBe("09:30");
    expect(normalizeHhmm("16:00:00")).toBe("16:00");
  });

  it("strips timezone suffix from TIME WITH TIME ZONE", () => {
    expect(normalizeHhmm("09:30:00+00")).toBe("09:30");
    expect(normalizeHhmm("09:30:00-05:00")).toBe("09:30");
  });

  it("returns fallback for null or undefined", () => {
    expect(normalizeHhmm(null)).toBe("09:30");
    expect(normalizeHhmm(undefined)).toBe("09:30");
    expect(normalizeHhmm("")).toBe("09:30");
  });

  it("returns fallback for garbage strings", () => {
    expect(normalizeHhmm("not-a-time")).toBe("09:30");
    expect(normalizeHhmm("25:99")).toBe("09:30");
  });

  it("respects custom fallback argument", () => {
    expect(normalizeHhmm(null, "10:00")).toBe("10:00");
  });
});

// ---------------------------------------------------------------------------
// isWithinSessionWindow
// ---------------------------------------------------------------------------

describe("isWithinSessionWindow", () => {
  it("returns true when time equals session start", () => {
    expect(isWithinSessionWindow("09:30", "09:30", "16:00")).toBe(true);
  });

  it("returns true when time equals session end", () => {
    expect(isWithinSessionWindow("16:00", "09:30", "16:00")).toBe(true);
  });

  it("returns true for mid-session time", () => {
    expect(isWithinSessionWindow("13:45", "09:30", "16:00")).toBe(true);
  });

  it("returns false before session start", () => {
    expect(isWithinSessionWindow("09:29", "09:30", "16:00")).toBe(false);
  });

  it("returns false after session end", () => {
    expect(isWithinSessionWindow("16:01", "09:30", "16:00")).toBe(false);
  });

  it("handles overnight session — time after start", () => {
    expect(isWithinSessionWindow("22:30", "22:00", "06:00")).toBe(true);
  });

  it("handles overnight session — time before end", () => {
    expect(isWithinSessionWindow("05:00", "22:00", "06:00")).toBe(true);
  });

  it("handles overnight session — time outside", () => {
    expect(isWithinSessionWindow("12:00", "22:00", "06:00")).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// isBarComplete
// ---------------------------------------------------------------------------

describe("isBarComplete", () => {
  it("returns true for a bar that closed >30s ago", () => {
    // Bar opened 10 minutes ago → 5-minute bar closed 5 minutes ago → complete
    const openMs = Date.now() - 10 * 60_000;
    const ts = new Date(openMs).toISOString();
    expect(isBarComplete(ts, 5)).toBe(true);
  });

  it("returns false for a bar that just opened (current bar)", () => {
    const ts = new Date().toISOString();
    expect(isBarComplete(ts, 5)).toBe(false);
  });

  it("returns false for a bar whose close is in the future", () => {
    // Bar opened 2 minutes ago → 5-minute bar closes in 3 minutes → not complete
    const openMs = Date.now() - 2 * 60_000;
    const ts = new Date(openMs).toISOString();
    expect(isBarComplete(ts, 5)).toBe(false);
  });

  it("returns false for a bar that closed but is within the buffer window", () => {
    // Bar opened 5m10s ago → closed 10s ago → within default 30s buffer → not complete
    const openMs = Date.now() - (5 * 60_000 + 10_000);
    const ts = new Date(openMs).toISOString();
    expect(isBarComplete(ts, 5, 30)).toBe(false);
  });

  it("returns true when past buffer", () => {
    const openMs = Date.now() - (5 * 60_000 + 35_000);
    const ts = new Date(openMs).toISOString();
    expect(isBarComplete(ts, 5, 30)).toBe(true);
  });

  it("returns false for an invalid timestamp", () => {
    expect(isBarComplete("not-a-date", 5)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// getCompletedBars
// ---------------------------------------------------------------------------

describe("getCompletedBars", () => {
  function makeBar(minsAgo: number): { timestamp: string; close: number } {
    return {
      timestamp: new Date(Date.now() - minsAgo * 60_000).toISOString(),
      close: 100,
    };
  }

  it("returns an empty result for an empty array", () => {
    const r = getCompletedBars([], 5);
    expect(r.bars).toHaveLength(0);
    expect(r.lastBarComplete).toBe(false);
    expect(r.lastBarTimestamp).toBeNull();
    expect(r.lastCompleteBarTimestamp).toBeNull();
  });

  it("strips the last bar when it is still forming", () => {
    const bars = [makeBar(15), makeBar(10), makeBar(2)]; // last bar opened 2 min ago
    const r = getCompletedBars(bars, 5);
    expect(r.bars).toHaveLength(2);
    expect(r.lastBarComplete).toBe(false);
  });

  it("keeps all bars when the last bar is complete", () => {
    const bars = [makeBar(20), makeBar(15), makeBar(6)]; // last bar opened 6 min ago → 5-min bar complete
    const r = getCompletedBars(bars, 5);
    expect(r.bars).toHaveLength(3);
    expect(r.lastBarComplete).toBe(true);
  });

  it("reports lastBarTimestamp and lastCompleteBarTimestamp correctly", () => {
    const old = makeBar(15);
    const current = makeBar(1); // still forming
    const r = getCompletedBars([old, current], 5);
    expect(r.lastBarTimestamp).toBe(current.timestamp);
    expect(r.lastCompleteBarTimestamp).toBe(old.timestamp);
  });
});

// ---------------------------------------------------------------------------
// getSessionContext
// ---------------------------------------------------------------------------

describe("getSessionContext", () => {
  it("marks simulated=true when simulateEt is provided", () => {
    const ctx = getSessionContext("09:30", "16:00", { simulateEt: "14:30" });
    expect(ctx.simulated).toBe(true);
    expect(ctx.etHhmm).toBe("14:30");
    expect(ctx.inSessionWindow).toBe(true);
    expect(ctx.marketOpen).toBeNull();
  });

  it("marks session outside window via simulation", () => {
    const ctx = getSessionContext("09:30", "16:00", { simulateEt: "17:00" });
    expect(ctx.inSessionWindow).toBe(false);
  });

  it("normalises session times from raw DB format", () => {
    const ctx = getSessionContext("9:30:00", "16:00:00", { simulateEt: "12:00" });
    expect(ctx.sessionStart).toBe("09:30");
    expect(ctx.sessionEnd).toBe("16:00");
  });

  it("returns utcIso as a valid ISO string", () => {
    const ctx = getSessionContext("09:30", "16:00");
    expect(() => new Date(ctx.utcIso)).not.toThrow();
    expect(ctx.utcIso).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });
});
