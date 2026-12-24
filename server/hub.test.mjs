// @vitest-environment node
import { EventEmitter } from 'node:events';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateRawSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { findAppKeys } from './appKey.mjs';
import { loadAccount, saveAccount, startHub } from './hub.mjs';
import { openSession, readHubProbe, signedAddress, signIn, SignInError } from './hubCloud.mjs';
import { ProbeStore } from './probeStore.mjs';

const KEY = `AIza${'k'.repeat(35)}`;
const RAW = {
  address: 'c9:14:65:ca:07:9a', number: 2, name: 'Probe 2', battery_level: 88, dock_number: 1, registered: true,
  is_active: false, is_overheat: false, is_sensor_fail: false, rssi: 0, type: 0, color: 3, ic_temp: 78.8, ext1_temp: 76.8,
  internal_temp: 140, ambient_temp: 350.6, tip1_temp: 140, tip2_temp: 150, tip3_temp: 160, tip4_temp: 212,
};

let folder;
beforeEach(() => { folder = mkdtempSync(join(tmpdir(), 'hub-')); });
afterEach(() => {
  vi.useRealTimers();
  rmSync(folder, { recursive: true });
});

const answer = (status, body) => ({ ok: status < 400, status, json: async () => body });

/** ChefIQ, Google and Amazon in one. `changes` replaces answers by part of the address. */
function fakeCloud(changes = {}) {
  const answers = {
    signInWithPassword: answer(200, { refreshToken: 'first' }),
    securetoken: answer(200, { id_token: 'id', refresh_token: 'second' }),
    '/signin': answer(200, {}),
    '/v2/token': answer(200, { cognito_id: 'us-east-1:me', cognito_token: 'cognito' }),
    '/devices': answer(200, { success: true, data: [
      { device_id: 'cooker', model_number: 'RJ40-6', name: 'Cooker' },
      { device_id: 'hub', model_number: 'CQ60-2C-HUB', name: 'iQ Sense 686' },
    ] }),
    'cognito-identity': answer(200, { Credentials: { AccessKeyId: 'A', SecretKey: 'S', SessionToken: 'T' } }),
    ...changes,
  };
  return vi.fn(async (url) => {
    const result = Object.entries(answers).find(([part]) => url.includes(part))[1];
    if (result instanceof Error) throw result;
    return result;
  });
}

/** The hub at the other end of the MQTT connection */
function fakeHub(state) {
  const clients = [];
  const connect = vi.fn(async () => {
    const client = new EventEmitter();
    clients.push(client);
    client.subscribeAsync = vi.fn(async () => {});
    client.publishAsync = vi.fn(async (_topic, text) => {
      const data = state();
      if (data === null) return; // Switched off
      const { response_topic } = JSON.parse(text);
      queueMicrotask(() => client.emit('message', response_topic, Buffer.from(JSON.stringify(data))));
    });
    client.end = vi.fn(() => client.emit('close'));
    setTimeout(() => client.emit('connect'), 1);
    return client;
  });
  return { clients, connect };
}

const probes = (...list) => ({ status: { code: 0 }, data: { probes: list } });

describe('reading a probe', () => {
  it('turns the hub\'s °F into the °C used everywhere here', () => {
    expect(readHubProbe(RAW)).toEqual({
      id: 'c9:14:65:ca:07:9a', name: 'Probe 2', docked: false, battery: 88,
      foodC: 60, ambientC: 177, tipsC: [60, 65.6, 71.1, 100],
    });
  });

  it('leaves out what is missing or impossible', () => {
    expect(readHubProbe({ ...RAW, internal_temp: undefined, tip1_temp: 9999, ambient_temp: null, address: 'c91465ca079a' }))
      .toMatchObject({ id: 'c9:14:65:ca:07:9a', foodC: null, ambientC: null, tipsC: [null, 65.6, 71.1, 100] });
    expect(readHubProbe({ address: 'a', something: 'else' })).toBeNull();
    expect(readHubProbe({ ...RAW, time_stamp: 1798143545 }).takenAt).toBe(1798143545_000);
    expect(readHubProbe(null)).toBeNull();
  });
});

