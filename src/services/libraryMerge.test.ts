import { describe, expect, it } from 'vitest';
import { sampleRecipes } from '../data/sampleCookbook';
import { canonical, mergeRows, type LibraryRow } from './libraryMerge';

const at = (day: number) => `2026-05-0${day}T10:00:00.000Z`;
const base: LibraryRow = { id: 'r', name: 'Soup', notes: '', tags: ['a'], cook_history: [], modified_at: at(1) };
const cook = (day: number) => ({ date: at(day), rating: 4 });

describe('mergeRows', () => {
  it('ignores the order of fields and missing values', () => {
    expect(canonical({ b: 1, a: { d: 2, c: undefined } })).toBe(canonical({ a: { d: 2 }, b: 1 }));
  });

  it('takes the side that changed', () => {
    const changed = { ...base, name: 'Stew' };
    expect(mergeRows('recipes', base, base, changed)).toEqual(changed);
    expect(mergeRows('recipes', base, changed, base)).toEqual(changed);
    expect(mergeRows('recipes', null, null, changed)).toEqual(changed);
    expect(mergeRows('recipes', null, changed, null)).toEqual(changed);
    expect(mergeRows('recipes', base, base, null)).toBeNull();
    expect(mergeRows('recipes', base, null, base)).toBeNull();
  });

  it('keeps edits to different fields from both devices', () => {
    const mine = { ...base, notes: 'More salt', modified_at: at(2) };
    const theirs = { ...base, favorite: true, modified_at: at(3) };
    expect(mergeRows('recipes', base, mine, theirs)).toEqual({ ...base, notes: 'More salt', favorite: true, modified_at: at(3) });
  });

  it('lets the later edit of the same field win, on either device', () => {
    const early = { ...base, name: 'Stew', modified_at: at(2) };
    const late = { ...base, name: 'Broth', modified_at: at(3) };
    expect(mergeRows('recipes', base, early, late)).toMatchObject({ name: 'Broth' });
    expect(mergeRows('recipes', base, late, early)).toMatchObject({ name: 'Broth' });
  });

  it('keeps the cooks of both devices, in order', () => {
    const before = { ...base, cook_history: [cook(1)] };
    const mine = { ...before, cook_history: [cook(1), cook(4)] };
    const theirs = { ...before, cook_history: [cook(1), cook(3)] };
    expect(mergeRows('recipes', before, mine, theirs)?.cook_history).toEqual([cook(1), cook(3), cook(4)]);
  });

  it('keeps an edited recipe that was deleted elsewhere, but not a shopping item', () => {
    const edited = { ...base, name: 'Stew' };
    expect(mergeRows('recipes', base, edited, null)).toEqual(edited);
    expect(mergeRows('recipes', base, null, edited)).toEqual(edited);
    const item = { id: 'i', checked: false };
    expect(mergeRows('shoppingList', item, { ...item, checked: true }, null)).toBeNull();
  });

  it('does not bring back deleted samples from a new phone, unless they were used', () => {
    const sample = sampleRecipes[0] as unknown as LibraryRow;
    expect(mergeRows('recipes', null, { ...sample, created_at: at(9), modified_at: at(9) }, null)).toBeNull();
    const used = { ...sample, cook_history: [cook(2)] };
    expect(mergeRows('recipes', null, used, null)).toEqual(used);
    // A phone that has none yet gets them
    expect(mergeRows('recipes', null, null, sample)).toEqual(sample);
  });

  it('does not let the untouched samples of a new phone undo months of use', () => {
    const sample = sampleRecipes[0] as unknown as LibraryRow;
    const used = { ...sample, favorite: true, notes: 'Our favourite', cook_history: [cook(2)], created_at: at(1), modified_at: at(2) };
    const fresh = { ...sample, created_at: at(9), modified_at: at(9) };
    expect(mergeRows('recipes', null, fresh, used)).toEqual(used);
    expect(mergeRows('recipes', null, used, fresh)).toMatchObject({ favorite: true, notes: 'Our favourite', cook_history: [cook(2)] });
    // Untouched on both: nothing to send around
    const other = { ...sample, created_at: at(3), modified_at: at(3) };
    expect(mergeRows('recipes', null, fresh, other)).toEqual(other);
  });
});
