// @vitest-environment node
import { EventEmitter } from 'node:events';
import http from 'node:http';
import { gzipSync } from 'node:zlib';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { startBluetooth } from './bluetooth.mjs';
import { encodeTemperature } from './chefiq.mjs';
import { createKitchen, kitchenOptions } from './kitchen.mjs';
import { homeUrls, isHomeHost } from './network.mjs';
import { ProbeStore } from './probeStore.mjs';
import { fetchRecipePage, isPublicAddress } from './recipePage.mjs';

const cleanups = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()();
});

function listen(handler) {
  return new Promise((resolve) => {
    const server = http.createServer(handler);
    server.listen(0, '127.0.0.1', () => {
      cleanups.push(() => new Promise((done) => {
        server.closeAllConnections();
        server.close(done);
      }));
      resolve(`http://127.0.0.1:${server.address().port}`);
    });
  });
}

async function openKitchen(options) {
  const kitchen = createKitchen({ mode: 'off', ...options });
  cleanups.push(() => kitchen.close());
  const base = await listen(async (req, res) => {
    if (!(await kitchen.handle(req, res))) res.writeHead(418).end();
  });
  return { kitchen, base };
}

/** Read server-sent events until `count` of these types have arrived */
async function readEvents(url, count, types = ['snapshot', 'update']) {
  const controller = new AbortController();
  const response = await fetch(url, { signal: controller.signal });
  const events = [];
  let text = '';
  for await (const chunk of response.body) {
    text += Buffer.from(chunk).toString('utf8');
    const parts = text.split('\n\n');
    text = parts.pop();
    for (const part of parts) {
      const type = /^event: (.*)$/m.exec(part)?.[1];
      if (types.includes(type)) events.push({ type, data: JSON.parse(/^data: (.*)$/m.exec(part)[1]) });
    }
    if (events.length >= count) break;
  }
  controller.abort();
  return events;
}

describe('library API', () => {
  const post = (base, body, headers = {}) =>
    fetch(`${base}/api/library`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });

  it('tells every open page when the library changes', async () => {
    const { base } = await openKitchen();
    const { epoch } = await (await post(base, { epoch: null, since: 0, changes: [] })).json();
    const reading = readEvents(`${base}/api/probes/stream`, 2, ['library']);
    await new Promise((resolve) => setTimeout(resolve, 100));
    const change = { key: 'recipes/a', baseRev: 0, data: { id: 'a', name: 'Soup' } };
    expect(await (await post(base, { epoch, since: 0, changes: [change] })).json()).toMatchObject({ rev: 1 });
    expect((await reading).map(({ data }) => data)).toEqual([{ epoch, rev: 0 }, { epoch, rev: 1 }]);
  });

  it('refuses other websites and nonsense', async () => {
    const { base } = await openKitchen();
    expect((await post(base, {}, { Origin: 'https://example.com' })).status).toBe(403);
    expect((await post(base, {})).status).toBe(400);
  });
});

describe('scale API', () => {
  const send = (base, path, method, body, headers = {}) =>
    fetch(`${base}/api/scale${path}`, { method, headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });

  it('shows the weight on every open page while you pour', async () => {
    const { base } = await openKitchen();
    const pages = [1, 2].map(() => readEvents(`${base}/api/probes/stream`, 4, ['scale']));
    await new Promise((resolve) => setTimeout(resolve, 100));
    await send(base, '', 'PUT', { on: true });
    await new Promise((resolve) => setTimeout(resolve, 250));
    expect((await send(base, '/pretend', 'POST', { add: 30 })).status).toBe(200);
    for (const events of await Promise.all(pages)) {
      expect(events.map(({ data }) => data && [data.grams, data.steady])).toEqual([null, [0, true], [30, false], [30, true]]);
    }
  });

  it('has one from the start in demo mode only', async () => {
    const first = async (options) => (await readEvents(`${(await openKitchen(options)).base}/api/probes/stream`, 1, ['scale']))[0].data;
    expect(await first({ mode: 'demo' })).toMatchObject({ kind: 'pretend', grams: 0 });
    expect(await first({ mode: 'off' })).toBeNull();
  });

  it('refuses other websites, nonsense, and pouring onto no scale', async () => {
    const { base } = await openKitchen();
    expect((await send(base, '', 'PUT', { on: true }, { Origin: 'https://example.com' })).status).toBe(403);
    expect((await send(base, '', 'PUT', {})).status).toBe(400);
    expect((await send(base, '/pretend', 'POST', { add: 5 })).status).toBe(400);
  });
});

