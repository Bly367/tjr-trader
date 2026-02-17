import type {
  AlpacaAccount,
  AlpacaPosition,
  AlpacaOrder,
  BracketOrderRequest,
} from "@/types/alpaca";

const PAPER_BASE_URL = "https://paper-api.alpaca.markets";

function getHeaders(apiKey?: string, secretKey?: string) {
  const key = apiKey || process.env.ALPACA_API_KEY || "";
  const secret = secretKey || process.env.ALPACA_SECRET_KEY || "";
  return {
    "APCA-API-KEY-ID": key,
    "APCA-API-SECRET-KEY": secret,
    "Content-Type": "application/json",
  };
}

function getBaseUrl(isPaper: boolean = true): string {
  return isPaper ? PAPER_BASE_URL : "https://api.alpaca.markets";
}

async function alpacaFetch<T>(
  path: string,
  options: RequestInit = {},
  apiKey?: string,
  secretKey?: string,
  isPaper: boolean = true
): Promise<T> {
  const url = `${getBaseUrl(isPaper)}${path}`;
  const response = await fetch(url, {
    ...options,
    headers: {
      ...getHeaders(apiKey, secretKey),
      ...options.headers,
    },
  });

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(
      `Alpaca API error (${response.status}): ${errorText}`
    );
  }

  return response.json();
}

export async function getAccount(
  apiKey?: string,
  secretKey?: string
): Promise<AlpacaAccount> {
  return alpacaFetch<AlpacaAccount>("/v2/account", {}, apiKey, secretKey);
}

export async function getPositions(
  apiKey?: string,
  secretKey?: string
): Promise<AlpacaPosition[]> {
  return alpacaFetch<AlpacaPosition[]>("/v2/positions", {}, apiKey, secretKey);
}

export async function getPosition(
  symbol: string,
  apiKey?: string,
  secretKey?: string
): Promise<AlpacaPosition | null> {
  try {
    return await alpacaFetch<AlpacaPosition>(
      `/v2/positions/${symbol}`,
      {},
      apiKey,
      secretKey
    );
  } catch {
    return null;
  }
}

export async function placeBracketOrder(
  order: BracketOrderRequest,
  apiKey?: string,
  secretKey?: string
): Promise<AlpacaOrder> {
  return alpacaFetch<AlpacaOrder>(
    "/v2/orders",
    {
      method: "POST",
      body: JSON.stringify(order),
    },
    apiKey,
    secretKey
  );
}

export async function getOrders(
  status: "open" | "closed" | "all" = "open",
  limit: number = 50,
  apiKey?: string,
  secretKey?: string
): Promise<AlpacaOrder[]> {
  return alpacaFetch<AlpacaOrder[]>(
    `/v2/orders?status=${status}&limit=${limit}`,
    {},
    apiKey,
    secretKey
  );
}

export async function getOrder(
  orderId: string,
  apiKey?: string,
  secretKey?: string
): Promise<AlpacaOrder> {
  return alpacaFetch<AlpacaOrder>(
    `/v2/orders/${orderId}`,
    {},
    apiKey,
    secretKey
  );
}

export async function getOrderByClientOrderId(
  clientOrderId: string,
  apiKey?: string,
  secretKey?: string
): Promise<AlpacaOrder | null> {
  try {
    return await alpacaFetch<AlpacaOrder>(
      `/v2/orders:by_client_order_id?client_order_id=${encodeURIComponent(clientOrderId)}`,
      {},
      apiKey,
      secretKey
    );
  } catch {
    return null;
  }
}

export async function replaceOrder(
  orderId: string,
  updates: { stop_price?: number; limit_price?: number; qty?: number },
  apiKey?: string,
  secretKey?: string,
  isPaper: boolean = true
): Promise<AlpacaOrder> {
  const body: Record<string, unknown> = {};
  if (updates.stop_price != null) body.stop_price = String(updates.stop_price);
  if (updates.limit_price != null) body.limit_price = String(updates.limit_price);
  if (updates.qty != null) body.qty = String(updates.qty);

  if (Object.keys(body).length === 0) {
    throw new Error("replaceOrder requires at least one update (stop_price, limit_price, or qty)");
  }

  return alpacaFetch<AlpacaOrder>(
    `/v2/orders/${orderId}`,
    {
      method: "PATCH",
      body: JSON.stringify(body),
    },
    apiKey,
    secretKey,
    isPaper
  );
}

export async function cancelOrder(
  orderId: string,
  apiKey?: string,
  secretKey?: string
): Promise<void> {
  const url = `${getBaseUrl(true)}/v2/orders/${orderId}`;
  const response = await fetch(url, {
    method: "DELETE",
    headers: getHeaders(apiKey, secretKey),
  });

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`Failed to cancel order: ${errorText}`);
  }
}

export async function cancelAllOrders(
  apiKey?: string,
  secretKey?: string
): Promise<void> {
  const url = `${getBaseUrl(true)}/v2/orders`;
  const response = await fetch(url, {
    method: "DELETE",
    headers: getHeaders(apiKey, secretKey),
  });

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`Failed to cancel all orders: ${errorText}`);
  }
}
