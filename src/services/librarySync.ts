// Keeps the library the same on every device at home. The kitchen server has
// the shared copy (server/libraryStore.mjs) and this device has its own, so
// everything works without the server and catches up once it is back.
//
// `syncBase` remembers each record as last exchanged with the server. Whatever
// differs from it was changed here since, whichever way it was written.

import { useSyncExternalStore } from 'react';
import { db, LIBRARY_TABLES, onLibraryChange, type LibraryTable, type SyncBase } from '../db';
import { canonical, mergeRows, type LibraryRow } from './libraryMerge';

interface Change {
  key: string;
  baseRev: number;
  data: LibraryRow | null;
}

interface Version {
  epoch: string;
  rev: number;
}

interface Request {
  epoch: string | null;
  since: number;
  changes: Change[];
}

interface Answer extends Version {
  full: boolean;  // `changes` is the whole library, not just the news
  accepted: { key: string; rev: number }[];
  changes: { key: string; rev: number; data: LibraryRow | null }[];
}

const SETTLE_MS = 400;
const RETRY_MS = 30_000;
const TIMEOUT_MS = 30_000;
const BATCH_CHARACTERS = 2_000_000;
const MAX_ROUNDS = 500;  // Far more than any library needs; stops a misunderstanding from looping forever

// ============================================
// Status
// ============================================

export interface LibrarySyncStatus {
  state: 'waiting' | 'synced' | 'unreachable';
  /** When this device last matched the server */
  at: number | null;
}

let status: LibrarySyncStatus = { state: 'waiting', at: null };
const statusListeners = new Set<() => void>();

function setStatus(state: LibrarySyncStatus['state']) {
  status = { state, at: state === 'synced' ? Date.now() : status.at };
  for (const listener of statusListeners) listener();
}

export function useLibrarySyncStatus(): LibrarySyncStatus {
  return useSyncExternalStore(
    (listener) => {
      statusListeners.add(listener);
      return () => statusListeners.delete(listener);
    },
    () => status
  );
}

// ============================================
// One exchange with the server
// ============================================

const libraryTables = () => LIBRARY_TABLES.map((name) => db.table<LibraryRow, string>(name));
const syncTables = () => [...libraryTables(), db.syncBase, db.syncState];

function parseKey(key: string): { table: LibraryTable; id: string } | null {
  const slash = key.indexOf('/');
  const table = LIBRARY_TABLES.find((name) => name === key.slice(0, slash));
  return table ? { table, id: key.slice(slash + 1) } : null;
}

/** What to send: this device's changes since the last exchange */
function collectChanges(): Promise<Request> {
  return db.transaction('r', syncTables(), async () => {
    const state = await db.syncState.get('library');
    const bases = new Map((await db.syncBase.toArray()).map((base) => [base.key, base]));
    const changes: Change[] = [];
    let size = 0;
    const add = (key: string, data: LibraryRow | null, json: string) => {
      // A large library goes in several requests, but always at least one record
      if (size > 0 && size + json.length > BATCH_CHARACTERS) return;
      size += json.length;
      changes.push({ key, baseRev: bases.get(key)?.rev ?? 0, data });
    };
    const here = new Set<string>();
    for (const table of libraryTables()) {
      for (const row of await table.toArray()) {
        const key = `${table.name}/${row.id}`;
        const json = canonical(row);
        here.add(key);
        if (bases.get(key)?.json !== json) add(key, row, json);
      }
    }
    // Backwards, so recipes go before the cookbook they were in
    for (const { key, json } of [...bases.values()].reverse()) {
      if (json !== 'null' && !here.has(key)) add(key, null, 'null');
    }
    return { epoch: state?.epoch ?? null, since: state?.rev ?? 0, changes };
  });
}

async function send(request: Request): Promise<Answer> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetch('/api/library', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(request),
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`The kitchen server answered ${response.status}`);
    return await response.json();
  } finally {
    clearTimeout(timeout);
  }
}

/** The cookbooks this device deleted, as they were. Now the server knows too. */
async function acceptedDeletions(accepted: Answer['accepted'], sent: Map<string, LibraryRow | null>): Promise<LibraryRow[]> {
  const keys = accepted.map(({ key }) => key).filter((key) => key.startsWith('cookbooks/') && sent.get(key) === null);
  const bases = await db.syncBase.bulkGet(keys);
  return bases.flatMap((base) => (base && base.json !== 'null' ? [JSON.parse(base.json)] : []));
}

