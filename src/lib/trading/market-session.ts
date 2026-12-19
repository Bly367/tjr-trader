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

const HHMM_RE = /^(\d{1,2}):(\d{2})/;
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
const HOUR_MS = 3_600_000;
const EST_OFFSET_MS = -5 * HOUR_MS;
const EDT_OFFSET_MS = -4 * HOUR_MS;

const ET_PARTS_FORMATTER = new Intl.DateTimeFormat("en-US", {
  timeZone: NY_TZ,
  weekday: "short",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

export interface EtTime {
  hour: number;
  minute: number;
  hhmm: string;
  utcIso: string;
  weekday: string;
}

const DAY_MS = 86_400_000;
const dstByYear = new Map<number, { start: number; end: number }>();

function nthWeekdayOfMonth(year: number, monthIndex: number, weekday: number, n: number): number {
  let day = 1;
  let count = 0;
  while (count < n && day <= 31) {
    if (new Date(Date.UTC(year, monthIndex, day)).getUTCDay() === weekday) {
      count++;
      if (count === n) return day;
    }
    day++;
  }
  return day;
}

function nyDstBounds(year: number): { start: number; end: number } {
  let cached = dstByYear.get(year);
  if (cached) return cached;
  const startDay = nthWeekdayOfMonth(year, 2, 0, 2);
  const endDay = nthWeekdayOfMonth(year, 10, 0, 1);
  cached = {
    start: Date.UTC(year, 2, startDay, 7, 0, 0),
    end: Date.UTC(year, 10, endDay, 6, 0, 0),
  };
  dstByYear.set(year, cached);
  return cached;
}

function civilYearFromUtcMs(utcMs: number): number {
  const z = Math.floor(utcMs / DAY_MS) + 719468;
  const era = Math.floor(z / 146097);
  const doe = z - era * 146097;
  const yoe = Math.floor(
    (doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365
  );
  return yoe + era * 400;
}

function nyOffsetMs(utcMs: number): number {
  let year = civilYearFromUtcMs(utcMs + EST_OFFSET_MS);
  let bounds = nyDstBounds(year);
  if (utcMs < bounds.start) {
    year -= 1;
    bounds = nyDstBounds(year);
  } else if (utcMs >= bounds.end) {
    const next = nyDstBounds(year + 1);
    if (utcMs >= next.start) {
      bounds = next;
    }
  }
  return utcMs >= bounds.start && utcMs < bounds.end ? EDT_OFFSET_MS : EST_OFFSET_MS;
}

function readEtPartsFast(utcMs: number): { hour: number; minute: number; weekday: string } {
  const localMs = utcMs + nyOffsetMs(utcMs);
  let dayIndex = Math.floor(localMs / DAY_MS);
  let msInDay = localMs - dayIndex * DAY_MS;
  if (msInDay < 0) {
    msInDay += DAY_MS;
    dayIndex -= 1;
  }
  const minuteOfDay = (msInDay / 60_000) | 0;
  return {
    hour: (minuteOfDay / 60) | 0,
    minute: minuteOfDay % 60,
    weekday: WEEKDAYS[((dayIndex % 7) + 11) % 7],
  };
}

export function getCurrentEtFromMs(utcMs: number): {
  hour: number;
  minute: number;
  hhmm: string;
  weekday: string;
} {
  const { hour, minute, weekday } = readEtPartsFast(utcMs);
  return {
    hour,
    minute,
    hhmm: `${hour < 10 ? "0" : ""}${hour}:${minute < 10 ? "0" : ""}${minute}`,
    weekday,
  };
}

export function readEtPartsIntl(now: Date): { hour: number; minute: number; weekday: string } {
  const parts = ET_PARTS_FORMATTER.formatToParts(now);
  let hour = 0;
  let minute = 0;
  let weekday = "";
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    if (p.type === "hour") {
      const raw = parseInt(p.value, 10);
      // Intl can return "24" for midnight on some runtimes; normalize to 0.
      hour = raw === 24 ? 0 : raw;
    } else if (p.type === "minute") {
      minute = parseInt(p.value, 10);
    } else if (p.type === "weekday") {
      weekday = p.value;
    }
  }
  return { hour, minute, weekday };
}

function readEtParts(now: Date): { hour: number; minute: number; weekday: string } {
  return readEtPartsFast(now.getTime());
}

export function getCurrentEt(now: Date = new Date()): EtTime {
  const parts = getCurrentEtFromMs(now.getTime());
  return {
    ...parts,
    get utcIso() {
      return now.toISOString();
    },
  };
}

export function normalizeHhmm(
  raw: string | null | undefined,
  fallback = "09:30"
): string {
  if (!raw) return fallback;
  const match = HHMM_RE.exec(String(raw).trim());
  if (!match) return fallback;
  const h = parseInt(match[1], 10);
  const m = parseInt(match[2], 10);
  if (h !== h || m !== m || h > 23 || m > 59) return fallback;
  return `${h < 10 ? "0" : ""}${h}:${m < 10 ? "0" : ""}${m}`;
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
  const { hour, minute, weekday } = readEtParts(now);
  if (weekday === "Sat" || weekday === "Sun") return false;
  const hhmm = `${hour < 10 ? "0" : ""}${hour}:${minute < 10 ? "0" : ""}${minute}`;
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
  let marketOpen: boolean | null;
  if (options?.simulateEt && /^\d{1,2}:\d{2}$/.test(options.simulateEt.trim())) {
    etHhmm = normalizeHhmm(options.simulateEt);
    marketOpen = null;
  } else {
    const et = getCurrentEt(now);
    etHhmm = et.hhmm;
    marketOpen =
      et.weekday !== "Sat" &&
      et.weekday !== "Sun" &&
      isWithinSessionWindow(et.hhmm, MARKET_OPEN_ET, MARKET_CLOSE_ET);
  }

  return {
    utcIso: now.toISOString(),
    etHhmm,
    sessionStart: normStart,
    sessionEnd: normEnd,
    inSessionWindow: isWithinSessionWindow(etHhmm, normStart, normEnd),
    marketOpen,
    simulated: !!options?.simulateEt,
  };
}

export function isBarComplete(
  barTimestamp: string,
  timeframeMinutes: number,
  bufferSeconds = ALPACA_BAR_SETTLEMENT_BUFFER_S
): boolean {
  const barOpenMs = Date.parse(barTimestamp);
  if (barOpenMs !== barOpenMs) return false;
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
