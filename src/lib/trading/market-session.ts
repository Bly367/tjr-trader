export const NY_TZ = "America/New_York";

export const MARKET_OPEN_ET = "09:30";
export const MARKET_CLOSE_ET = "16:00";

// Alpaca typically lags 10–20s after bar close; 30s is the product settlement gate.
export const ALPACA_BAR_SETTLEMENT_BUFFER_S = 30;

// Approximate RTH minutes (09:30–16:00); used only as a completeness guard, not session math.
const APPROX_US_EQUITY_SESSION_MINUTES = 390;

export const TIMEFRAME_MINUTES: Record<string, number> = {
  "1Min": 1,
  "5Min": 5,
  "15Min": 15,
  "1Hour": 60,
  "1Day": APPROX_US_EQUITY_SESSION_MINUTES,
};

export interface EtTime {
  hour: number;
  minute: number;
  hhmm: string;
  utcIso: string;
}

export function getCurrentEt(now: Date = new Date()): EtTime {
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone: NY_TZ,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  const parts = formatter.formatToParts(now);
  const rawHour = parseInt(parts.find((p) => p.type === "hour")?.value ?? "0", 10);
  // Intl can return "24" for midnight on some runtimes; normalize to 0.
  const hour = rawHour === 24 ? 0 : rawHour;
  const minute = parseInt(parts.find((p) => p.type === "minute")?.value ?? "0", 10);
  const hhmm = `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
  return { hour, minute, hhmm, utcIso: now.toISOString() };
}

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

export function isWithinSessionWindow(
  time: string,
  sessionStart: string,
  sessionEnd: string
): boolean {
  if (sessionStart > sessionEnd) {
    return time >= sessionStart || time <= sessionEnd;
  }
  return time >= sessionStart && time <= sessionEnd;
}

// Weekday + 09:30–16:00 ET only. Holidays are enforced by Alpaca at order time.
export function isMarketHours(now: Date = new Date()): boolean {
  const { hhmm } = getCurrentEt(now);
  const dayFormatter = new Intl.DateTimeFormat("en-US", {
    timeZone: NY_TZ,
    weekday: "short",
  });
  const weekday = dayFormatter.format(now);
  if (weekday === "Sat" || weekday === "Sun") return false;
  return isWithinSessionWindow(hhmm, MARKET_OPEN_ET, MARKET_CLOSE_ET);
}

export interface SessionContext {
  utcIso: string;
  etHhmm: string;
  sessionStart: string;
  sessionEnd: string;
  inSessionWindow: boolean;
  marketOpen: boolean | null;
  simulated: boolean;
}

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

export function isBarComplete(
  barTimestamp: string,
  timeframeMinutes: number,
  bufferSeconds = ALPACA_BAR_SETTLEMENT_BUFFER_S
): boolean {
  const barOpenMs = new Date(barTimestamp).getTime();
  if (isNaN(barOpenMs)) return false;
  const barCloseMs = barOpenMs + timeframeMinutes * 60_000;
  return Date.now() >= barCloseMs + bufferSeconds * 1_000;
}

export interface CompletedBarsResult<T extends { timestamp: string }> {
  bars: T[];
  lastBarComplete: boolean;
  lastBarTimestamp: string | null;
  lastCompleteBarTimestamp: string | null;
}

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