describe('probe API', () => {
  it('streams a full snapshot, then live updates without history', async () => {
    const { kitchen, base } = await openKitchen();
    kitchen.store.update('a', { type: 'temperature', foodC: 20, ambientC: 100, tipsC: [20] });
    const reading = readEvents(`${base}/api/probes/stream`, 2);
    await vi.waitFor(async () => {
      kitchen.store.update('a', { type: 'temperature', foodC: 21, ambientC: 100, tipsC: [21] });
      expect(await Promise.race([reading, 'waiting'])).not.toBe('waiting');
    }, { timeout: 5000, interval: 100 });
    const [first, second] = await reading;
    expect(first.type).toBe('snapshot');
    expect(first.data.probes[0]).toMatchObject({ id: 'a', slot: 1, history: [[expect.any(Number), 20, 100]] });
    expect(second.type).toBe('update');
    expect(second.data.probes[0].reading.foodC).toBe(21);
    expect(second.data.probes[0]).not.toHaveProperty('history');
  });

  it('renumbers and forgets probes', async () => {
    const { kitchen, base } = await openKitchen();
    kitchen.store.update('aa:bb', { type: 'status', battery: 50 });
    const url = `${base}/api/probes/${encodeURIComponent('aa:bb')}`;
    expect((await fetch(url, { method: 'PUT', body: '{"slot":3}' })).status).toBe(200);
    expect(kitchen.store.snapshot().probes[0].slot).toBe(3);
    expect((await fetch(url, { method: 'PUT', body: '{"slot":9}' })).status).toBe(400);
    expect((await fetch(url, { method: 'PUT', body: 'nonsense' })).status).toBe(400);
    expect((await fetch(url, { method: 'DELETE' })).status).toBe(200);
    expect((await fetch(url, { method: 'DELETE' })).status).toBe(404);
  });

  it('runs demo probes through the real packet path', async () => {
    const { base } = await openKitchen({ mode: 'demo', demoCount: 4 });
    const view = await (await fetch(`${base}/api/probes`)).json();
    expect(view).toMatchObject({ source: 'demo', status: 'scanning' });
    expect(view.probes.map(({ name, slot }) => [name, slot])).toEqual([['Probe 1', 1], ['Probe 2', 2], ['Probe 3', 3], ['Probe 4', 4]]);
    expect(view.probes[0].reading.tipsC).toHaveLength(4);
  });

  it('leaves everything outside /api to the app', async () => {
    const { base } = await openKitchen();
    expect((await fetch(`${base}/cookbook/1`)).status).toBe(418);
    expect((await fetch(`${base}/api/nothing`)).status).toBe(404);
  });
});

describe('who may use the API', () => {
  const request = (base, headers) => new Promise((resolve, reject) => {
    http.get(`${base}/api/health`, { headers }, (res) => {
      res.resume();
      resolve(res.statusCode);
    }).on('error', reject);
  });

  it('refuses other websites and rebound domains', async () => {
    const { base } = await openKitchen();
    expect(await request(base, {})).toBe(200);
    expect(await request(base, { Origin: base })).toBe(200);
    expect(await request(base, { Origin: 'https://evil.example' })).toBe(403);
    expect(await request(base, { Origin: 'null' })).toBe(403);
    expect(await request(base, { Host: 'evil.example' })).toBe(403);
  });

  it('accepts home addresses', () => {
    for (const host of ['localhost:5173', '192.168.1.20:5173', '[fe80::1]:5173', 'kitchen-pc.local:5173']) {
      expect(isHomeHost(host)).toBe(true);
    }
    for (const host of ['evil.example', '192.168.1.20.evil.example', '', undefined]) expect(isHomeHost(host)).toBe(false);
  });
});

describe('Ollama relay', () => {
  it('passes chats through, and explains when Ollama is not running', async () => {
    const ollama = await listen(async (req, res) => {
      let body = '';
      for await (const chunk of req) body += chunk;
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ path: req.url, got: JSON.parse(body) }));
    });
    const { base } = await openKitchen();
    vi.stubEnv('OLLAMA_HOST', ollama);
    cleanups.push(() => vi.unstubAllEnvs());
    const chat = () => fetch(`${base}/api/ollama/chat`, { method: 'POST', body: '{"model":"x"}' });
    expect(await (await chat()).json()).toEqual({ path: '/api/chat', got: { model: 'x' } });
    expect((await fetch(`${base}/api/ollama/delete`, { method: 'DELETE' })).status).toBe(404);
    vi.stubEnv('OLLAMA_HOST', '127.0.0.1:1');
    const failed = await chat();
    expect(failed.status).toBe(502);
    expect((await failed.json()).error).toMatch(/not running/);
  });
});

