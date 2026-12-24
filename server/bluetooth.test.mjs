// @vitest-environment node
import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { startBluetooth } from './bluetooth.mjs';
import { encodeTemperature } from './chefiq.mjs';
import { ProbeStore } from './probeStore.mjs';

function fakeScanner() {
  const scanner = new EventEmitter();
  // Like a real process, it exits a moment after being told to
  scanner.kill = vi.fn(() => setTimeout(() => scanner.emit('exit'), 5));
  return scanner;
}

describe('startBluetooth', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  function start() {
    const scanners = [];
    const onStatus = vi.fn();
    const store = new ProbeStore();
    const bluetooth = startBluetooth(store, {
      onStatus,
      spawn: () => {
        scanners.push(fakeScanner());
        return scanners.at(-1);
      },
    });
    return { bluetooth, scanners, store, onStatus };
  }

  it('stores what the scanner hears', () => {
    const { scanners, store } = start();
    scanners[0].emit('message', {
      type: 'advertisement', id: 'aa', address: 'aa', name: 'CQ60', rssi: -50,
      data: encodeTemperature({ foodC: 40, ambientC: 100, tipsC: [40, 41, 42, 43] }).toString('hex'),
    });
    expect(store.snapshot().probes[0].reading.foodC).toBe(40);
  });

  it('starts again after a crash, waiting longer each time', () => {
    const { scanners, onStatus } = start();
    scanners[0].emit('exit');
    expect(onStatus).toHaveBeenLastCalledWith('restarting', expect.any(String));
    vi.advanceTimersByTime(2_000);
    expect(scanners).toHaveLength(2);
    scanners[1].emit('exit');
    vi.advanceTimersByTime(2_000);
    expect(scanners).toHaveLength(2);
    vi.advanceTimersByTime(8_000);
    expect(scanners).toHaveLength(3);
  });

  it('does not keep restarting without an adapter', () => {
    const { scanners } = start();
    scanners[0].emit('message', { type: 'status', status: 'unavailable', message: 'none' });
    scanners[0].emit('exit');
    vi.advanceTimersByTime(120_000);
    expect(scanners).toHaveLength(1);
  });

  it('replaces the scanner when asked to scan again, with only one running', () => {
    const { bluetooth, scanners } = start();
    bluetooth.restart();
    vi.advanceTimersByTime(120_000);
    expect(scanners).toHaveLength(2);
    expect(scanners[0].kill).toHaveBeenCalledOnce();
    bluetooth.stop();
    vi.advanceTimersByTime(120_000);
    expect(scanners).toHaveLength(2);
  });
});
