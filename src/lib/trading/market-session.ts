/**
 * Market Session Utilities
 *
 * Single source of truth for all time, session, and candle logic in the
 * auto-trading pipeline. All times are in America/New_York, which handles
 * EST (UTC-5) and EDT (UTC-4) automatically via the Intl API.
 *
 * Key responsibilities:
 * - Get current ET wall-clock time
 * - Normalize "HH:mm" strings from various storage formats
 * - Evaluate session window eligibility
 * - Check whether the US equity market is open (by time; no holiday calendar)
 * - Determine whether a candlestick bar is complete
 *
 * Design notes:
 * - `isMarketHours` checks weekday + 09:30–16:00 ET window only.
 *   Alpaca enforces holiday logic at order time; we rely on that as the final guard.
 * - `isBarComplete` uses wall-clock comparison: a bar whose open timestamp is T
 *   is complete at T + timeframeMinutes + bufferSeconds. The buffer (default 30s)
 *   absorbs Alpaca's typical 10–20s data propagation delay.
 */

export const NY_TZ = "America/New_York";

/** Regular US equity session boundaries in ET ("HH:mm") */
export const MARKET_OPEN_ET = "09:30";
export const MARKET_CLOSE_ET = "16:00";

/** Minutes per named timeframe */
export const TIMEFRAME_MINUTES: Record<string, number> = {
  "1Min": 1,
  "5Min": 5,
  "15Min": 15,
  "1Hour": 60,
  "1Day": 390, // approximate; used only for completeness guard
};

// ---------------------------------------------------------------------------
// Time helpers
// ---------------------------------------------------------------------------

export interface EtTime {
  hour: number;
  minute: number;
  /** Zero-padded "HH:mm" */
  hhmm: string;
  /** Full UTC ISO timestamp of the moment sampled */
  utcIso: string;
}