describe('signing in', () => {
  it('opens a session and finds the probe hub among the devices', async () => {
    const fetch = fakeCloud();
    expect(await signIn({ apiKey: KEY, email: 'cook@example.com', password: 'secret' }, fetch)).toBe('first');
    const session = await openSession({ apiKey: KEY, refreshToken: 'first' }, { fetch });
    expect(session).toMatchObject({
      refreshToken: 'second', identity: 'us-east-1:me', hubs: [{ id: 'hub', model: 'CQ60-2C-HUB', name: 'iQ Sense 686' }],
    });
    // The password goes to Google's sign-in and nowhere else
    const calls = fetch.mock.calls.filter(([url, options]) => `${url}${options.body}`.includes('secret'));
    expect(calls.map(([url]) => new URL(url).hostname)).toEqual(['identitytoolkit.googleapis.com']);
  });

  it('tells a refused sign-in from a network problem', async () => {
    const account = { apiKey: KEY, refreshToken: 'first' };
    const refused = fakeCloud({ securetoken: answer(400, { error: { message: 'TOKEN_EXPIRED' } }) });
    await expect(openSession(account, { fetch: refused })).rejects.toThrow(SignInError);
    const offline = fakeCloud({ securetoken: new TypeError('fetch failed') });
    await expect(openSession(account, { fetch: offline })).rejects.not.toThrow(SignInError);
    await expect(openSession(account, { fetch: offline })).rejects.toThrow(/Could not reach securetoken/);
  });

  it('signs the address the way Amazon does', () => {
    // From botocore's SigV4QueryAuth, with the session token added after signing
    expect(signedAddress({ AccessKeyId: 'ASIA1234567890', SecretKey: 'short', SessionToken: 'abc' }, new Date('2026-12-24T16:05:09.123Z'))).toBe(
      'wss://iot.chefiq.com/mqtt?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Credential=ASIA1234567890%2F20261224%2Fus-east-1%2Fiotdevicegateway%2Faws4_request' +
      '&X-Amz-Date=20261224T160509Z&X-Amz-Expires=900&X-Amz-SignedHeaders=host&X-Amz-Signature=09135e54b7181983aef74e1a6ffd502a3f11b7b7284a2fdc53fb5ccdcd462f16&X-Amz-Security-Token=abc'
    );
  });
});

