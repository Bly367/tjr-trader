# Secure Scheduled Endpoint

## Endpoint

```
POST /api/auto-trade/trigger
```

This is the dedicated endpoint for cron-job.org. It is distinct from
`/api/auto-trade/scan` (which the UI uses for manual triggers) so that:

- cron-job.org has its own authenticated, checkpoint-aware entry point
- The UI scan path is unaffected by scheduler changes
- Logs are clearly attributed to trigger source

---

## Authentication Design

Two header mechanisms are accepted, in priority order:

### Primary: `x-cron-secret` (recommended for cron-job.org)

```http
POST /api/auto-trade/trigger
x-cron-secret: your-secret-value-here
Content-Type: application/json
```

This is the preferred method because cron-job.org's UI makes it straightforward
to set custom headers, and using a dedicated header name (`x-cron-secret`) makes
it visually obvious in logs what authenticated the request.

### Fallback: `Authorization: Bearer`

```http
POST /api/auto-trade/trigger
Authorization: Bearer your-secret-value-here
Content-Type: application/json
```

This fallback exists for compatibility with tools (e.g., curl, GitHub Actions)
that use standard Bearer auth.

---

## Security Notes

1. **Constant-time comparison**: Token comparison uses a constant-time byte XOR
   to prevent timing-attack oracle vulnerabilities. `if (token === secret)` is
   never used.

2. **No token in logs**: The actual secret value is never written to logs. Only
   `hasToken: true/false` and `cronSecretConfigured: true/false` appear.

3. **POST only**: `GET` requests return `405 Method Not Allowed`. This prevents
   browser tab prefetches, link-following bots, and accidental triggers from
   URL-sharing.

4. **No query-string token**: The secret is never accepted as a URL query
   parameter (`?secret=...`). Query parameters are logged by reverse proxies,
   load balancers, and CDNs. Headers are not.

5. **Environment variable only**: `CRON_SECRET` must be set in Vercel's
   environment variable UI (Project Settings → Environment Variables). It must
   never be committed to source code or `.env` files tracked by git.

---

## Auth Flow (Code)

```typescript
// Priority 1: x-cron-secret header
const headerDirect = request.headers.get("x-cron-secret");
if (headerDirect) return headerDirect.trim();

// Priority 2: Authorization: Bearer <token>
const authHeader = request.headers.get("authorization");
const match = authHeader?.match(/^Bearer\s+(.+)$/i);
if (match?.[1]) return match[1].trim();
```

Constant-time comparison:

```typescript
function isAuthorized(token: string, cronSecret: string): boolean {
  if (token.length !== cronSecret.length) return false;
  let mismatch = 0;
  for (let i = 0; i < token.length; i++) {
    mismatch |= token.charCodeAt(i) ^ cronSecret.charCodeAt(i);
  }
  return mismatch === 0;
}
```

---

## Example Request Shape (cron-job.org)

```
Method:  POST
URL:     https://your-app.vercel.app/api/auto-trade/trigger
Headers:
  x-cron-secret: <CRON_SECRET>
  x-trigger-source: cron-job.org   (optional, shows up in logs)
Body:    (empty)
```

---

## Response Shape

### Success (HTTP 200)

```json
{
  "success": true,
  "triggerSource": "cron-job.org",
  "utcTime": "2026-03-15T14:35:00.123Z",
  "currentBoundary": "2026-03-15T14:30:00.000Z",
  "missedWindowCount": 1,
  "windowsProcessed": 1,
  "windowsSkippedStale": 0,
  "windowsSkippedDuplicate": 0,
  "elapsedMs": 3420,
  "windows": [
    {
      "boundaryTs": "2026-03-15T14:30:00.000Z",
      "status": "completed",
      "scanned": 5,
      "executed": 0,
      "blocked": 5
    }
  ]
}
```

### Unauthorized (HTTP 401)

```json
{
  "success": false,
  "error": "Unauthorized"
}
```

### Server misconfiguration (HTTP 500)

```json
{
  "success": false,
  "error": "Server misconfiguration: missing required environment variables",
  "missing": ["CRON_SECRET", "SUPABASE_SERVICE_ROLE_KEY"]
}
```

### Method not allowed (HTTP 405)

```json
{
  "error": "Method Not Allowed. Use POST with x-cron-secret header.",
  "hint": "See docs/architecture/secure-scheduled-endpoint.md"
}
```

---

## Timeout Guidance for cron-job.org

Set the request timeout to **90 seconds**. The scan runs:
- ~5 symbols × ~3s each = 15s typical
- Plus DB overhead: ~1–2s
- Plus Alpaca latency: ~1–3s
- Total: typically 20–40s

90 seconds provides ample headroom for catch-up runs (multiple windows) without
hitting cron-job.org's timeout.

---

## Distinguishing cron-job.org from UI Scans in Logs

| Trigger | Endpoint | Log `triggerSource` |
|---|---|---|
| cron-job.org | `POST /api/auto-trade/trigger` | `cron-job.org` (or value of `x-trigger-source` header) |
| Manual UI | `POST /api/auto-trade/scan` | `manual-ui` |
| GitHub Actions manual | `POST /api/auto-trade/trigger` | `github-actions-manual` |
| Simulated session | `POST /api/auto-trade/scan?simulateSessionEt=14:30` | `manual-sim-14:30` |
