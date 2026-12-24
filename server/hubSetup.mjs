#!/usr/bin/env node
// npm run hub: signs in to ChefIQ, so that the probes can be read through the
// Smart Hub, and shows what the hub sends.
//
//   npm run hub -- --sign-in    sign in again, for example to another account
//   npm run hub -- --sign-out   forget the sign-in and go back to Bluetooth only

import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { Writable } from 'node:stream';
import { findAppKeys } from './appKey.mjs';
import { connectHub, forgetAccount, loadAccount, saveAccount } from './hub.mjs';
import { openSession, readHubProbe, signIn, SignInError } from './hubCloud.mjs';
import { kitchenOptions } from './kitchen.mjs';

const file = join(kitchenOptions([]).dataDir, 'hub.json');

/** @param {{ hidden?: boolean }} [options] hidden: don't show what is typed */
async function ask(question, { hidden = false } = {}) {
  const output = new Writable({
    write(chunk, _encoding, done) {
      if (!hidden) process.stdout.write(chunk);
      done();
    },
  });
  const lines = createInterface({ input: process.stdin, output, terminal: process.stdin.isTTY });
  // Only now: before this, the terminal itself would show what is typed
  process.stdout.write(question);
  try {
    return await new Promise((resolve, reject) => {
      lines.once('line', resolve);
      lines.once('SIGINT', () => reject(new Error('Stopped.')));
      lines.once('close', () => reject(new Error('Stopped.')));
    });
  } finally {
    lines.close();
    if (hidden) process.stdout.write('\n');
  }
}

async function askForKeys() {
  console.log(
    'Signing in needs a key that is inside ChefIQ\'s Android app. Download the app file\n' +
    '(.apk or .xapk) to this computer. It is only read: don\'t open or install it.\n'
  );
  for (;;) {
    const answer = await ask('Drag the app file into this window and press Enter: ');
    if (!answer.trim()) continue;
    try {
      const keys = findAppKeys(answer);
      if (keys.length > 0) {
        console.log('Found it.\n');
        return keys;
      }
      console.log('There is no key in this file. Is it the ChefIQ app?\n');
    } catch (error) {
      console.log(error.code === 'ENOENT' ? 'There is no file with that name.\n' : `${error.message}\n`);
    }
  }
}

const EXPLANATIONS = [
  [/INVALID_LOGIN_CREDENTIALS|INVALID_PASSWORD|EMAIL_NOT_FOUND|INVALID_EMAIL/,
    'ChefIQ does not know this email and password. If you use the ChefIQ app with "Sign in with\n' +
    'Google" or Apple, there may be no password yet: "Forgot password" in the app may let you set one.'],
  [/TOO_MANY_ATTEMPTS/, 'Too many tries. Wait a few minutes before the next one.'],
  [/PASSWORD_LOGIN_DISABLED|OPERATION_NOT_ALLOWED/, 'ChefIQ does not allow signing in with a password this way.'],
];

async function signInWithPassword(keys) {
  console.log(
    'Your ChefIQ email and password go straight to ChefIQ\'s sign-in, which is run by Google.\n' +
    'The password is not saved. What is saved lets Recipe Runner stay signed in, in\n' +
    `${file}\n`
  );
  for (;;) {
    const email = (await ask('ChefIQ email: ')).trim();
    const password = await ask('ChefIQ password (it stays invisible): ', { hidden: true });
    if (!email || !password) continue;
    let problem;
    for (const apiKey of keys) {
      try {
        return { apiKey, refreshToken: await signIn({ apiKey, email, password }) };
      } catch (error) {
        // An app can hold keys for other Google services too: keep the answer from the right one
        if (!problem || EXPLANATIONS.some(([pattern]) => pattern.test(error.reason))) problem = error;
      }
    }
    console.log(`\n${EXPLANATIONS.find(([pattern]) => pattern.test(problem.reason))?.[1] ?? problem.message}\n`);
  }
}

async function chooseHub(hubs) {
  if (hubs.length === 0) throw new Error('This ChefIQ account has no probe hub. Set the hub up in the ChefIQ app first, with the same account.');
  if (hubs.length === 1) return hubs[0];
  hubs.forEach((hub, index) => console.log(`  ${index + 1}  ${hub.name} (${hub.model})`));
  for (;;) {
    const hub = hubs[Number(await ask('Which hub? Type its number: ')) - 1];
    if (hub) return hub;
  }
}

const fahrenheit = (value) => (value === null ? '--' : `${Math.round(value * 1.8 + 32)}°F`);

/** @type {Map<string, number | undefined>} */
const lastTaken = new Map();

function describe(raw) {
  const probe = readHubProbe(raw);
  if (!probe) return 'A probe in a form Recipe Runner does not understand';
  const repeated = probe.takenAt !== undefined && lastTaken.get(probe.id) === probe.takenAt;
  lastTaken.set(probe.id, probe.takenAt);
  return `${probe.name ?? probe.id}  food ${fahrenheit(probe.foodC)}  around it ${fahrenheit(probe.ambientC)}  ` +
    `sensors ${probe.tipsC.map(fahrenheit).join(' ')}  battery ${probe.battery ?? '--'}%` +
    (repeated ? '  (old: the hub has nothing newer from this probe)' : '');
}

async function main() {
  if (process.argv.includes('--sign-out')) {
    forgetAccount(file);
    console.log('Signed out of ChefIQ on this computer. Restart Recipe Runner if it is running.');
    return;
  }

  let account = process.argv.includes('--sign-in') ? null : loadAccount(file);
  let session;
  while (!session) {
    account ??= await signInWithPassword(await askForKeys());
    console.log('\nConnecting to ChefIQ...');
    try {
      session = await openSession(account);
    } catch (error) {
      if (!(error instanceof SignInError)) throw error;
      console.log('ChefIQ no longer accepts the saved sign-in. Please sign in again.\n');
      account = null;
    }
  }
  account.refreshToken = session.refreshToken;
  if (!session.hubs.some(({ id }) => id === account.hubId)) account.hubId = (await chooseHub(session.hubs)).id;
  saveAccount(file, account);
  const { name, model } = session.hubs.find(({ id }) => id === account.hubId);
  console.log(`Signed in. Your hub: ${name} (${model})\n`);

  const link = await connectHub(session, account.hubId);
  process.on('SIGINT', () => {
    link.close();
    process.exit(0);
  });
  let shownDetails = false;
  for (let round = 0; round < 12; round++) {
    let probes;
    try {
      probes = await link.readProbes();
    } catch (error) {
      console.log(`${error.message}. Is the hub on, and connected to Wi-Fi?`);
    }
    if (probes?.length === 0) console.log('The hub answers, but lists no probes.');
    if (probes?.length > 0) {
      if (!shownDetails) {
        shownDetails = true;
        console.log(`For troubleshooting, the probes exactly as the hub sends them:\n${probes.map((probe) => JSON.stringify(probe)).join('\n')}\n`);
      }
      for (const probe of probes) console.log(describe(probe));
    }
    await new Promise((resolve) => setTimeout(resolve, 5_000));
  }
  link.close();
  console.log('\nThat was a minute of readings. Start Recipe Runner again to use them.');
}

try {
  await main();
  process.exit(0);
} catch (error) {
  console.error(`\n${error.message}`);
  process.exit(1);
}