function applyAnswer(request: Request, answer: Answer): Promise<void> {
  return db.transaction('rw', syncTables(), async () => {
    const state = await db.syncState.get('library');
    // Another tab was faster. The next round starts from where that one left off.
    if ((state?.epoch ?? null) !== request.epoch || (state?.rev ?? 0) !== request.since) return;

    const sent = new Map(request.changes.map(({ key, data }) => [key, data]));
    const newBases: SyncBase[] = answer.accepted.map(({ key, rev }) => ({ key, rev, json: canonical(sent.get(key) ?? null) }));
    const deletedCookbooks = await acceptedDeletions(answer.accepted, sent);

    for (const table of libraryTables()) {
      const news = answer.changes.filter(({ key }) => parseKey(key)?.table === table.name);
      const ids = news.map(({ key }) => parseKey(key)!.id);
      const bases = await db.syncBase.bulkGet(news.map(({ key }) => key));
      const rows = await table.bulkGet(ids);
      const put: LibraryRow[] = [];
      const remove: string[] = [];
      news.forEach(({ key, rev, data }, i) => {
        const json = canonical(data);
        let base = bases[i];
        if (base?.rev === rev && base.json === json) return;
        newBases.push({ key, rev, json });
        // The server went back in time (a restored backup, a new computer), so
        // its record may be older than ours: compare their dates instead
        if (base && base.rev > rev) base = undefined;
        const mine = rows[i] ?? null;
        const merged = mergeRows(table.name as LibraryTable, base ? JSON.parse(base.json) : null, mine, data);
        if (canonical(merged) === canonical(mine)) return;
        if (merged) put.push(merged);
        else {
          remove.push(ids[i]);
          if (mine && table.name === 'cookbooks') deletedCookbooks.push(mine);
        }
      });
      if (put.length > 0) await table.bulkPut(put);
      if (remove.length > 0) await table.bulkDelete(remove);
    }

    // A recipe that was added or edited while its cookbook was deleted elsewhere
    // has survived. Without a cookbook nobody would ever find it.
    for (const cookbook of deletedCookbooks) {
      if ((await db.recipes.where('cookbook_id').equals(cookbook.id).count()) > 0) {
        await db.table('cookbooks').put(cookbook);
      }
    }

    if (answer.full) {
      // Records the server doesn't know (any more) get sent again as new ones
      const known = new Set(answer.changes.map(({ key }) => key));
      const keys = await db.syncBase.toCollection().primaryKeys();
      await db.syncBase.bulkDelete(keys.filter((key) => !known.has(key)));
    }
    await db.syncBase.bulkPut(newBases);
    await db.syncState.put({ key: 'library', epoch: answer.epoch, rev: answer.rev });
  });
}

// ============================================
// When to sync
// ============================================

let latest: Version | null = null;  // The server's version, as far as we've heard
let running: Promise<void> | null = null;
let again = false;
let started = false;
let timer: ReturnType<typeof setTimeout> | undefined;

async function catchUp() {
  let rounds = 0;
  do {
    again = false;
    for (;;) {
      if (++rounds > MAX_ROUNDS) throw new Error('Syncing does not settle');
      const request = await collectChanges();
      const upToDate = latest !== null && latest.epoch === request.epoch && latest.rev <= request.since;
      if (upToDate && request.changes.length === 0) break;
      const answer = await send(request);
      latest = { epoch: answer.epoch, rev: answer.rev };
      await applyAnswer(request, answer);
    }
  } while (again);
}

/** Exchange changes until this device and the server match. Never throws. */
export function syncLibrary(): Promise<void> {
  if (running) {
    again = true;
    return running;
  }
  clearTimeout(timer);
  running = catchUp()
    .then(
      () => setStatus('synced'),
      () => {
        setStatus('unreachable');
        // Usually word from the server restarts this, unless only the sync failed
        if (started && latest) schedule(RETRY_MS);
      }
    )
    .finally(() => {
      running = null;
    });
  return running;
}

/** Sync, and tell whether this device now knows what happened on the others (or has no others) */
export async function isUpToDate(): Promise<boolean> {
  await syncLibrary();
  return status.state === 'synced' || (await db.syncState.count()) === 0;
}

/** Fill a new device from the server, if it answers in time */
export async function firstSync(withinMs: number): Promise<void> {
  if ((await db.cookbooks.count()) > 0) return;
  await Promise.race([syncLibrary(), new Promise((resolve) => setTimeout(resolve, withinMs))]);
}

function schedule(delay: number) {
  clearTimeout(timer);
  timer = setTimeout(() => void syncLibrary(), delay);
}

/** The live connection says which version the server has (contexts/ProbeContext.tsx) */
export function serverHasVersion(version: Version) {
  latest = version;
  if (started) schedule(0);
}

export function serverLost() {
  if (status.state === 'synced') setStatus('unreachable');
}

/** Sync now, and from now on whenever something changes here or on the server */
export function startLibrarySync(): () => void {
  started = true;
  const stopListening = onLibraryChange(() => schedule(SETTLE_MS));
  // Also when leaving: phones freeze a page soon after
  const onVisibility = () => schedule(0);
  document.addEventListener('visibilitychange', onVisibility);
  window.addEventListener('online', onVisibility);
  schedule(0);
  return () => {
    started = false;
    clearTimeout(timer);
    stopListening();
    document.removeEventListener('visibilitychange', onVisibility);
    window.removeEventListener('online', onVisibility);
  };
}
