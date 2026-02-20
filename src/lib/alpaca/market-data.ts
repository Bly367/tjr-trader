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

  return (fetchAll ? allBars : allBars.slice(0, limit)).map(alpacaBarToBar);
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

export async function getSnapshot(
  symbol: string,
  apiKey?: string,
  secretKey?: string
): Promise<{
  latestTrade: { price: number; size: number; timestamp: string };
  latestQuote: AlpacaQuote;
  dailyBar: Bar;
}> {
  const url = `${DATA_BASE_URL}/v2/stocks/${symbol}/snapshot?feed=iex`;
  const response = await fetch(url, {
    headers: getHeaders(apiKey, secretKey),
  });

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`Snapshot error (${response.status}): ${errorText}`);
  }

  const data = await response.json();
  return {
    latestTrade: {
      price: data.latestTrade.p,
      size: data.latestTrade.s,
      timestamp: data.latestTrade.t,
    },
    latestQuote: {
      symbol,
      ask_price: data.latestQuote.ap,
      ask_size: data.latestQuote.as,
      bid_price: data.latestQuote.bp,
      bid_size: data.latestQuote.bs,
      timestamp: data.latestQuote.t,
    },
    dailyBar: alpacaBarToBar(data.dailyBar),
  };
}

function alpacaBarToBar(bar: AlpacaBar): Bar {
  return {
    timestamp: bar.t,
    open: bar.o,
    high: bar.h,
    low: bar.l,
    close: bar.c,
    volume: bar.v,
  };
}

export function calculateATR(bars: Bar[], period: number = 14): number {
  if (bars.length < period + 1) return 0;

  const trueRanges: number[] = [];
  for (let i = 1; i < bars.length; i++) {
    const high = bars[i].high;
    const low = bars[i].low;
    const prevClose = bars[i - 1].close;
    const tr = Math.max(high - low, Math.abs(high - prevClose), Math.abs(low - prevClose));
    trueRanges.push(tr);
  }

  let atr = trueRanges.slice(0, period).reduce((s, v) => s + v, 0) / period;
  for (let i = period; i < trueRanges.length; i++) {
    atr = (atr * (period - 1) + trueRanges[i]) / period;
  }

  return atr;
}

export function calculateSMA(bars: Bar[], period: number): number[] {
  const closes = bars.map((b) => b.close);
  const sma: number[] = [];
  for (let i = period - 1; i < closes.length; i++) {
    const sum = closes.slice(i - period + 1, i + 1).reduce((s, v) => s + v, 0);
    sma.push(sum / period);
  }
  return sma;
}

export function calculateEMA(bars: Bar[], period: number): number[] {
  const closes = bars.map((b) => b.close);
  if (closes.length < period) return [];

  const multiplier = 2 / (period + 1);
  const ema: number[] = [];

  const sma = closes.slice(0, period).reduce((s, v) => s + v, 0) / period;
  ema.push(sma);

  for (let i = period; i < closes.length; i++) {
    const val = (closes[i] - ema[ema.length - 1]) * multiplier + ema[ema.length - 1];
    ema.push(val);
  }

  return ema;
}

export function getAverageVolume(bars: Bar[], period: number = 20): number {
  const recentBars = bars.slice(-period);
  if (recentBars.length === 0) return 0;
  return recentBars.reduce((sum, bar) => sum + bar.volume, 0) / recentBars.length;
}
