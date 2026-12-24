// @vitest-environment node
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LibraryStore } from './libraryStore.mjs';

let folder;
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'library-'));
});
afterEach(() => rmSync(folder, { recursive: true, force: true }));

const recipe = (id, name) => ({ key: `recipes/${id}`, baseRev: 0, data: { id, name } });
const send = (store, changes, since = store.rev) => store.sync({ epoch: store.epoch, since, changes });

describe('LibraryStore', () => {
  it('gives a new device everything and later only the news', () => {
    const store = new LibraryStore();
    send(store, [recipe('a', 'Soup'), recipe('b', 'Bread')]);
    const first = store.sync({ epoch: null, since: 0, changes: [] });
    expect(first).toMatchObject({ full: true, rev: 2, accepted: [] });
    expect(first.changes.map(({ data }) => data.name)).toEqual(['Soup', 'Bread']);

    send(store, [{ key: 'recipes/b', baseRev: 2, data: null }]);
    expect(send(store, [], 2)).toMatchObject({ full: false, rev: 3, changes: [{ key: 'recipes/b', rev: 3, data: null }] });
  });

  it("does not send a device's own changes back", () => {
    const store = new LibraryStore();
    const answer = send(store, [recipe('a', 'Soup')]);
    expect(answer).toMatchObject({ accepted: [{ key: 'recipes/a', rev: 1 }], changes: [] });
  });

  it('refuses a change based on an old version, and shows the current one', () => {
    const store = new LibraryStore();
    send(store, [recipe('a', 'Soup')]);
    const answer = send(store, [recipe('a', 'Stew'), recipe('b', 'Bread')]);
    expect(answer.accepted).toEqual([{ key: 'recipes/b', rev: 2 }]);
    expect(answer.changes).toEqual([{ key: 'recipes/a', rev: 1, data: { id: 'a', name: 'Soup' } }]);
  });

  it('takes nothing from a device that has not caught up since the last start', () => {
    const store = new LibraryStore();
    expect(store.sync({ epoch: 'before', since: 40, changes: [recipe('a', 'Soup')] })).toMatchObject({
      full: true, accepted: [], changes: [],
    });
    expect(store.rev).toBe(0);
  });

  it('survives a restart, deletions included', () => {
    const file = join(folder, 'data', 'library.json');
    const store = new LibraryStore({ file });
    send(store, [recipe('a', 'Soup'), recipe('b', 'Bread')]);
    send(store, [{ key: 'recipes/a', baseRev: 1, data: null }]);

    const again = new LibraryStore({ file });
    expect(again.epoch).not.toBe(store.epoch);
    expect(again.rev).toBe(3);
    expect(again.entries).toEqual(store.entries);
  });

  it('sets a damaged file aside instead of overwriting it', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const file = join(folder, 'library.json');
    writeFileSync(file, '{"rev": 3, "entr');
    const store = new LibraryStore({ file });
    send(store, [recipe('a', 'Soup')]);
    const aside = readdirSync(folder).find((name) => name.includes('damaged'));
    expect(readFileSync(join(folder, aside), 'utf8')).toBe('{"rev": 3, "entr');
    expect(new LibraryStore({ file }).entries.size).toBe(1);
    expect(warn).toHaveBeenCalledOnce();
  });

  it('keeps the old library when the new one cannot be saved', () => {
    const store = new LibraryStore({ file: join(folder, 'library.json') });
    send(store, [recipe('a', 'Soup')]);
    store.file = join(folder, 'library.json', 'not-a-folder.json');
    expect(() => send(store, [recipe('b', 'Bread')])).toThrow();
    expect([...store.entries.keys()]).toEqual(['recipes/a']);
    expect(store.rev).toBe(1);
  });

  it('refuses anything that is not a library record', () => {
    const store = new LibraryStore();
    const bad = [
      { key: 'cookingSessions/a', baseRev: 0, data: { id: 'a' } },
      { key: 'recipes/a', baseRev: 0, data: { id: 'b' } },
      { key: 'recipes/a', baseRev: 0, data: 'text' },
      { key: 'recipes/a', data: { id: 'a' } },
      { key: 'recipes/a', baseRev: 0 },
      null,
    ];
    for (const change of bad) expect(() => send(store, [change])).toThrow(expect.objectContaining({ status: 400 }));
    expect(() => store.sync({ changes: 'x' })).toThrow(expect.objectContaining({ status: 400 }));
    expect(store.entries.size).toBe(0);
  });
});
