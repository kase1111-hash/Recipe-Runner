// Real probes: supervises the Bluetooth scanner process and feeds the store.

import { fork } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { decodeAdvertisement } from './chefiq.mjs';

const WORKER = fileURLToPath(new URL('./bluetoothWorker.mjs', import.meta.url));
const RESTART_DELAYS_MS = [2_000, 10_000, 30_000, 60_000];

/**
 * @param {import('./probeStore.mjs').ProbeStore} store
 * @param {{ onStatus: (status: string, message: string|null) => void,
 *           onPacket?: (id: string, hex: string, packet: object|null) => void,
 *           spawn?: () => import('node:child_process').ChildProcess }} options
 */
export function startBluetooth(store, { onStatus, onPacket, spawn = () => fork(WORKER) }) {
  let child = null;
  let stopped = false;
  let failures = 0;
  let restartTimer = null;

  function start() {
    onStatus('starting', null);
    let settled = false; // a final status was reported, so don't restart
    const scanner = spawn();
    child = scanner;

    scanner.on('message', (message) => {
      if (message?.type === 'status') {
        settled = message.status === 'unavailable';
        if (message.status === 'scanning') failures = 0;
        onStatus(message.status, message.message);
      } else if (message?.type === 'advertisement') {
        const packet = decodeAdvertisement(Buffer.from(message.data, 'hex'), {
          address: message.address,
          localName: message.name,
        });
        onPacket?.(message.id, message.data, packet);
        if (packet) store.update(message.id, packet, { rssi: message.rssi });
      }
    });
    scanner.on('error', (error) => onStatus('unavailable', `Bluetooth scanner failed to start: ${error.message}`));
    scanner.on('exit', () => {
      if (child !== scanner) return; // Already replaced by restart()
      child = null;
      if (stopped || settled) return;
      const delay = RESTART_DELAYS_MS[Math.min(failures, RESTART_DELAYS_MS.length - 1)];
      failures++;
      onStatus('restarting', 'The Bluetooth scanner stopped unexpectedly and is being restarted.');
      restartTimer = setTimeout(start, delay);
      restartTimer.unref?.();
    });
  }

  function stop() {
    stopped = true;
    clearTimeout(restartTimer);
    const scanner = child;
    child = null;
    scanner?.kill();
  }

  start();
  return {
    stop,
    restart() {
      stop();
      stopped = false;
      failures = 0;
      start();
    },
  };
}
