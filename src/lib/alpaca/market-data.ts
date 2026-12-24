import type { AlpacaBar, AlpacaQuote } from "@/types/alpaca";
import type { Bar } from "@/types/strategy";

const DATA_BASE_URL = "https://data.alpaca.markets";

function getHeaders(apiKey?: string, secretKey?: string) {
  const key = apiKey || process.env.ALPACA_API_KEY || "";
  const secret = secretKey || process.env.ALPACA_SECRET_KEY || "";
  return {
    "APCA-API-KEY-ID": key,
    "APCA-API-SECRET-KEY": secret,
    "Content-Type": "application/json",
  };
}

export type Timeframe = "1Min" | "5Min" | "15Min" | "1Hour" | "1Day";

export async function getBars(
  symbol: string,
  timeframe: Timeframe,
  start: string,
  end?: string,
  limit: number = 200,
  apiKey?: string,
  secretKey?: string
): Promise<Bar[]> {
  const allBars: AlpacaBar[] = [];
  let pageToken: string | null = null;
  const fetchAll = limit <= 0;
  const maxPerPage = 1000;

  do {
    const remaining = fetchAll ? maxPerPage : Math.max(limit - allBars.length, 0);
    if (!fetchAll && remaining <= 0) break;

    const params = new URLSearchParams({
      timeframe,
      start,
      limit: Math.min(remaining || maxPerPage, maxPerPage).toString(),
      adjustment: "split",
      feed: "iex",
    });

    if (end) {
      params.set("end", end);
    }
    if (pageToken) {
      params.set("page_token", pageToken);
    }

    const url = `${DATA_BASE_URL}/v2/stocks/${symbol}/bars?${params}`;
    const response = await fetch(url, {
      headers: getHeaders(apiKey, secretKey),
    });

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`Market data error (${response.status}): ${errorText}`);
    }

    const data = await response.json();
    const bars: AlpacaBar[] = data.bars || [];
    allBars.push(...bars);
    pageToken = data.next_page_token ?? null;
  } while (pageToken);

  const sliced = fetchAll ? allBars : allBars.slice(0, limit);
  const out: Bar[] = new Array(sliced.length);
  for (let i = 0; i < sliced.length; i++) {
    const bar = sliced[i];
    out[i] = {
      timestamp: bar.t,
      open: bar.o,
      high: bar.h,
      low: bar.l,
      close: bar.c,
      volume: bar.v,
    };
  }
  return out;
}

export async function getLatestQuote(
  symbol: string,
  apiKey?: string,
  secretKey?: string
): Promise<AlpacaQuote> {
  const url = `${DATA_BASE_URL}/v2/stocks/${symbol}/quotes/latest?feed=iex`;
  const response = await fetch(url, {
    headers: getHeaders(apiKey, secretKey),
  });

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`Quote error (${response.status}): ${errorText}`);
  }

  const data = await response.json();
  return {
    symbol,
    ask_price: data.quote.ap,
    ask_size: data.quote.as,
    bid_price: data.quote.bp,
    bid_size: data.quote.bs,
    timestamp: data.quote.t,
  };
}

export function calculateATR(bars: Bar[], period: number = 14): number {
  if (bars.length < period + 1) return 0;

  let atr = 0;
  for (let i = 1; i <= period; i++) {
    const high = bars[i].high;
    const low = bars[i].low;
    const prevClose = bars[i - 1].close;
    const hl = high - low;
    const hc = high - prevClose;
    const lc = prevClose - low;
    const absHc = hc < 0 ? -hc : hc;
    const absLc = lc < 0 ? -lc : lc;
    atr += hl > absHc ? (hl > absLc ? hl : absLc) : absHc > absLc ? absHc : absLc;
  }
  atr /= period;

  for (let i = period + 1; i < bars.length; i++) {
    const high = bars[i].high;
    const low = bars[i].low;
    const prevClose = bars[i - 1].close;
    const hl = high - low;
    const hc = high - prevClose;
    const lc = prevClose - low;
    const absHc = hc < 0 ? -hc : hc;
    const absLc = lc < 0 ? -lc : lc;
    const tr = hl > absHc ? (hl > absLc ? hl : absLc) : absHc > absLc ? absHc : absLc;
    atr = (atr * (period - 1) + tr) / period;
  }

  return atr;
}

export function calculateEMA(bars: Bar[], period: number): number[] {
  if (bars.length < period) return [];

  const multiplier = 2 / (period + 1);
  const ema: number[] = new Array(bars.length - period + 1);
  let sum = 0;
  for (let i = 0; i < period; i++) sum += bars[i].close;
  let prev = sum / period;
  ema[0] = prev;

  let outIdx = 1;
  for (let i = period; i < bars.length; i++) {
    prev = (bars[i].close - prev) * multiplier + prev;
    ema[outIdx++] = prev;
  }

  return ema;
}

export function getAverageVolume(bars: Bar[], period: number = 20): number {
  const n = bars.length;
  if (n === 0) return 0;
  const start = n > period ? n - period : 0;
  let sum = 0;
  for (let i = start; i < n; i++) sum += bars[i].volume;
  return sum / (n - start);
}