describe('startHub', () => {
  async function start({ state = () => probes(RAW), cloud = fakeCloud(), isWatched = () => true, account = { apiKey: KEY, refreshToken: 'first', hubId: 'hub' } } = {}) {
    vi.useFakeTimers();
    const file = join(folder, 'hub.json');
    if (account) saveAccount(file, account);
    const store = new ProbeStore();
    const onStatus = vi.fn();
    const link = fakeHub(state);
    const hub = startHub(store, { file, onStatus, isWatched, fetch: cloud, connect: link.connect });
    await vi.advanceTimersByTimeAsync(50);
    return { file, store, onStatus, hub, ...link, reading: () => store.snapshot().probes[0]?.reading };
  }

  it('feeds the probes to the app and stays signed in', async () => {
    const { store, onStatus, clients, file, hub } = await start();
    expect(store.snapshot().probes).toMatchObject([{ id: 'c9:14:65:ca:07:9a', name: 'Probe 2', slot: 2, battery: 88, reading: { foodC: 60, ambientC: 177 } }]);
    expect(onStatus.mock.calls.map(([status]) => status)).toEqual(['connecting', 'connected']);
    expect(loadAccount(file)).toEqual({ apiKey: KEY, refreshToken: 'second', hubId: 'hub' });
    if (process.platform !== 'win32') expect(statSync(file).mode & 0o777).toBe(0o600);
    const [topic, text] = clients[0].publishAsync.mock.calls[0];
    expect(topic).toBe('ciq-v2/cmd/thermometer/us-east-1:me~hub/req/get-state');
    expect(JSON.parse(text)).toMatchObject({ env: 'prod', data: {} });
    await vi.advanceTimersByTimeAsync(5_000);
    expect(clients[0].publishAsync).toHaveBeenCalledTimes(2);
    hub.stop();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(clients[0].publishAsync).toHaveBeenCalledTimes(2);
  });

  it('asks less often when nobody is looking, and right away when someone does', async () => {
    let docked = false;
    const { clients, hub } = await start({ isWatched: () => false, state: () => probes({ ...RAW, is_docked: docked }) });
    const asked = () => clients[0].publishAsync.mock.calls.length;
    await vi.advanceTimersByTimeAsync(19_000);
    expect(asked()).toBe(1);
    docked = true;
    await vi.advanceTimersByTimeAsync(2_000);
    expect(asked()).toBe(2);
    await vi.advanceTimersByTimeAsync(110_000);
    expect(asked()).toBe(2);
    hub.hurry();
    await vi.advanceTimersByTimeAsync(1);
    expect(asked()).toBe(3);
    hub.stop();
  });

  it('ignores probes in the hub, and readings the hub only repeats', async () => {
    let probe = { ...RAW, is_docked: true };
    const { reading, hub, store } = await start({ state: () => probes(probe) });
    expect(reading()).toBeUndefined();
    probe = RAW;
    await vi.advanceTimersByTimeAsync(5_000);
    expect(reading()).toBeDefined();
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    // More than a minute old: the app says the probe is lost and warns the cook
    expect(store.now() - reading().t).toBeGreaterThan(7 * 60_000);
    probe = { ...RAW, tip4_temp: 212.5 };
    await vi.advanceTimersByTimeAsync(5_000);
    expect(store.now() - reading().t).toBeLessThan(6_000);
    hub.stop();
  });

  it('only counts readings with a new time', async () => {
    const seconds = () => Math.floor(Date.now() / 1000);
    let takenAt = null;
    const { reading, hub, store } = await start({
      // Different values every time: the time alone gives an old reading away
      state: () => probes({ ...RAW, tip4_temp: 200 + Math.random(), time_stamp: takenAt ?? seconds() }),
    });
    const age = () => store.now() - reading().t;
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(age()).toBeLessThan(6_000);
    takenAt = seconds();
    await vi.advanceTimersByTimeAsync(70_000);
    expect(age()).toBeGreaterThan(60_000);
    takenAt = null;
    await vi.advanceTimersByTimeAsync(6_000);
    expect(age()).toBeLessThan(6_000);
    hub.stop();
  });

  it('does not take an old reading for a live one when it starts', async () => {
    let takenAt = Math.floor(Date.now() / 1000) - 600;
    const { reading, hub } = await start({ state: () => probes({ ...RAW, time_stamp: takenAt }) });
    await vi.advanceTimersByTimeAsync(30_000);
    expect(reading()).toBeUndefined();
    takenAt += 5; // A computer whose clock is off still gets live readings
    await vi.advanceTimersByTimeAsync(6_000);
    expect(reading()).toBeDefined();
    hub.stop();
  });

  it('prefers what it hears from a probe directly', async () => {
    const { store, reading, hub } = await start();
    store.update('c9:14:65:ca:07:9a', { type: 'temperature', foodC: 20, ambientC: 20, tipsC: [20, 20, 20, 20] }, { rssi: -60 });
    await vi.advanceTimersByTimeAsync(20_000);
    expect(reading().foodC).toBe(20);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(reading().foodC).toBe(60);
    hub.stop();
  });

  it('survives lost answers, and connects again when the hub was off', async () => {
    let on = true;
    const { onStatus, connect, reading, store, hub } = await start({ state: () => (on ? probes({ ...RAW, tip4_temp: 200 + Math.random() }) : null) });
    on = false;
    await vi.advanceTimersByTimeAsync(20_000);
    expect(onStatus.mock.lastCall[0]).toBe('connected');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(onStatus.mock.lastCall).toEqual(['offline', expect.stringMatching(/The hub did not answer\. Check that the hub is on/)]);
    on = true;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(onStatus.mock.lastCall[0]).toBe('connected');
    expect(connect.mock.calls.length).toBeGreaterThan(1);
    expect(store.now() - reading().t).toBeLessThan(10_000);
    hub.stop();
  });

  it('connects again when ChefIQ hangs up, and before the hour is over', async () => {
    const { clients, connect, onStatus, hub } = await start();
    clients[0].emit('close');
    await vi.advanceTimersByTimeAsync(30_000);
    expect(connect).toHaveBeenCalledTimes(2);
    expect(onStatus.mock.lastCall[0]).toBe('connected');
    await vi.advanceTimersByTimeAsync(46 * 60_000);
    expect(connect).toHaveBeenCalledTimes(3);
    expect(clients[1].end).toHaveBeenCalled();
    expect(onStatus.mock.lastCall[0]).toBe('connected');
    hub.stop();
  });

  it('keeps trying without internet, but stops when ChefIQ refuses the sign-in', async () => {
    const offline = fakeCloud({ securetoken: new TypeError('fetch failed') });
    const { onStatus, hub } = await start({ cloud: offline });
    expect(onStatus.mock.lastCall[0]).toBe('offline');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(offline.mock.calls.length).toBeGreaterThan(2);
    hub.stop();

    const refused = fakeCloud({ securetoken: answer(400, { error: { message: 'INVALID_REFRESH_TOKEN' } }) });
    const second = await start({ cloud: refused });
    expect(second.onStatus.mock.lastCall).toEqual(['signed-out', expect.stringContaining('npm run hub')]);
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(refused).toHaveBeenCalledTimes(1);
  });

  it('says so when it does not understand the hub', async () => {
    const { onStatus, hub } = await start({ state: () => probes({ address: 'a', temperature: { food: 1 } }) });
    await vi.advanceTimersByTimeAsync(20_000);
    expect(onStatus.mock.lastCall).toEqual(['offline', expect.stringContaining('does not understand')]);
    hub.stop();
  });
});

