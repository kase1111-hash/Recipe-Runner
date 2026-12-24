// The library shared by every device at home: cookbooks, recipes, bookshelves
// and the shopping list. Every device keeps its own full copy and sends what
// changed on it. The devices do the merging (src/services/librarySync.ts); this
// store only makes sure nobody overwrites a change they haven't seen yet.

import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

const KEY = /^(?:cookbooks|recipes|bookshelves|shoppingList)\/(.{1,200})$/s;

function badRequest(message) {
  return Object.assign(new Error(message), { status: 400 });
}

function checkChange(change) {
  const id = KEY.exec(change?.key ?? '')?.[1];
  if (!id) throw badRequest('Unknown kind of record');
  if (!Number.isSafeInteger(change.baseRev) || change.baseRev < 0) throw badRequest('Missing version');
  const { data } = change;
  if (data !== null && (typeof data !== 'object' || data.id !== id)) throw badRequest('Not a record');
}

export class LibraryStore {
  /** @param {{ file?: string|null }} [options] file: null keeps the library in memory */
  constructor({ file = null } = {}) {
    this.file = file;
    /** Counts every change ever made; each record remembers the count of its last one */
    this.rev = 0;
    /** @type {Map<string, { key: string, rev: number, data: object|null }>} data: null = deleted */
    this.entries = new Map();
    // New on every start. Devices then compare everything again, which repairs
    // whatever a crash, a restored backup or a new computer left behind.
    this.epoch = randomUUID();
    this.listeners = new Set();
    this.#load();
  }

  onChange(listener) {
    this.listeners.add(listener);
  }

  version() {
    return { epoch: this.epoch, rev: this.rev };
  }

  /**
   * Take a device's changes and answer with everyone else's.
   *
   * A change is refused when the record has moved on since `baseRev`, the
   * version the device last saw. The current record is then in the answer, so
   * the device can merge the two and try again.
   */
  sync({ epoch, since, changes }) {
    if (!Array.isArray(changes) || !Number.isSafeInteger(since)) throw badRequest('Not a sync request');
    changes.forEach(checkChange);

    const full = epoch !== this.epoch;
    const accepted = [];
    const refused = new Set();
    if (!full && changes.length > 0) {
      const next = new Map(this.entries);
      let { rev } = this;
      for (const { key, baseRev, data } of changes) {
        if ((next.get(key)?.rev ?? 0) !== baseRev) {
          refused.add(key);
          continue;
        }
        rev += 1;
        next.set(key, { key, rev, data });
        accepted.push({ key, rev });
      }
      if (accepted.length > 0) {
        this.#save(rev, next);
        this.rev = rev;
        this.entries = next;
      }
    }

    const own = new Set(accepted.map(({ key }) => key));
    const news = [...this.entries.values()].filter(
      ({ key, rev }) => !own.has(key) && (full || rev > since || refused.has(key))
    );
    if (accepted.length > 0) for (const listener of this.listeners) listener();
    return { ...this.version(), full, accepted, changes: news };
  }

  #load() {
    if (!this.file) return;
    let text;
    try {
      text = readFileSync(this.file, 'utf8');
    } catch (error) {
      if (error.code === 'ENOENT') return; // First run
      throw error;
    }
    try {
      const { rev, entries } = JSON.parse(text);
      for (const { key, rev: entryRev, data } of entries) {
        checkChange({ key, baseRev: entryRev, data });
        this.entries.set(key, { key, rev: entryRev, data });
      }
      this.rev = Math.max(rev, ...entries.map((entry) => entry.rev));
    } catch (error) {
      // Every device has a full copy and will fill a new library
      const aside = `${this.file}.damaged-${Date.now()}`;
      console.warn(`The shared library could not be read (${error.message}). It was moved to ${aside}.`);
      renameSync(this.file, aside);
      this.entries.clear();
      this.rev = 0;
    }
  }

  #save(rev, entries) {
    if (!this.file) return;
    const text = JSON.stringify({ rev, entries: [...entries.values()] });
    mkdirSync(dirname(this.file), { recursive: true });
    const temporary = `${this.file}.tmp`;
    writeFileSync(temporary, text, { flush: true });
    try {
      // Write then rename, so a crash can't leave a half-written file
      renameSync(temporary, this.file);
    } catch {
      // Windows refuses while a virus scanner or backup has the file open
      writeFileSync(this.file, text, { flush: true });
    }
  }
}
