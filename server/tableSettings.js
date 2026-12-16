// The table-wide settings row (`table_settings`, id 1), cached in memory (the
// speed work): it is read by every world build and every stage broadcast, and
// it only changes through `table_settings:set` (index.js), which calls
// `tableSettingsChanged()` after writing. One server process owns the
// database, so the cache can't go stale behind its back.
import { one } from './db.js';

let cached = null;

export async function tableSettingsRow() {
  if (!cached) {
    const row = await one('SELECT * FROM table_settings WHERE id = 1');
    // Only kept once the row exists (the boot seeds it).
    if (row) cached = row;
    return row ?? {};
  }
  return cached;
}

export function tableSettingsChanged() {
  cached = null;
}
