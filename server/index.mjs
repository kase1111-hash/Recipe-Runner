#!/usr/bin/env node
// Recipe Runner for the whole kitchen: serves the built app to every device on
// the home network and streams ChefIQ probe readings to all of them.
//
//   npm start              real probes over Bluetooth
//   npm run demo           simulated probes (npm run demo -- --demo=4 for four)
//   PORT=8080 npm start    another port
//
// The library shared by all devices is in data/library.json. RECIPE_RUNNER_DATA
// names another folder, for tests that must not touch it.

import { createReadStream, existsSync, statSync } from 'node:fs';
import http from 'node:http';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import QRCode from 'qrcode';
import { createKitchen, kitchenOptions } from './kitchen.mjs';
import { homeUrls } from './network.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const DIST = join(ROOT, 'dist');
const PORT = Number(process.env.PORT) || 5173;

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.wav': 'audio/wav',
  '.wasm': 'application/wasm',
};

function fileFor(pathname) {
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  const path = normalize(join(DIST, decoded));
  if (path !== DIST && !path.startsWith(DIST + sep)) return null;
  return existsSync(path) && statSync(path).isFile() ? path : null;
}

function serveApp(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405).end();
    return;
  }
  const { pathname } = new URL(req.url, 'http://kitchen');
  const file = fileFor(pathname);
  // Addresses like /cookbook/123 are screens inside the app; a missing file is a 404
  if (!file && extname(pathname)) {
    res.writeHead(404, { 'Content-Type': 'text/plain' }).end('Not found');
    return;
  }
  const path = file ?? join(DIST, 'index.html');
  res.writeHead(200, {
    'Content-Type': TYPES[extname(path)] ?? 'application/octet-stream',
    'Content-Length': statSync(path).size,
    // Built files have a hash in their name; everything else may change on update
    'Cache-Control': pathname.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
    'Content-Security-Policy': "frame-ancestors 'none'",
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
  });
  if (req.method === 'HEAD') res.end();
  else createReadStream(path).pipe(res);
}

if (!existsSync(join(DIST, 'index.html'))) {
  console.error('The app has not been built yet. Start it with: npm start');
  process.exit(1);
}

const options = kitchenOptions();
const kitchen = createKitchen({ ...options, port: PORT });

const server = http.createServer(async (req, res) => {
  try {
    if (!(await kitchen.handle(req, res))) serveApp(req, res);
  } catch (error) {
    console.error(error);
    if (!res.headersSent) res.writeHead(500);
    res.end();
  }
});

server.on('error', (error) => {
  if (error.code === 'EADDRINUSE') {
    console.error(`\nPort ${PORT} is already in use. Recipe Runner may already be running in another window.`);
  } else {
    console.error(error.message);
  }
  process.exit(1);
});

server.listen(PORT, async () => {
  const [phoneUrl] = homeUrls(PORT);
  console.log('\nRecipe Runner is ready\n');
  console.log(`  On this computer:     http://localhost:${PORT}`);
  if (phoneUrl) {
    console.log(`  On a phone or tablet: ${phoneUrl}   (same Wi-Fi)\n`);
    console.log(await QRCode.toString(phoneUrl, { type: 'terminal', small: true }));
  }
  if (options.mode === 'demo') console.log('  DEMO PROBES: the temperatures shown are made up.\n');
  if (kitchen.usesHub()) {
    console.log('  Reading ChefIQ probes through your hub, and over Bluetooth when they are close enough.\n');
  } else if (options.mode === 'bluetooth') {
    console.log('  Looking for ChefIQ probes over Bluetooth. Take them out of the hub to wake them up.');
    console.log('  If none appear in the app, "npm run probes" shows what this computer receives, and');
    console.log('  "npm run hub" reads them through the hub instead, with your ChefIQ account.\n');
  }
  console.log('  Press Ctrl+C to stop.\n');
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    kitchen.close();
    server.close();
    process.exit(0);
  });
}
