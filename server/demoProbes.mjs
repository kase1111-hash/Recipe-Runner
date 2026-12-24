// Simulated probes, for trying the app without hardware (npm run demo).
// They are encoded and decoded as real ChefIQ packets, so everything after the
// radio is exercised exactly as it would be with real probes.

import { decodeAdvertisement, encodeName, encodeStatus, encodeTemperature } from './chefiq.mjs';

const TICK_MS = 1_000;

// Simulated cooking runs this much faster than a real oven
const DEFAULT_SPEED = 10;

const ROOM_C = 21;
// The simulated cook takes the food out here, so carry-over cooking and
// resting can be seen too
const TAKE_OUT_AT_C = 76;

// heat: how fast the oven heats the surface; soak: how fast that reaches the
// centre (both per minute). Different foods finish at different times.
const PROBES = [
  { address: 'de:a0:00:00:00:01', startC: 5, ovenC: 215, heat: 0.018, soak: 0.05, battery: 92 },
  { address: 'de:a0:00:00:00:02', startC: 6, ovenC: 212, heat: 0.0204, soak: 0.06, battery: 78 },
  { address: 'de:a0:00:00:00:03', startC: 4, ovenC: 210, heat: 0.0144, soak: 0.045, battery: 55 },
  { address: 'de:a0:00:00:00:04', startC: 5, ovenC: 208, heat: 0.0156, soak: 0.05, battery: 18 },
];

function freshCook(probe, i) {
  return { ...probe, name: `Probe ${i + 1}`, ambientC: ROOM_C, surfaceC: probe.startC, coreC: probe.startC, restingFor: null };
}

/** Advance one simulated probe by `minutes` (small steps) */
export function simulate(probe, minutes) {
  const around = probe.restingFor === null ? probe.ovenC : ROOM_C;
  probe.ambientC += (around - probe.ambientC) * Math.min(1, 0.25 * minutes);
  if (probe.restingFor !== null) {
    // Carry-over: up about 3 degrees in the first minutes, then slowly cooling
    probe.restingFor += minutes;
    const resting = probe.restingFor;
    probe.coreC = TAKE_OUT_AT_C + 4 * (1 - Math.exp(-resting / 4)) - Math.max(0, resting - 10) * 0.3;
    probe.coreC = Math.max(ROOM_C, probe.coreC);
    probe.surfaceC = probe.coreC;
    return;
  }
  const intoCore = (probe.surfaceC - probe.coreC) * probe.soak;
  probe.surfaceC += ((probe.ambientC - probe.surfaceC) * probe.heat - intoCore) * minutes;
  probe.coreC += intoCore * minutes;
  if (probe.coreC >= TAKE_OUT_AT_C) probe.restingFor = 0;
}

function packetsFor(probe) {
  const { coreC, surfaceC } = probe;
  const spread = (surfaceC - coreC) * 0.08;
  return [
    encodeName(probe.name),
    encodeStatus({ address: probe.address, battery: probe.battery }),
    encodeTemperature({
      ambientC: probe.ambientC,
      foodC: coreC,
      tipsC: [coreC, coreC + spread, coreC + spread * 2, coreC + spread * 3],
    }),
  ];
}

export function startDemoProbes(store, { count = 2, speed = DEFAULT_SPEED, onStatus }) {
  let probes = PROBES.slice(0, count).map(freshCook);

  function tick() {
    for (const probe of probes) {
      simulate(probe, (TICK_MS / 60_000) * speed);
      for (const data of packetsFor(probe)) {
        const packet = decodeAdvertisement(data, { address: probe.address, localName: 'CQ60' });
        if (packet) store.update(probe.address, packet, { rssi: -55 });
      }
    }
  }

  onStatus('scanning', null);
  tick();
  const timer = setInterval(tick, TICK_MS);
  return {
    stop: () => clearInterval(timer),
    restart: () => {
      probes = PROBES.slice(0, count).map(freshCook);
    },
  };
}
