// The kitchen server's API, shared by `npm start` (index.mjs) and the Vite dev
// server (vitePlugin.mjs):
//
//   GET    /api/health              is this Recipe Runner, and how to reach it
//   GET    /api/probes              current probe readings
//   GET    /api/probes/stream       live readings of the probes and the scale, and
//                                   word of library changes (server-sent events)
//   PUT    /api/probes/:id          { slot: 1-4 | null }
//   DELETE /api/probes/:id          forget a probe
//   POST   /api/probes/rescan       restart the Bluetooth scan and the hub connection
//   PUT    /api/scale               { on } switch the pretend scale on or off
//   POST   /api/scale/pretend       { bowl } or { add } do something to it (scale.mjs)
//   POST   /api/library             exchange library changes (libraryStore.mjs)
//   GET    /api/recipe-page?url=    download a recipe page
//   *      /api/ollama/(chat|tags)  Ollama on this computer, for phones/tablets

import { existsSync } from 'node:fs';
import http from 'node:http';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startBluetooth } from './bluetooth.mjs';
import { startDemoProbes } from './demoProbes.mjs';
import { startHub } from './hub.mjs';
import { LibraryStore } from './libraryStore.mjs';
import { homeUrls, isHomeHost } from './network.mjs';
import { MAX_PROBES, ProbeStore } from './probeStore.mjs';
import { fetchRecipePage, RecipePageError } from './recipePage.mjs';
import { Scale } from './scale.mjs';

const UPDATE_INTERVAL_MS = 1_000;
/** Slower than this and you have poured too much before you see it */
const SCALE_INTERVAL_MS = 150;
const HEARTBEAT_MS = 20_000;
const MAX_BODY_BYTES = 2 * 1024 * 1024;
const MAX_LIBRARY_BYTES = 64 * 1024 * 1024; // One cookbook cover photo can be megabytes

const OLLAMA_ROUTES = { '/api/ollama/chat': 'POST', '/api/ollama/tags': 'GET' };

function ollamaBase() {
  const configured = process.env.OLLAMA_HOST;
  if (!configured) return 'http://127.0.0.1:11434';
  const url = new URL(/^https?:\/\//.test(configured) ? configured : `http://${configured}`);
  // "Listen on every address" is where Ollama binds, not where to call it
  if (url.hostname === '0.0.0.0') url.hostname = '127.0.0.1';
  if (!url.port && url.protocol === 'http:') url.port = '11434';
  return url.origin;
}

function sendJson(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

async function readJson(req, maxBytes = MAX_BODY_BYTES) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > maxBytes) throw new RecipePageError('Request too large', 413);
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
  } catch {
    throw new RecipePageError('Invalid JSON', 400);
  }
}

/** Only this app's own pages may use the API, not other websites open in the browser */
function isFromThisApp(req) {
  if (!isHomeHost(req.headers.host)) return false;
  const { origin } = req.headers;
  if (!origin) return true;
  try {
    return new URL(origin).host === req.headers.host;
  } catch {
    return false; // "null" origins
  }
}

/**
 * @param {{ mode?: 'bluetooth'|'demo'|'off', demoCount?: number, dataDir?: string|null, port?: number }} options
 *   dataDir: where the library and probe numbers are kept; null keeps them in memory
 */
