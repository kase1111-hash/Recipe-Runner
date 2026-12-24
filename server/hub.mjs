// Reads the probes through the ChefIQ Smart Hub: for kitchens too far from this
// computer for Bluetooth. The hub's readings travel through ChefIQ's cloud, so
// this needs the internet and a ChefIQ account (`npm run hub` signs in).

import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { openSession, readHubProbe, SignInError } from './hubCloud.mjs';

const RETRY_DELAYS_MS = [5_000, 15_000, 30_000, 60_000];
// The AWS keys last an hour
const RENEW_MS = 45 * 60_000;
const CONNECT_TIMEOUT_MS = 15_000;
const ANSWER_TIMEOUT_MS = 8_000;
// How often to ask the hub: often while someone is looking, and at least twice
// within the minute after which a probe counts as lost while one is in use
const WATCHED_MS = 5_000;
const IN_USE_MS = 20_000;
const IDLE_MS = 120_000;
// The hub goes on repeating the last reading of a probe it can't hear, so only
// one with a new time counts, and the first one only if it isn't older than this
const FRESH_MS = 60_000;
// In case the time does move on: six sensors that all stay exactly the same for
// this long are not measuring food
const FROZEN_MS = 2 * 60_000;

// ============================================
// The saved sign-in: { apiKey, refreshToken, hubId }
// ============================================

export function loadAccount(file) {
  try {
    const account = JSON.parse(readFileSync(file, 'utf8'));
    return account?.apiKey && account.refreshToken ? account : null;
  } catch {
    return null;
  }
}

export function saveAccount(file, account) {
  mkdirSync(dirname(file), { recursive: true });
  const temporary = `${file}.tmp`;
  writeFileSync(temporary, JSON.stringify(account, null, 2), { mode: 0o600 });
  renameSync(temporary, file);
}

export function forgetAccount(file) {
  rmSync(file, { force: true });
}

// ============================================
// One connection
// ============================================

async function connectMqtt(url, clientId) {
  const { default: mqtt } = await import('mqtt').catch(() => {
    throw new Error('A part of Recipe Runner is missing. Run "npm install" in its folder');
  });
  // The signature covers the address as it is, so mqtt must not rebuild it
  return mqtt.connect('wss://iot.chefiq.com', {
    clientId, transformWsUrl: () => url, reconnectPeriod: 0, connectTimeout: CONNECT_TIMEOUT_MS, keepalive: 60,
  });
}

/**
 * @returns {Promise<{ readProbes: () => Promise<object[]>, close: () => void, closed: Promise<void>, isOpen: () => boolean }>}
 */
export async function connectHub({ identity, url }, hubId, { connect = connectMqtt } = {}) {
  const base = `${identity}~${hubId}`;
  const clientId = `${identity}~${randomUUID()}`;
  const answers = new Map();
  const client = await connect(url, clientId);
  let open = true;
  const closed = new Promise((resolve) => client.once('close', () => {
    open = false;
    resolve();
  }));
  let problem = null;
  client.on('error', (error) => {
    problem = error;
  });
  client.on('message', (topic, payload) => {
    const waiting = answers.get(topic.split('/').at(-1));
    if (!waiting) return;
    try {
      waiting(JSON.parse(payload.toString('utf8')));
    } catch {
      // Not an answer after all
    }
  });

  async function within(promise, ms, what) {
    let timer;
    try {
      return await Promise.race([
        promise,
        closed.then(() => { throw new Error(problem?.message ?? 'ChefIQ closed the connection'); }),
        new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(what)), ms); }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  }

  try {
    await within(new Promise((resolve) => client.once('connect', resolve)), CONNECT_TIMEOUT_MS, 'ChefIQ did not answer');
    await within(client.subscribeAsync(`ciq-v2/cmd/app/${base}/res/+`, { qos: 1 }), CONNECT_TIMEOUT_MS, 'ChefIQ did not answer');
  } catch (error) {
    client.end(true);
    throw error;
  }

  return {
    closed,
    isOpen: () => open,
    close: () => client.end(true),
    async readProbes() {
      const id = randomUUID();
      const request = {
        version: '1.0.0', env: 'prod', time_stamp: Date.now(), request_id: id, client_id: clientId,
        response_topic: `ciq-v2/cmd/app/${base}/res/${id}`, data: {},
      };
      const answer = new Promise((resolve) => answers.set(id, resolve));
      try {
        await within(client.publishAsync(`ciq-v2/cmd/thermometer/${base}/req/get-state`, JSON.stringify(request), { qos: 1 }), ANSWER_TIMEOUT_MS, 'ChefIQ did not answer');
        const { status, data } = await within(answer, ANSWER_TIMEOUT_MS, 'The hub did not answer');
        if (status?.code !== 0) throw new Error(`The hub refused to answer (code ${status?.code})`);
        return Array.isArray(data?.probes) ? data.probes : [];
      } finally {
        answers.delete(id);
      }
    },
  };
}

