import { describe, it, expect } from "vitest";
import * as fc from "fast-check";
import {
  USER_SETTINGS_ON_CONFLICT,
  userSettingsUpsertOptions,
} from "../settings-upsert";

describe("settings upsert (bug b713bdd)", () => {
  it("always pairs upsert with onConflict user_id", () => {
    fc.assert(
      fc.property(fc.string({ minLength: 8, maxLength: 36 }), (userId) => {
        const opts = userSettingsUpsertOptions();
        expect(opts.onConflict).toBe("user_id");
        expect(USER_SETTINGS_ON_CONFLICT).toBe("user_id");
        // Idempotent key: same user_id is the conflict target
        expect(typeof userId).toBe("string");
        expect(opts.onConflict).toBe(USER_SETTINGS_ON_CONFLICT);
      }),
      { numRuns: 50 }
    );
  });
});
