#!/usr/bin/env node
// npm run probes: shows what this computer hears from ChefIQ probes, to check
// that Bluetooth works and to help diagnose probes that don't show up.

import { startBluetooth } from './bluetooth.mjs';
import { ProbeStore } from './probeStore.mjs';

const fahrenheit = (celsius) => (celsius === null ? '--' : `${Math.round((celsius * 9) / 5 + 32)}°F`);

console.log('Listening for ChefIQ probes. Take a probe out of the hub to wake it. Ctrl+C to stop.\n');

const store = new ProbeStore();
const unknownPackets = new Set();
let heard = false;
let heardProbe = false;

const bluetooth = startBluetooth(store, {
  onStatus: (status, message) => console.log(`Bluetooth: ${message ?? status}`),
  onPacket: (id, hex, packet) => {
    heard = true;
    if (packet) heardProbe = true;
    if (packet || unknownPackets.has(id)) return;
    unknownPackets.add(id);
    console.log(`Heard a ChefIQ device that is not a readable probe (usually the Smart Hub): ${id}  ${hex}`);
  },
});

setInterval(() => {
  const { now, probes } = store.snapshot();
  for (const probe of probes) {
    if (!probe.reading || now - probe.lastSeen > 15_000) continue;
    const { foodC, ambientC, tipsC } = probe.reading;
    console.log(
      `${probe.name || 'Unnamed probe'} (${probe.id})  food ${fahrenheit(foodC)}  around it ${fahrenheit(ambientC)}  ` +
      `sensors ${tipsC.map(fahrenheit).join(' ')}  battery ${probe.battery ?? '--'}%  signal ${probe.rssi} dBm`
    );
  }
}, 5_000);

setTimeout(() => {
  if (heardProbe) return;
  if (heard) {
    console.log(
      '\nThis computer hears ChefIQ\'s hub, but no probes. Take them out of the hub and bring them closer.\n' +
      'If that doesn\'t help, "npm run hub" reads them through the hub instead, with your ChefIQ account.\n'
    );
    return;
  }
  console.log(
    '\nNothing from a ChefIQ probe yet. Check that:\n' +
    '  - the probe is charged and out of the Smart Hub\n' +
    '  - this computer has Bluetooth, it is on, and it is within about 30 feet of the probe\n'
  );
}, 30_000);

process.on('SIGINT', () => {
  bluetooth.stop();
  process.exit(0);
});