// ============================================
// Keeping it going
// ============================================

/**
 * @param {import('./probeStore.mjs').ProbeStore} store
 * @param {{ file: string, onStatus: (status: 'connecting'|'connected'|'offline'|'signed-out', message: string|null) => void,
 *           isWatched?: () => boolean, fetch?: typeof fetch, connect?: typeof connectMqtt }} options
 */
export function startHub(store, { file, onStatus, isWatched = () => false, fetch, connect }) {
  let stopped = false;
  let link = null;
  let wake = () => {};
  /** @type {Map<string, { values: string, since: number, takenAt?: number }>} */
  const previous = new Map();

  const pause = (ms) =>
    new Promise((resolve) => {
      const timer = setTimeout(resolve, ms);
      timer.unref?.();
      wake = () => {
        clearTimeout(timer);
        resolve();
      };
    });

  function isOld({ id, foodC, ambientC, tipsC, takenAt }) {
    const now = store.now();
    const values = JSON.stringify([foodC, ambientC, tipsC]);
    const last = previous.get(id);
    const since = last?.values === values ? last.since : now;
    previous.set(id, { values, since, takenAt });
    if (takenAt !== undefined && (last ? takenAt === last.takenAt : Math.abs(now - takenAt) > FRESH_MS)) return true;
    return now - since >= FROZEN_MS;
  }

  /** @returns {boolean} whether a probe is out of the hub */
  function take(raw) {
    const probes = raw.map(readHubProbe);
    if (raw.length > 0 && probes.every((probe) => probe === null)) {
      throw new Error('The hub answered in a way Recipe Runner does not understand. ChefIQ may have changed something');
    }
    let inUse = false;
    for (const probe of probes) {
      if (!probe || probe.docked) continue;
      inUse = true;
      if (isOld(probe)) continue;
      if (probe.name) store.update(probe.id, { type: 'name', name: probe.name }, { viaHub: true });
      store.update(probe.id, { ...probe, type: 'temperature' }, { viaHub: true });
    }
    return inUse;
  }

  async function readUntilRenewal() {
    const renewAt = Date.now() + RENEW_MS;
    let missed = 0;
    void link.closed.then(() => wake());
    while (!stopped && Date.now() < renewAt) {
      let inUse = true;
      try {
        const probes = await link.readProbes();
        if (stopped) return;
        inUse = take(probes);
        missed = 0;
        onStatus('connected', null);
      } catch (error) {
        // One lost answer is nothing special
        if (stopped || !link.isOpen() || ++missed >= 3) throw error;
      }
      if (stopped) return;
      await pause(missed > 0 || isWatched() ? WATCHED_MS : inUse ? IN_USE_MS : IDLE_MS);
      if (!stopped && !link.isOpen()) throw new Error('ChefIQ closed the connection');
    }
  }

  async function run() {
    let failures = 0;
    onStatus('connecting', null);
    while (!stopped) {
      const account = loadAccount(file);
      if (!account) return onStatus('signed-out', 'Recipe Runner is not signed in to ChefIQ. Run "npm run hub" on the computer running it.');
      try {
        const session = await openSession(account, { fetch });
        if (stopped) return;
        if (session.refreshToken !== account.refreshToken) saveAccount(file, { ...account, refreshToken: session.refreshToken });
        link = await connectHub(session, account.hubId, { connect });
        const startedAt = Date.now();
        try {
          await readUntilRenewal();
        } finally {
          link.close();
          link = null;
          if (Date.now() - startedAt > RETRY_DELAYS_MS.at(-1)) failures = 0;
        }
      } catch (error) {
        if (stopped) return;
        if (error instanceof SignInError) {
          return onStatus('signed-out', 'ChefIQ no longer accepts the saved sign-in. Run "npm run hub" on the computer running Recipe Runner to sign in again.');
        }
        onStatus('offline', `No readings from the ChefIQ hub: ${error.message}. Check that the hub is on and online. Trying again.`);
        await pause(RETRY_DELAYS_MS[Math.min(failures++, RETRY_DELAYS_MS.length - 1)]);
      }
    }
  }

  const done = run();
  return {
    done,
    stop() {
      stopped = true;
      link?.close();
      wake();
    },
    /** Someone opened the app: don't make them wait for the next reading */
    hurry: () => wake(),
  };
}
