import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LibraryStore } from '../../server/libraryStore.mjs';
import { addNewSamples, sampleCookbook, sampleRecipes, seedSampleData } from '../data/sampleCookbook';
import {
  addCookHistoryEntry, addShoppingListItems, createCookbook, createRecipe, db, deleteCookbook, deleteRecipe,
  deleteShoppingListItems, getRecipe, LIBRARY_TABLES, toggleFavorite, updateRecipe, updateShoppingListItem,
} from '../db';
import type { Cookbook, Recipe, ShoppingListItem } from '../types';
import { canonical } from './libraryMerge';
import { firstSync, isUpToDate, serverHasVersion, startLibrarySync, syncLibrary } from './librarySync';
import { writeStored } from './storage';

let store: LibraryStore;
let online: boolean;
let requests: number;
/** Runs after the server handled a request, before this device gets the answer */
let meanwhile: (() => Promise<unknown>) | null;

// Every device has its own database. Here they take turns in the same one.
const devices = new Map<string, Record<string, object[]>>();
let current = 'pc';

async function on(device: string) {
  if (device !== current) {
    devices.set(current, Object.fromEntries(await Promise.all(db.tables.map(async (t) => [t.name, await t.toArray()]))));
    for (const table of db.tables) {
      await table.clear();
      await table.bulkAdd(devices.get(device)?.[table.name] ?? []);
    }
    current = device;
  }
}

/** Like the live connection does after every change on the server */
async function sync(device = current) {
  await on(device);
  serverHasVersion(store.version());
  await syncLibrary();
}

async function library() {
  const rows = await Promise.all(LIBRARY_TABLES.map((name) => db.table(name).orderBy(':id').toArray()));
  return canonical(rows);
}

const recipe = (id: string, extra: Partial<Recipe> = {}): Recipe => ({
  ...sampleRecipes[0], id, name: id, cookbook_id: 'book', notes: '', cook_history: [], ...extra,
});
const cook = (notes: string) => ({ date: new Date().toISOString(), completed: true, notes, adjustments: [], rating: 5 });
const item = (id: string): ShoppingListItem => ({
  id, item: id, amount: '1', unit: '', recipe_id: null, recipe_name: null, checked: false, custom: true, added_at: '2026-05-01',
});

beforeEach(async () => {
  store = new LibraryStore();
  online = true;
  requests = 0;
  meanwhile = null;
  devices.clear();
  current = 'pc';
  for (const table of db.tables) await table.clear();
  vi.stubGlobal('fetch', async (_url: string, { body }: { body: string }) => {
    requests++;
    if (!online) throw new TypeError('Failed to fetch');
    const answer = JSON.stringify(store.sync(JSON.parse(body)));
    await meanwhile?.();
    return new Response(answer);
  });
});
afterEach(() => vi.unstubAllGlobals());