/** Reuse Intl formatters — constructing them dominates hot-path session checks. */
const etHmFormatter = new Intl.DateTimeFormat("en-US", {
  timeZone: NY_TZ,
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

const etWeekdayFormatter = new Intl.DateTimeFormat("en-US", {
  timeZone: NY_TZ,
  weekday: "short",
});

/** Cache ET clock within the same UTC minute (session checks are minute-granular). */
let etCacheMinuteKey = Number.NaN;
let etCache: EtTime | null = null;

/**
 * Returns the current wall-clock time in America/New_York.
 * Pass `now` to make this testable with a fixed Date.
 */
export function getCurrentEt(now: Date = new Date()): EtTime {
  const minuteKey = Math.floor(now.getTime() / 60_000);
  if (etCache && minuteKey === etCacheMinuteKey) {
    etCache.utcIso = now.toISOString();
    return etCache;
  }
  const parts = etHmFormatter.formatToParts(now);
  // Intl can return "24" for midnight on some runtimes; normalise to 0.
  const rawHour = parseInt(parts.find((p) => p.type === "hour")?.value ?? "0", 10);
  const hour = rawHour === 24 ? 0 : rawHour;
  const minute = parseInt(parts.find((p) => p.type === "minute")?.value ?? "0", 10);
  const hhmm = `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
  etCacheMinuteKey = minuteKey;
  etCache = { hour, minute, hhmm, utcIso: now.toISOString() };
  return etCache;
}

/**
 * Parses any time-like string to a zero-padded "HH:mm".
 * Accepts:  "09:30", "9:30", "09:30:00", "09:30:00+00", "09:30:00.000"
 * Falls back to `fallback` (default "09:30") on parse failure.
 */
export function normalizeHhmm(
  raw: string | null | undefined,
  fallback = "09:30"
): string {
  if (!raw) return fallback;
  const match = String(raw).trim().match(/^(\d{1,2}):(\d{2})/);
  if (!match) return fallback;
  const h = parseInt(match[1], 10);
  const m = parseInt(match[2], 10);
  if (isNaN(h) || isNaN(m) || h > 23 || m > 59) return fallback;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

// ---------------------------------------------------------------------------
// Session window
// ---------------------------------------------------------------------------

/**
 * Returns true if `time` falls within [sessionStart, sessionEnd].
 * Handles overnight windows (e.g. "22:00"–"06:00") correctly.
 * All three arguments must be zero-padded "HH:mm".
 */
export function isWithinSessionWindow(
  time: string,
  sessionStart: string,
  sessionEnd: string
): boolean {
  if (sessionStart > sessionEnd) {
    // Overnight session: active at/after start OR at/before end
    return time >= sessionStart || time <= sessionEnd;
  }
  return time >= sessionStart && time <= sessionEnd;
}

// ---------------------------------------------------------------------------
// Market hours
// ---------------------------------------------------------------------------

/**
 * Returns true if the US equity market is currently in regular session.
 * Checks: Mon–Fri AND 09:30–16:00 ET.
 * Does NOT check market holidays — Alpaca enforces that at order placement.
 */
export function isMarketHours(now: Date = new Date()): boolean {
  const { hhmm } = getCurrentEt(now);
  const weekday = etWeekdayFormatter.format(now);
  if (weekday === "Sat" || weekday === "Sun") return false;
  return isWithinSessionWindow(hhmm, MARKET_OPEN_ET, MARKET_CLOSE_ET);
}

// ---------------------------------------------------------------------------
// Session context (used for logging and debug endpoints)
// ---------------------------------------------------------------------------

export interface SessionContext {
  /** UTC ISO timestamp when the context was evaluated */
  utcIso: string;
  /** Current ET time "HH:mm" (or simulated) */
  etHhmm: string;
  /** Normalised session start "HH:mm" */
  sessionStart: string;
  /** Normalised session end "HH:mm" */
  sessionEnd: string;
  /** Whether etHhmm is inside [sessionStart, sessionEnd] */
  inSessionWindow: boolean;
  /** Whether the market is currently in regular hours; null when simulated */
  marketOpen: boolean | null;
  /** True when etHhmm was overridden by simulateEt */
  simulated: boolean;
}

/**
 * Builds a SessionContext for structured logging and the debug endpoint.
 * Pass `options.simulateEt` (e.g. "14:30") to override the real wall clock.
 */
export function getSessionContext(
  sessionStart: string,
  sessionEnd: string,
  options?: { simulateEt?: string }
): SessionContext {
  const now = new Date();
  const normStart = normalizeHhmm(sessionStart);
  const normEnd = normalizeHhmm(sessionEnd);

  let etHhmm: string;
  if (options?.simulateEt && /^\d{1,2}:\d{2}$/.test(options.simulateEt.trim())) {
    etHhmm = normalizeHhmm(options.simulateEt);
  } else {
    etHhmm = getCurrentEt(now).hhmm;
  }

  const inSessionWindow = isWithinSessionWindow(etHhmm, normStart, normEnd);
  const marketOpen = options?.simulateEt ? null : isMarketHours(now);

  return {
    utcIso: now.toISOString(),
    etHhmm,
    sessionStart: normStart,
    sessionEnd: normEnd,
    inSessionWindow,
    marketOpen,
    simulated: !!options?.simulateEt,
  };
}

// ---------------------------------------------------------------------------
// Candle completeness
// ---------------------------------------------------------------------------

/**
 * Returns true if the bar whose open-timestamp is `barTimestamp` is fully
 * closed and settled.
 *
 * Alpaca bar timestamps represent the START (open) of the bar.
 * A 5-minute bar opening at 10:00 closes at 10:05; with a 30-second buffer
 * it is considered complete at 10:05:30.
 *
 * @param barTimestamp    - ISO 8601 timestamp of bar open (UTC)
 * @param timeframeMinutes - Duration of bar in minutes
 * @param bufferSeconds   - Extra settling time after bar close (default 30s)
 */
export function isBarComplete(
  barTimestamp: string,
  timeframeMinutes: number,
  bufferSeconds = 30
): boolean {
  const barOpenMs = new Date(barTimestamp).getTime();
  if (isNaN(barOpenMs)) return false;
  const barCloseMs = barOpenMs + timeframeMinutes * 60_000;
  return Date.now() >= barCloseMs + bufferSeconds * 1_000;
}

export interface CompletedBarsResult<T extends { timestamp: string }> {
  /** Bars with any in-progress final bar removed */
  bars: T[];
  /** Whether the last bar in the original array was complete */
  lastBarComplete: boolean;
  /** ISO timestamp of the last bar (before stripping), or null */
  lastBarTimestamp: string | null;
  /** ISO timestamp of the last COMPLETE bar returned, or null */
  lastCompleteBarTimestamp: string | null;
}

/**
 * Returns a copy of `bars` with the final in-progress bar stripped.
 * Safe to call on an empty array.
 *
 * @param bars              - Array sorted oldest → newest (Alpaca default)
 * @param timeframeMinutes  - Candle duration in minutes
 */
export function getCompletedBars<T extends { timestamp: string }>(
  bars: T[],
  timeframeMinutes: number
): CompletedBarsResult<T> {
  if (bars.length === 0) {
    return {
      bars: [],
      lastBarComplete: false,
      lastBarTimestamp: null,
      lastCompleteBarTimestamp: null,
    };
  }

  const lastBar = bars[bars.length - 1];
  const lastBarComplete = isBarComplete(lastBar.timestamp, timeframeMinutes);
  const completeBars = lastBarComplete ? bars : bars.slice(0, -1);

  return {
    bars: completeBars,
    lastBarComplete,
    lastBarTimestamp: lastBar.timestamp,
    lastCompleteBarTimestamp:
      completeBars.length > 0
        ? completeBars[completeBars.length - 1].timestamp
        : null,
  };
}