describe('recipe pages', () => {
  const anywhere = (_host, options, callback) =>
    options.all ? callback(null, [{ address: '127.0.0.1', family: 4 }]) : callback(null, '127.0.0.1', 4);
  const fetchFrom = (base, path) => fetchRecipePage(`http://recipes.example:${new URL(base).port}${path}`, { lookup: anywhere });

  it('downloads pages, following redirects and decompressing', async () => {
    const base = await listen((req, res) => {
      if (req.url === '/old') res.writeHead(301, { Location: '/new' }).end();
      else res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Encoding': 'gzip' }).end(gzipSync('<h1>Crème brûlée</h1>'));
    });
    expect(await fetchFrom(base, '/old')).toEqual({ url: expect.stringMatching(/\/new$/), html: '<h1>Crème brûlée</h1>' });
  });

  it('explains refusals, errors and files', async () => {
    const base = await listen((req, res) => {
      if (req.url === '/pdf') res.writeHead(200, { 'Content-Type': 'application/pdf' }).end('x');
      else res.writeHead(Number(req.url.slice(1))).end();
    });
    await expect(fetchFrom(base, '/403')).rejects.toThrow('refuses automatic downloads');
    await expect(fetchFrom(base, '/500')).rejects.toThrow('HTTP 500');
    await expect(fetchFrom(base, '/pdf')).rejects.toThrow('not a web page');
  });

  it('never reaches into the home network', async () => {
    for (const url of ['http://192.168.1.1/', 'http://127.0.0.1:11434/', 'http://[::1]/', 'http://localhost/', 'http://2130706433/']) {
      await expect(fetchRecipePage(url)).rejects.toThrow('home network');
    }
    for (const url of ['file:///etc/passwd', 'nonsense', '']) await expect(fetchRecipePage(url)).rejects.toThrow('full web address');
    const redirecting = await listen((_req, res) => res.writeHead(302, { Location: 'http://192.168.1.1/' }).end());
    await expect(fetchFrom(redirecting, '/')).rejects.toThrow('home network');
  });

  it('knows public addresses from private ones', () => {
    for (const address of ['8.8.8.8', '172.15.0.1', '172.32.0.1', '2606:4700::1111']) expect(isPublicAddress(address)).toBe(true);
    for (const address of ['10.1.2.3', '172.16.0.1', '169.254.169.254', '::ffff:192.168.0.1', '::ffff:c0a8:1', 'fe80::1', 'fd00::1', 'x']) {
      expect(isPublicAddress(address)).toBe(false);
    }
  });
});

describe('Bluetooth scanner supervision', () => {
  function fakeWorker() {
    const child = new EventEmitter();
    child.kill = vi.fn();
    return child;
  }

  it('feeds readings to the store and restarts after a crash', () => {
    vi.useFakeTimers();
    cleanups.push(() => vi.useRealTimers());
    const workers = [];
    const onStatus = vi.fn();
    const store = new ProbeStore();
    const bluetooth = startBluetooth(store, { onStatus, spawn: () => (workers.push(fakeWorker()), workers.at(-1)) });

    workers[0].emit('message', { type: 'status', status: 'scanning', message: null });
    const data = encodeTemperature({ ambientC: 100, foodC: 30, tipsC: [30, 31, 32, 33] }).toString('hex');
    workers[0].emit('message', { type: 'advertisement', id: 'a', address: 'a', name: 'CQ60', rssi: -50, data });
    expect(store.snapshot().probes[0].reading.foodC).toBe(30);

    workers[0].emit('exit', 1);
    expect(onStatus).toHaveBeenLastCalledWith('restarting', expect.any(String));
    vi.advanceTimersByTime(2_000);
    expect(workers).toHaveLength(2);

    // No Bluetooth on this computer: say so once instead of retrying forever
    workers[1].emit('message', { type: 'status', status: 'unavailable', message: 'none' });
    workers[1].emit('exit', 0);
    vi.advanceTimersByTime(120_000);
    expect(workers).toHaveLength(2);
    bluetooth.stop();
  });
});

describe('settings', () => {
  it('chooses real, demo or no probes', () => {
    expect(kitchenOptions([], {})).toMatchObject({ mode: 'bluetooth' });
    expect(kitchenOptions(['--demo'], {})).toMatchObject({ mode: 'demo', demoCount: 2 });
    expect(kitchenOptions(['--demo', '--demo=4'], {})).toMatchObject({ mode: 'demo', demoCount: 4 });
    expect(kitchenOptions([], { RECIPE_RUNNER_PROBES: 'demo=3' })).toMatchObject({ mode: 'demo', demoCount: 3 });
    expect(kitchenOptions(['--no-probes'], {})).toMatchObject({ mode: 'off', dataDir: expect.stringMatching(/data$/) });
    expect(kitchenOptions([], { RECIPE_RUNNER_DATA: '/tmp/trial' }).dataDir).toBe('/tmp/trial');
  });

  it('offers the Wi-Fi address before virtual adapters', () => {
    const entry = (address, internal = false) => [{ family: 'IPv4', address, internal }];
    expect(homeUrls(5173, {
      'vEthernet (WSL)': entry('172.20.0.1'),
      lo: entry('127.0.0.1', true),
      'Wi-Fi': entry('192.168.1.20'),
      Unplugged: entry('169.254.3.4'),
    })).toEqual(['http://192.168.1.20:5173', 'http://172.20.0.1:5173']);
  });
});
