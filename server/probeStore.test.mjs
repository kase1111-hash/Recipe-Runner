// @vitest-environment node
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ProbeStore } from './probeStore.mjs';

const temperature = (foodC, ambientC = 100) => ({ type: 'temperature', foodC, ambientC, tipsC: [foodC] });
const name = (value) => ({ type: 'name', name: value });

let clock;
const now = () => clock;
const slots = (store) => Object.fromEntries(store.snapshot().probes.map((probe) => [probe.id, probe.slot]));

beforeEach(() => {
  clock = 1_000_000_000;
});

describe('probe numbers', () => {
  it('numbers unnamed probes in the order they appear, up to four', () => {
    const store = new ProbeStore({ now });
    for (const id of ['a', 'b', 'c', 'd', 'e']) store.update(id, temperature(20));
    expect(slots(store)).toEqual({ a: 1, b: 2, c: 3, d: 4, e: null });
  });

  it('matches the name given in the ChefIQ app, even when it arrives late', () => {
    const store = new ProbeStore({ now });
    store.update('second', temperature(20));
    store.update('first', temperature(20));
    expect(slots(store)).toEqual({ second: 1, first: 2 });
    store.update('second', name('Probe 2'));
    store.update('first', name('Probe 1'));
    expect(slots(store)).toEqual({ second: 2, first: 1 });
  });

  it('keeps both probes numbered when two share a name', () => {
    const store = new ProbeStore({ now });
    store.update('a', name('Probe 1'));
    store.update('b', name('Probe 1'));
    expect(slots(store)).toEqual({ a: 1, b: 2 });
  });

  it('never moves a probe that was numbered by hand', () => {
    const store = new ProbeStore({ now });
    store.update('a', temperature(20));
    store.setSlot('a', 2);
    store.update('b', name('Probe 2'));
    expect(slots(store)).toEqual({ a: 2, b: 1 });
  });

  it('swaps two probes when one is given the other’s number', () => {
    const store = new ProbeStore({ now });
    store.update('a', temperature(20));
    store.update('b', temperature(20));
    expect(store.setSlot('b', 1)).toBe(true);
    expect(slots(store)).toEqual({ a: 2, b: 1 });
  });

  it('rejects numbers outside 1-4 and unknown probes', () => {
    const store = new ProbeStore({ now });
    store.update('a', temperature(20));
    for (const slot of [0, 5, 1.5, '2']) expect(store.setSlot('a', slot)).toBe(false);
    expect(store.setSlot('nobody', 1)).toBe(false);
  });

  it('frees the number of a forgotten probe', () => {
    const store = new ProbeStore({ now });
    store.update('a', temperature(20));
    store.forget('a');
    store.update('b', temperature(20));
    expect(slots(store)).toEqual({ b: 1 });
  });
});

describe('history', () => {
  it('keeps one sample every ten seconds', () => {
    const store = new ProbeStore({ now });
    for (let i = 0; i < 60; i++) {
      store.update('a', temperature(20 + i));
      clock += 1000;
    }
    expect(store.snapshot({ history: true }).probes[0].history.map(([, food]) => food)).toEqual([20, 30, 40, 50, 60, 70]);
  });

  it('thins samples older than an hour to one a minute', () => {
    const store = new ProbeStore({ now });
    for (let i = 0; i < 3 * 360; i++) {
      store.update('a', temperature(20));
      clock += 10_000;
    }
    const { history } = store.snapshot({ history: true }).probes[0];
    expect(history.length).toBeGreaterThanOrEqual(360 + 118);
    expect(history.length).toBeLessThanOrEqual(360 + 122);
  });

  it('starts over after a long gap, so yesterday’s roast is not on today’s chart', () => {
    const store = new ProbeStore({ now });
    store.update('a', temperature(70));
    clock += 2 * 60 * 60_000;
    store.update('a', temperature(5));
    expect(store.snapshot({ history: true }).probes[0].history).toEqual([[clock, 5, 100]]);
  });

  it('is left out of routine updates', () => {
    const store = new ProbeStore({ now });
    store.update('a', temperature(20));
    expect(store.snapshot().probes[0]).not.toHaveProperty('history');
  });
});

describe('remembering probes between runs', () => {
  let folder;
  beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), 'probes-'));
  });
  afterEach(() => rmSync(folder, { recursive: true }));

  it('restores numbers but not old readings', () => {
    const file = join(folder, 'data', 'probes.json');
    const store = new ProbeStore({ file, now });
    store.update('a', temperature(74));
    store.update('b', name('Probe 2'));
    store.setSlot('a', 3);
    const again = new ProbeStore({ file, now });
    expect(slots(again)).toEqual({ a: 3, b: 2 });
    expect(again.snapshot().probes[0].reading).toBeNull();
  });

  it('starts fresh from a damaged file', () => {
    const file = join(folder, 'probes.json');
    writeFileSync(file, '{"probes": [{"id": "a", "slot"');
    const store = new ProbeStore({ file, now });
    expect(store.snapshot().probes).toEqual([]);
    store.update('a', temperature(20));
    expect(JSON.parse(readFileSync(file, 'utf8')).probes).toHaveLength(1);
  });

  it('keeps working when the file cannot be written', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const store = new ProbeStore({ file: join('/dev/null', 'probes.json'), now });
    store.update('a', temperature(20));
    expect(slots(store)).toEqual({ a: 1 });
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});

describe('a reading without a food temperature', () => {
  it('uses the coldest sensor, in the history as well', () => {
    const store = new ProbeStore({ now: () => 1_000 });
    store.update('a', { type: 'temperature', foodC: null, ambientC: 200, tipsC: [null, 12, 14, 30] });
    const [probe] = store.snapshot({ history: true }).probes;
    expect(probe.reading.foodC).toBe(12);
    expect(probe.history).toEqual([[1_000, 12, 200]]);
  });
});