describe('library sync', () => {
  it('fills a new device and passes on later changes both ways', async () => {
    await createRecipe(recipe('soup'));
    await addShoppingListItems([item('milk'), item('eggs')]);
    await sync();

    await sync('phone');
    expect((await getRecipe('soup'))?.name).toBe('soup');
    await updateShoppingListItem('milk', { checked: true });
    await deleteShoppingListItems(['eggs']);
    await addCookHistoryEntry('soup', cook('on the phone'));
    await sync();

    await sync('pc');
    expect(await db.shoppingList.toArray()).toEqual([{ ...item('milk'), checked: true }]);
    expect((await getRecipe('soup'))?.cook_history.map(({ notes }) => notes)).toEqual(['on the phone']);
  });

  it('asks nothing when nothing changed', async () => {
    await createRecipe(recipe('soup'));
    await sync();
    requests = 0;
    await sync();
    expect(requests).toBe(0);
  });

  it('merges what two devices did while apart', async () => {
    await createRecipe(recipe('soup'));
    await sync();
    await sync('phone');
    online = false;
    await updateRecipe('soup', { notes: 'More salt' });
    await addCookHistoryEntry('soup', cook('phone'));
    await sync();
    await on('pc');
    await toggleFavorite('soup');
    await addCookHistoryEntry('soup', cook('pc'));

    online = true;
    await sync('pc');
    await sync('phone');
    await sync('pc');
    const merged = await getRecipe('soup');
    expect(merged).toMatchObject({ notes: 'More salt', favorite: true });
    expect(merged?.cook_history.map(({ notes }) => notes).sort()).toEqual(['pc', 'phone']);
  });

  it('keeps an edit made while the answer was on its way', async () => {
    await createRecipe(recipe('soup'));
    meanwhile = async () => {
      meanwhile = null;
      await updateRecipe('soup', { notes: 'Typed meanwhile' });
    };
    await sync();
    expect((await getRecipe('soup'))?.notes).toBe('Typed meanwhile');
    expect(store.entries.get('recipes/soup')?.data).toMatchObject({ notes: 'Typed meanwhile' });
  });

  it('settles when another tab synced first', async () => {
    await createRecipe(recipe('soup'));
    meanwhile = async () => {
      meanwhile = null;
      await db.syncState.put({ key: 'library', epoch: store.epoch, rev: 0 });
    };
    await sync();
    expect(store.entries.size).toBe(1);
    expect(await db.syncState.get('library')).toMatchObject(store.version());
  });

  it('gives the library back to a computer that lost it, deleting nothing', async () => {
    await createRecipe(recipe('soup'));
    await sync();
    await sync('phone');
    store = new LibraryStore();
    await sync('phone');
    expect(await getRecipe('soup')).toBeDefined();
    expect(store.entries.get('recipes/soup')?.data).toMatchObject({ name: 'soup' });
    await sync('pc');
    expect(await db.recipes.count()).toBe(1);
  });

  it('does not go back in time with the server', async () => {
    await createRecipe(recipe('soup'));
    await sync();
    const backup = [...store.entries.values()];
    await updateRecipe('soup', { notes: 'Later' });
    await sync();
    store = new LibraryStore();
    for (const entry of backup) store.entries.set(entry.key, entry);
    store.rev = 1;
    await sync();
    expect((await getRecipe('soup'))?.notes).toBe('Later');
    expect(store.entries.get('recipes/soup')?.data).toMatchObject({ notes: 'Later' });
  });

  it('sends a large library in parts', async () => {
    const notes = 'x'.repeat(900_000);
    await db.recipes.bulkAdd(['a', 'b', 'c', 'd', 'e'].map((id) => recipe(id, { notes })));
    await sync();
    expect(requests).toBeGreaterThan(2);
    expect(store.entries.size).toBe(5);
  });

  it('fills a new phone before it would show the samples, but does not wait forever', async () => {
    await createCookbook({ id: 'book', title: 'Ours' } as Cookbook);
    await sync();
    await on('phone');
    serverHasVersion(store.version());
    await firstSync(1000);
    expect(await db.cookbooks.count()).toBe(1);

    await on('tablet');
    meanwhile = () => new Promise((resolve) => setTimeout(resolve, 300));
    await firstSync(20);
    expect(await db.cookbooks.count()).toBe(0);
    meanwhile = null;
    await syncLibrary();
  });

  it('syncs by itself after a change here or on the server', async () => {
    const stop = startLibrarySync();
    await createRecipe(recipe('soup'));
    await vi.waitFor(() => expect(store.entries.size).toBe(1), { timeout: 3000 });
    store.sync({ epoch: store.epoch, since: 1, changes: [{ key: 'shoppingList/milk', baseRev: 0, data: item('milk') }] });
    serverHasVersion(store.version());
    await vi.waitFor(async () => expect(await db.shoppingList.count()).toBe(1), { timeout: 3000 });
    stop();
  });

  // Thousands of ways for edits, deletions, outages and restarts to cross each other
  it.each((process.env.SEEDS ?? '1,2').split(',').map(Number))('always ends with the same library everywhere (%i)', async (seed) => {
    let state = seed * 7919;
    const random = (below: number) => {
      state = (state * 48271) % 2147483647;
      return state % below;
    };
    const cooks: string[] = [];
    await createCookbook({ id: 'book', title: 'Ours', modified_at: '' } as Cookbook);
    await db.recipes.bulkAdd(['a', 'b', 'c'].map((id) => recipe(id)));
    await sync();
    const names = ['pc', 'phone', 'tablet'];
    for (let step = 0; step < 120; step++) {
      await on(names[random(3)]);
      const id = 'abcdef'[random(6)];
      const act = random(12);
      if (act === 0 && id !== 'a') await db.recipes.put(recipe(id, { notes: `new ${step}`, modified_at: new Date().toISOString() }));
      else if (act === 1) await updateRecipe(id, { notes: `edit ${step}` });
      else if (act === 2 && (await getRecipe('a'))) {
        await addCookHistoryEntry('a', cook(`cook ${step}`));
        cooks.push(`cook ${step}`);
      } else if (act === 3 && id !== 'a') await deleteRecipe(id);
      else if (act === 4) await toggleFavorite(id);
      else if (act === 5) await addShoppingListItems([item(id)]);
      else if (act === 6) await deleteShoppingListItems([id]);
      else if (act === 10) await deleteCookbook('extra');
      else if (act === 11) {
        if (!(await db.cookbooks.get('extra'))) await createCookbook({ id: 'extra', title: 'Extra', modified_at: new Date().toISOString() } as Cookbook);
        await db.recipes.put(recipe(`extra ${id}`, { cookbook_id: 'extra', notes: `new ${step}`, modified_at: new Date().toISOString() }));
      } else if (act === 7 && random(12) === 0) {
        // The server restarts, sometimes without its last changes
        const entries = [...store.entries.values()].filter(() => random(8) > 0);
        store = new LibraryStore();
        for (const entry of entries) store.entries.set(entry.key, entry);
        store.rev = Math.max(0, ...entries.map(({ rev }) => rev));
      } else {
        online = random(4) > 0;
        await sync();
        online = true;
      }
    }
    for (const name of [...names, ...names]) await sync(name);
    const results = [];
    for (const name of names) {
      await on(name);
      results.push(await library());
    }
    expect(results[1]).toBe(results[0]);
    expect(results[2]).toBe(results[0]);
    const shared = [...store.entries.values()].filter(({ data }) => data !== null).length;
    expect(shared).toBe((await db.cookbooks.count()) + (await db.recipes.count()) + (await db.shoppingList.count()));
    expect((await getRecipe('a'))?.cook_history.map(({ notes }) => notes).sort()).toEqual(cooks.sort());
    // Every recipe can be found in a cookbook
    const books = (await db.cookbooks.toArray()).map(({ id }) => id);
    expect((await db.recipes.toArray()).filter(({ cookbook_id }) => !books.includes(cookbook_id))).toEqual([]);
  });

  it.each(['pc', 'phone'])('keeps a recipe added to a cookbook that was deleted elsewhere (%s syncs first)', async (first) => {
    await createCookbook({ id: 'book', title: 'Ours' } as Cookbook);
    await createRecipe(recipe('soup'));
    await sync();
    await sync('phone');
    await createRecipe(recipe('stew'));
    await on('pc');
    await deleteCookbook('book');

    for (const name of [first, 'phone', 'pc', 'phone']) await sync(name);
    for (const name of ['phone', 'pc']) {
      await sync(name);
      expect((await db.recipes.toArray()).map(({ id }) => id)).toEqual(['stew']);
      expect((await db.cookbooks.toArray()).map(({ title }) => title)).toEqual(['Ours']);
    }
  });

  it('does not bring back deleted samples', async () => {
    await seedSampleData();
    await sync();
    await deleteCookbook(sampleCookbook.id);
    await sync();
    // Everything was deleted: the next start doesn't fill the library again
    await seedSampleData();
    expect(await db.cookbooks.count()).toBe(0);

    // A new phone that couldn't reach the computer at first
    await on('phone');
    await seedSampleData();
    expect(await db.recipes.count()).toBe(sampleRecipes.length);
    await sync();
    expect([await db.cookbooks.count(), await db.recipes.count()]).toEqual([0, 0]);
    await sync('pc');
    expect([await db.cookbooks.count(), await db.recipes.count()]).toEqual([0, 0]);
  });

  describe('sample recipes that come with an update', () => {
    const ids = async () => (await db.recipes.toCollection().primaryKeys()).sort();
    const first = sampleRecipes.slice(0, 2);
    const added = sampleRecipes[2].id;
    const all = sampleRecipes.map(({ id }) => id).sort();
    /** What an app from before the update left behind */
    const oldRecord = () => writeStored('samples', { offered: true });
    const opensTheUpdate = async () => {
      serverHasVersion(store.version());
      if (await isUpToDate()) await addNewSamples();
      await sync();
    };

    beforeEach(async () => {
      const stored = new Map<string, string>();
      vi.mocked(localStorage.getItem).mockImplementation((key) => stored.get(key) ?? null);
      vi.mocked(localStorage.setItem).mockImplementation((key, value) => void stored.set(key, value));
      oldRecord();
      await db.cookbooks.put(sampleCookbook);
      await db.recipes.bulkPut(first);
      await sync();
      await sync('phone');
      await on('pc');
    });
    afterEach(() => {
      vi.mocked(localStorage.getItem).mockReset();
      vi.mocked(localStorage.setItem).mockReset();
    });

    it('are added once, on every device', async () => {
      await updateRecipe(first[0].id, { notes: 'Ours' });
      await opensTheUpdate();
      expect(await ids()).toEqual(all);
      expect((await getRecipe(first[0].id))?.notes).toBe('Ours');
      await toggleFavorite(added);
      await sync();

      oldRecord();
      await on('phone');
      await opensTheUpdate();
      expect(await ids()).toEqual(all);
      expect((await getRecipe(added))?.favorite).toBe(true);
    });

    it('stay deleted, also when another device gets the update later', async () => {
      await opensTheUpdate();
      await deleteRecipe(added);
      await sync();
      await addNewSamples();
      expect(await ids()).not.toContain(added);

      oldRecord();
      await on('phone');
      await opensTheUpdate();
      expect(await ids()).toEqual(all.filter((id) => id !== added));
      await sync('pc');
      expect(await ids()).toEqual(all.filter((id) => id !== added));
    });

    it('do not bring back a deleted cookbook', async () => {
      await deleteCookbook(sampleCookbook.id);
      await sync();
      await opensTheUpdate();
      expect(await ids()).toEqual([]);

      // The phone still has the cookbook, and finds out before it adds anything
      oldRecord();
      await on('phone');
      expect(await db.cookbooks.count()).toBe(1);
      await opensTheUpdate();
      await sync('pc');
      expect([await db.cookbooks.count(), await ids()]).toEqual([0, []]);
    });

    it('wait while the server cannot be reached', async () => {
      online = false;
      await updateRecipe(first[0].id, { notes: 'Edited offline' });
      expect(await isUpToDate()).toBe(false);
      online = true;
      expect(await isUpToDate()).toBe(true);
    });
  });

  it('leaves deleted cookbooks deleted', async () => {
    await createCookbook({ id: 'book', title: 'Ours' } as Cookbook);
    await createRecipe(recipe('soup'));
    await sync();
    await sync('phone');
    await deleteCookbook('book');
    await sync();
    await sync('pc');
    expect([await db.cookbooks.count(), await db.recipes.count()]).toEqual([0, 0]);
  });
});
