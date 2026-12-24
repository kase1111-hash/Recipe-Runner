// Runs in its own process (see bluetooth.mjs). The Bluetooth library is native
// code, so if a driver or permission problem crashes it, only this process
// dies: the app keeps serving and the scanner is restarted.
//
// Sends { type: 'status', status, message } and
//       { type: 'advertisement', id, address, name, rssi, data } (data in hex)

import { CHEFIQ_COMPANY_ID } from './chefiq.mjs';

const send = (message) => process.send?.(message);
const status = (value, message = null) => send({ type: 'status', status: value, message });

// Without the parent there is nobody to report to
process.on('disconnect', () => process.exit(0));

async function loadNoble() {
  const { default: noble } = await import('@stoprocent/noble');
  if (process.platform === 'linux' && !process.env.NOBLE_BINDINGS) {
    // BlueZ over D-Bus needs no root, but only works when the user has
    // installed the optional dbus-next package
    try {
      await import('dbus-next');
      return noble.withBindings('dbus');
    } catch {
      return noble;
    }
  }
  return noble;
}

const STATE_MESSAGES = {
  poweredOff: ['off', 'Bluetooth is turned off on the computer running Recipe Runner. Turn it on and the probes will appear.'],
  unauthorized: ['blocked', 'This computer is not letting Recipe Runner use Bluetooth. Allow it in the system privacy settings, then restart Recipe Runner.'],
  unsupported: ['unavailable', 'No usable Bluetooth adapter was found on the computer running Recipe Runner.'],
};

let noble;
try {
  noble = await loadNoble();
} catch (error) {
  status('unavailable', `Bluetooth support is not installed (${error.code ?? error.message}). Run "npm install" again.`);
  process.exit(0);
}

let powered = false;
let unsupported = false;
let lastAdvertisement = Date.now();

function scan() {
  noble.startScanning([], true, (error) => {
    if (error) status('unavailable', `Bluetooth scanning could not start: ${error.message}`);
    else status('scanning');
  });
}

noble.on('stateChange', (state) => {
  powered = state === 'poweredOn';
  if (powered) unsupported = false;
  if (state === 'unsupported') unsupported = true;
  if (powered) {
    scan();
  } else if (unsupported && state === 'poweredOff') {
    return; // Also reported when there is no adapter; "turn it on" would mislead
  } else if (STATE_MESSAGES[state]) {
    status(...STATE_MESSAGES[state]);
  }
});
noble.on('warning', (message) => console.warn(`Bluetooth: ${message}`));

noble.on('discover', (peripheral) => {
  lastAdvertisement = Date.now();
  const data = peripheral.advertisement?.manufacturerData;
  if (!data || data.length < 4 || data.readUInt16LE(0) !== CHEFIQ_COMPANY_ID) return;
  send({
    type: 'advertisement',
    id: peripheral.address && peripheral.address !== 'unknown' ? peripheral.address : peripheral.id,
    address: peripheral.address,
    name: peripheral.advertisement.localName ?? null,
    rssi: peripheral.rssi,
    data: data.toString('hex'),
  });
});

// Scans can die silently when a laptop sleeps or a dongle is replugged. Homes
// are full of Bluetooth chatter, so two minutes of silence means start again.
setInterval(() => {
  if (!powered || Date.now() - lastAdvertisement < 120_000) return;
  lastAdvertisement = Date.now();
  noble.stopScanning(() => scan());
}, 30_000);

// The adapter may never report a state at all (Linux without permission)
setTimeout(() => {
  if (powered || noble.state !== 'unknown') return;
  status(
    'unavailable',
    process.platform === 'linux'
      ? 'Bluetooth did not respond. On Linux, run "npm install dbus-next --no-save" in the Recipe Runner folder, then restart.'
      : 'Bluetooth did not respond on the computer running Recipe Runner.'
  );
}, 12_000).unref();
