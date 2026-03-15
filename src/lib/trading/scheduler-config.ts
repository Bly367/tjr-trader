/**
 * Scheduler Environment Configuration
 *
 * Central validation layer for all settings consumed by the scheduled
 * auto-trading pipeline. Called once per trigger invocation so any
 * misconfiguration fails loudly before any trading logic runs.
 *
 * Hard requirements: the trigger endpoint will return HTTP 500 if any
 * of these are absent.
 *
 * Soft requirements: warnings are logged but execution proceeds (individual
 * users without Alpaca keys will be skipped at runtime).
 */

export interface SchedulerEnvConfig {
  cronSecret: string;
  supabaseUrl: string;
  supabaseAnonKey: string;
  supabaseServiceRoleKey: string;
  /** Fallback Alpaca key — users without per-user keys rely on this */
  alpacaApiKey: string | undefined;
  alpacaSecretKey: string | undefined;
  /** Resolved public base URL of the Vercel deployment */
  appBaseUrl: string | undefined;
  /** Maximum age (minutes) of a 5-min candle boundary before it is treated as stale */
  maxStaleCandleMinutes: number;
  /** Whether to default new users to dry-run until they opt in */
  dryRunDefault: boolean;
}

export interface EnvValidationResult {
  ok: boolean;
  missing: string[];
  warnings: string[];
  config: SchedulerEnvConfig;
}

/** Environment variables that MUST be set for the scheduler to operate. */
const HARD_REQUIRED = [
  "NEXT_PUBLIC_SUPABASE_URL",
  "NEXT_PUBLIC_SUPABASE_ANON_KEY",
  "SUPABASE_SERVICE_ROLE_KEY",
  "CRON_SECRET",
] as const;

/**
 * Validates all scheduler-related environment variables.
 *
 * Secrets are never echoed into the returned object — only presence
 * is checked. The resolved `config` object is safe to log (no secret values).
 */
export function validateSchedulerEnv(): EnvValidationResult {
  const missing: string[] = [];
  const warnings: string[] = [];

  for (const key of HARD_REQUIRED) {
    if (!process.env[key]) missing.push(key);
  }

  if (!process.env.ALPACA_API_KEY) {
    warnings.push(
      "ALPACA_API_KEY not set — relies on per-user Alpaca keys in user_settings"
    );
  }
  if (!process.env.ALPACA_SECRET_KEY) {
    warnings.push(
      "ALPACA_SECRET_KEY not set — relies on per-user Alpaca keys in user_settings"
    );
  }

  const appBaseUrl =
    process.env.NEXT_PUBLIC_APP_URL ??
    (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : undefined);

  if (!appBaseUrl) {
    warnings.push(
      "NEXT_PUBLIC_APP_URL / VERCEL_URL not set — app base URL unresolvable (not needed for runtime, useful for self-checks)"
    );
  }

  const rawStale = parseInt(process.env.MAX_STALE_CANDLE_MINUTES ?? "30", 10);
  const maxStaleCandleMinutes = isNaN(rawStale) || rawStale < 5 ? 30 : rawStale;

  const config: SchedulerEnvConfig = {
    // Secrets intentionally stored as empty string when missing so the type
    // is always string (callers must check `ok` before trusting these).
    cronSecret: process.env.CRON_SECRET ?? "",
    supabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL ?? "",
    supabaseAnonKey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "",
    supabaseServiceRoleKey: process.env.SUPABASE_SERVICE_ROLE_KEY ?? "",
    alpacaApiKey: process.env.ALPACA_API_KEY,
    alpacaSecretKey: process.env.ALPACA_SECRET_KEY,
    appBaseUrl,
    maxStaleCandleMinutes,
    dryRunDefault: true,
  };

  return { ok: missing.length === 0, missing, warnings, config };
}

/**
 * Returns a safe summary for logging — no secret values, only presence flags.
 */
export function schedulerConfigSummary(result: EnvValidationResult): Record<string, unknown> {
  return {
    ok: result.ok,
    missing: result.missing,
    warningCount: result.warnings.length,
    cronSecretSet: !!result.config.cronSecret,
    supabaseUrlSet: !!result.config.supabaseUrl,
    supabaseServiceRoleSet: !!result.config.supabaseServiceRoleKey,
    alpacaApiKeySet: !!result.config.alpacaApiKey,
    alpacaSecretKeySet: !!result.config.alpacaSecretKey,
    appBaseUrl: result.config.appBaseUrl ?? "(not set)",
    maxStaleCandleMinutes: result.config.maxStaleCandleMinutes,
  };
}