export function createKitchen({ mode = 'bluetooth', demoCount = 2, dataDir = null, port = 5173 } = {}) {
  // Demo probes must not leave made-up entries among the remembered real ones
  const store = new ProbeStore({ file: dataDir && mode === 'bluetooth' ? join(dataDir, 'probes.json') : null });
  const library = new LibraryStore({ file: dataDir && join(dataDir, 'library.json') });
  const streams = new Set();
  let scanner = null;
  let status = { status: 'off', message: null };

  // The Smart Hub, once `npm run hub` has signed in to ChefIQ. null: not set up
  const hubFile = dataDir && mode === 'bluetooth' ? join(dataDir, 'hub.json') : null;
  let hub = null;
  let hubStatus = null;

  const view = (options) => ({
    source: mode,
    // With the hub connected, it doesn't matter whether Bluetooth works
    ...(hubStatus?.status === 'connected' ? { status: 'scanning', message: null } : status),
    hub: hubStatus,
    ...store.snapshot(options),
  });
  const event = (name, data) => `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`;

  let pending = null;
  function broadcast() {
    // Probes send several packets a second; one update a second is plenty
    if (pending || streams.size === 0) return;
    pending = setTimeout(() => {
      pending = null;
      const message = event('update', view());
      for (const res of streams) res.write(message);
    }, UPDATE_INTERVAL_MS);
  }
  store.onChange(broadcast);
  library.onChange(() => {
    const message = event('library', library.version());
    for (const res of streams) res.write(message);
  });

  // Demo mode is for trying everything without hardware, so it has a scale too
  const scale = new Scale();
  if (mode === 'demo') scale.pretend(true);
  let scalePending = null;
  scale.onChange(() => {
    if (scalePending || streams.size === 0) return;
    scalePending = setTimeout(() => {
      scalePending = null;
      const message = event('scale', scale.view());
      for (const res of streams) res.write(message);
    }, SCALE_INTERVAL_MS);
  });

  function onStatus(value, message) {
    status = { status: value, message };
    broadcast();
  }
  if (mode === 'bluetooth') scanner = startBluetooth(store, { onStatus });
  function openHub() {
    hub?.stop();
    hub = null;
    hubStatus = null;
    if (hubFile && existsSync(hubFile)) {
      const mine = startHub(store, {
        file: hubFile,
        isWatched: () => streams.size > 0,
        onStatus: (value, message) => {
          if (hub !== null && hub !== mine) return; // Already replaced
          hubStatus = { status: value, message };
          broadcast();
        },
      });
      hub = mine;
    }
    broadcast();
  }
  openHub();
  if (mode === 'demo') scanner = startDemoProbes(store, { count: Math.min(demoCount, MAX_PROBES), onStatus });

  const heartbeat = setInterval(() => {
    for (const res of streams) res.write(': still here\n\n');
  }, HEARTBEAT_MS);
  heartbeat.unref();

  function openStream(req, res) {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-store',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.write(`retry: 3000\n\n${event('snapshot', view({ history: true }))}${event('library', library.version())}${event('scale', scale.view())}`);
    streams.add(res);
    hub?.hurry();
    res.on('close', () => streams.delete(res));
  }

  function relayToOllama(req, res, path) {
    const target = http.request(
      `${ollamaBase()}${path.replace('/api/ollama', '/api')}`,
      { method: req.method, headers: { 'Content-Type': 'application/json' } },
      (answer) => {
        res.writeHead(answer.statusCode ?? 502, { 'Content-Type': answer.headers['content-type'] ?? 'application/json' });
        answer.pipe(res);
      }
    );
    target.on('error', () => {
      if (res.headersSent) res.destroy();
      else sendJson(res, 502, { error: 'Ollama is not running on the computer running Recipe Runner.' });
    });
    // The person pressed Stop, or closed the page
    res.on('close', () => target.destroy());
    req.pipe(target);
  }

  async function route(req, res, url) {
    const { pathname, searchParams } = url;
    const { method } = req;

    if (method === 'GET' && pathname === '/api/health') {
      return sendJson(res, 200, { app: 'recipe-runner', homeUrls: homeUrls(port) });
    }
    if (method === 'GET' && pathname === '/api/probes') return sendJson(res, 200, view({ history: true }));
    if (method === 'GET' && pathname === '/api/probes/stream') return openStream(req, res);
    if (method === 'POST' && pathname === '/api/probes/rescan') {
      scanner?.restart();
      openHub();
      return sendJson(res, 200, { ok: true });
    }

    const probe = /^\/api\/probes\/([^/]+)$/.exec(pathname);
    if (probe && (method === 'PUT' || method === 'DELETE')) {
      const id = decodeURIComponent(probe[1]);
      if (method === 'DELETE') return sendJson(res, store.forget(id) ? 200 : 404, view());
      const { slot } = await readJson(req);
      return sendJson(res, store.setSlot(id, slot ?? null) ? 200 : 400, view());
    }

    if (method === 'PUT' && pathname === '/api/scale') {
      const { on } = await readJson(req);
      if (typeof on !== 'boolean') return sendJson(res, 400, { error: 'Say whether the scale is on.' });
      scale.pretend(on);
      return sendJson(res, 200, scale.view());
    }
    if (method === 'POST' && pathname === '/api/scale/pretend') {
      return sendJson(res, scale.handle(await readJson(req)) ? 200 : 400, scale.view());
    }

    if (method === 'POST' && pathname === '/api/library') {
      return sendJson(res, 200, library.sync(await readJson(req, MAX_LIBRARY_BYTES)));
    }
    if (method === 'GET' && pathname === '/api/recipe-page') {
      return sendJson(res, 200, await fetchRecipePage(searchParams.get('url') ?? ''));
    }
    if (OLLAMA_ROUTES[pathname] === method) return relayToOllama(req, res, pathname);

    return sendJson(res, 404, { error: 'Not found' });
  }

  return {
    store,
    usesHub: () => hub !== null,
    /** @returns {Promise<boolean>} false when the request isn't for the API */
    async handle(req, res) {
      const url = new URL(req.url, 'http://kitchen');
      if (!url.pathname.startsWith('/api/')) return false;
      if (!isFromThisApp(req)) {
        sendJson(res, 403, { error: 'Open Recipe Runner directly to use this.' });
        return true;
      }
      try {
        await route(req, res, url);
      } catch (error) {
        if (!error.status) console.error(`${req.method} ${url.pathname}:`, error);
        if (!res.headersSent) sendJson(res, error.status ?? 500, { error: error.status ? error.message : 'Something went wrong.' });
      }
      return true;
    },
    close() {
      clearInterval(heartbeat);
      clearTimeout(pending);
      clearTimeout(scalePending);
      scale.stop();
      scanner?.stop();
      hub?.stop();
      for (const res of streams) res.end();
    },
  };
}

/** Options from the command line and environment, shared by every entry point */
export function kitchenOptions(argv = process.argv.slice(2), env = process.env) {
  const dataDir = env.RECIPE_RUNNER_DATA || fileURLToPath(new URL('../data', import.meta.url));
  const demo = argv.findLast((arg) => /^--demo(=\d+)?$/.test(arg));
  const demoSetting = env.RECIPE_RUNNER_PROBES ?? '';
  if (demo || demoSetting.startsWith('demo')) {
    const count = Number(/\d+/.exec(demo ?? demoSetting)?.[0] ?? 2);
    return { mode: 'demo', demoCount: Math.max(1, count), dataDir };
  }
  return { mode: argv.includes('--no-probes') || demoSetting === 'off' ? 'off' : 'bluetooth', dataDir };
}