describe('finding the key in the app', () => {
  function zip(files) {
    const parts = [];
    const directory = [];
    let offset = 0;
    for (const [name, content, packed = true] of files) {
      const data = packed ? deflateRawSync(content) : Buffer.from(content);
      const local = Buffer.alloc(30);
      local.write('PK\x03\x04', 'latin1');
      local.writeUInt16LE(name.length, 26);
      const entry = Buffer.alloc(46);
      entry.write('PK\x01\x02', 'latin1');
      entry.writeUInt16LE(packed ? 8 : 0, 10);
      entry.writeUInt32LE(data.length, 20);
      entry.writeUInt16LE(name.length, 28);
      entry.writeUInt32LE(offset, 42);
      parts.push(local, Buffer.from(name), data);
      directory.push(entry, Buffer.from(name));
      offset += 30 + name.length + data.length;
    }
    const end = Buffer.alloc(22);
    end.write('PK\x05\x06', 'latin1');
    end.writeUInt16LE(files.length, 10);
    end.writeUInt32LE(offset, 16);
    return Buffer.concat([...parts, ...directory, end]);
  }

  const other = `AIza${'x'.repeat(35)}`;
  const save = (name, data) => {
    const path = join(folder, name);
    writeFileSync(path, data);
    return path;
  };

  it('reads .apk and .xapk files, dragged into any terminal', () => {
    const app = zip([['classes.dex', `..${other}..`], ['resources.arsc', `..${KEY}..`, false]]);
    expect(findAppKeys(`& '${save('ChefIQ app.apk', app)}' `)).toEqual([KEY]);
    expect(findAppKeys(`"${save('app.xapk', zip([['icon.png', other], ['base.apk', app, false]]))}"`)).toEqual([KEY]);
    // Resources can hold text in UTF-16, and some apps keep the key in their code
    expect(findAppKeys(save('b.apk', zip([['resources.arsc', Buffer.from(`..${KEY}`, 'utf16le')]])))).toEqual([KEY]);
    expect(findAppKeys(save('c.apk', zip([['resources.arsc', 'none'], ['classes.dex', KEY]])))).toEqual([KEY]);
  });

  it('takes the key itself, and explains other files', () => {
    expect(findAppKeys(` ${KEY} `)).toEqual([KEY]);
    expect(findAppKeys(save('photos.apk', zip([['a.txt', 'nothing']])))).toEqual([]);
    expect(() => findAppKeys(save('photo.jpg', 'not a zip'))).toThrow('not an Android app file');
    expect(() => findAppKeys('/no/such/file.apk')).toThrow(/ENOENT/);
  });
});

it('never puts the key in the repository', () => {
  for (const file of ['appKey', 'hub', 'hubCloud', 'hubSetup']) {
    expect(readFileSync(new URL(`./${file}.mjs`, import.meta.url), 'utf8')).not.toMatch(/AIza[\w-]{35}/);
  }
});
