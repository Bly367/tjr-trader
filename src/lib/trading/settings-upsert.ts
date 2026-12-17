/** Conflict target for user_settings upsert — must match UNIQUE(user_id). */
export const USER_SETTINGS_ON_CONFLICT = "user_id" as const;

export function userSettingsUpsertOptions() {
  return { onConflict: USER_SETTINGS_ON_CONFLICT };
}
