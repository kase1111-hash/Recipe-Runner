// What to keep when the same record was changed on two devices

import type { LibraryTable } from '../db';
import { sampleCookbook, sampleRecipes } from '../data/sampleCookbook';

export type LibraryRow = { id: string } & Record<string, unknown>;

/** JSON with sorted keys: equal content gives equal text */
export function canonical(value: unknown): string {
  return (
    JSON.stringify(value, (_key, inner) =>
      inner && typeof inner === 'object' && !Array.isArray(inner)
        ? Object.fromEntries(Object.entries(inner).sort(([a], [b]) => (a < b ? -1 : 1)))
        : inner
    ) ?? 'null'
  );
}

// Every device starts with the same sample recipes. Knowing how they started
// shows which device changed what, even before the first sync.
const SAMPLES = new Map<string, object>([
  [`cookbooks/${sampleCookbook.id}`, sampleCookbook],
  ...sampleRecipes.map((recipe) => [`recipes/${recipe.id}`, recipe] as const),
]);

/** Whether a sample recipe is still as it came. (Its dates say when this device got it.) */
function isUntouchedSample(table: LibraryTable, row: LibraryRow): boolean {
  const sample = SAMPLES.get(`${table}/${row.id}`);
  return sample !== undefined && canonical({ ...row, created_at: 0, modified_at: 0 }) === canonical({ ...sample, created_at: 0, modified_at: 0 });
}

/** Cooks are only ever added, so both devices' cooks are kept */
function allCooks(mine: unknown, theirs: unknown): unknown[] {
  const cooks = [mine, theirs].flatMap((history) => (Array.isArray(history) ? history : []));
  const unique = [...new Map(cooks.map((cook) => [canonical(cook), cook])).values()];
  return unique.sort((a, b) => String(a?.date).localeCompare(String(b?.date)));
}

/**
 * Merge field by field: whoever changed a field wins it, and if both did, the
 * later edit does. `base` is the record both changes started from, or null if
 * that isn't known. null for `mine` or `theirs` means deleted.
 */
export function mergeRows(
  table: LibraryTable,
  base: LibraryRow | null,
  mine: LibraryRow | null,
  theirs: LibraryRow | null
): LibraryRow | null {
  // Samples deleted from the library don't come back with every new phone
  if (!base && mine && !theirs && isUntouchedSample(table, mine)) return null;

  const before = canonical(base);
  if (canonical(mine) === before) return theirs;
  if (canonical(theirs) === before) return mine;
  if (!mine || !theirs) {
    // Bringing back a bought item would be a nuisance; losing an edited recipe is worse
    return table === 'shoppingList' ? null : (mine ?? theirs);
  }

  const original = base ?? (SAMPLES.get(`${table}/${mine.id}`) as LibraryRow | undefined) ?? { id: mine.id };
  const later = String(mine.modified_at ?? '') >= String(theirs.modified_at ?? '') ? mine : theirs;
  const merged: LibraryRow = { ...theirs };
  let changed = false;
  for (const field of new Set([...Object.keys(mine), ...Object.keys(theirs)])) {
    if (field === 'created_at' || field === 'modified_at') continue;
    const theirValue = canonical(theirs[field]);
    if (canonical(mine[field]) === theirValue) continue;
    if (field === 'cook_history') merged[field] = allCooks(mine[field], theirs[field]);
    else if (canonical(mine[field]) === canonical(original[field])) continue;
    else if (theirValue === canonical(original[field])) merged[field] = mine[field];
    else merged[field] = later[field];
    if (canonical(merged[field]) !== theirValue) changed = true;
  }
  if (changed) merged.modified_at = later.modified_at;
  return merged;
}
