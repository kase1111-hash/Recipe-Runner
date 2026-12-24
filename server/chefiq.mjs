// ChefIQ probe advertisement decoder
//
// ChefIQ (iQ Sense) probes broadcast their readings openly over Bluetooth Low
// Energy, so they can be read without pairing, a login or the ChefIQ cloud, and
// alongside the Smart Hub and the ChefIQ app.
//
// The byte layouts come from chefiq-ble (MIT, https://pypi.org/project/chefiq-ble/),
// which verified the protocol-5 layout against a real CQ60 probe. Protocols 2-4
// are older firmware, documented there but not verified on hardware.
//
// Manufacturer data (company id 0x05CD) rotates between three packets. The low
// nibble of byte 0 is the packet type; the other header nibbles are the
// protocol version (major.minor.patch).
//
//   type 0  name          12 bytes at [2:14], NUL padded ("Probe 1")
//   type 1  temperatures  layout depends on the major version, see LAYOUTS
//   type 3  status        MAC [2:8]; from major 5 also battery [8], chip °C [9]
//
// Temperatures are signed 16-bit little-endian tenths of a degree Celsius.

export const CHEFIQ_COMPANY_ID = 0x05cd;

const TYPE_NAME = 0;
const TYPE_TEMPERATURE = 1;
const TYPE_STATUS = 3;

// The Smart Hub shares the company id but sends a longer (20+ byte) payload
const MAX_PROBE_PAYLOAD = 18;

const TEMP_MIN_C = -40;
const TEMP_MAX_C = 600;
// Raw values from here up mean "this sensor has no reading" (0x7FFF observed)
const NO_READING_MIN_RAW = 32000;

const LEGACY = { ambient: 12, food: 10, tips: [], chip: 9, mac: true };
const LAYOUTS = {
  2: LEGACY,
  3: { ...LEGACY, battery: 8 },
  4: { ambient: 4, food: 6, tips: [8, 10, 12], battery: 2, chip: 3 },
  5: { ambient: 2, food: 4, tips: [6, 8, 10, 12] },
};

/** The 6 bytes behind "c9:14:65:ca:07:9a", or null (macOS hides real addresses) */
function addressBytes(address) {
  const hex = String(address ?? '').replace(/[:-]/g, '');
  return /^[0-9a-f]{12}$/i.test(hex) ? Buffer.from(hex, 'hex') : null;
}

function carriesOwnAddress(msg, address) {
  const mac = addressBytes(address);
  return mac === null || msg.subarray(2, 8).equals(mac);
}

function isPlausible(raw) {
  return raw >= NO_READING_MIN_RAW || (raw >= TEMP_MIN_C * 10 && raw <= TEMP_MAX_C * 10);
}

function toCelsius(raw) {
  return raw >= NO_READING_MIN_RAW ? null : raw / 10;
}

/**
 * Decode one advertisement.
 *
 * @param {Buffer} data manufacturer data including the 2-byte company id
 * @param {{ address?: string, localName?: string }} [source]
 * @returns {null
 *   | { type: 'name', name: string }
 *   | { type: 'temperature', foodC: number|null, ambientC: number|null, tipsC: (number|null)[], battery?: number }
 *   | { type: 'status', battery?: number }}
 *   null for anything that isn't a ChefIQ probe. The company id alone proves
 *   nothing (some thermometers put a reading there), so the whole layout must fit.
 */
export function decodeAdvertisement(data, { address, localName } = {}) {
  if (!data || data.length < 4 || data.readUInt16LE(0) !== CHEFIQ_COMPANY_ID) return null;
  const msg = data.subarray(2);
  if (msg.length > MAX_PROBE_PAYLOAD) return null;

  const type = msg[0] & 0x0f;
  const major = msg[1] >> 4;
  const layout = LAYOUTS[major];
  if (!layout) return null;

  if (type === TYPE_NAME) {
    if (msg.length < 14) return null;
    const name = msg.subarray(2, 14).toString('utf8').replace(/\0+$/, '');
    // Control characters or invalid UTF-8 mean this isn't a name at all
    // eslint-disable-next-line no-control-regex
    const printable = !/[\u0000-\u001f\u007f\ufffd]/.test(name);
    if (!printable && !/CQ\d{2}/i.test(localName ?? '')) return null;
    return { type: 'name', name: printable ? name.trim() : '' };
  }

  if (type === TYPE_TEMPERATURE) {
    const offsets = [layout.ambient, layout.food, ...layout.tips];
    if (msg.length < Math.max(...offsets) + 2) return null;
    if (layout.mac && !carriesOwnAddress(msg, address)) return null;
    const raw = offsets.map((offset) => msg.readInt16LE(offset));
    if (!raw.every(isPlausible)) return null;
    const [ambientC, foodC, ...tipsC] = raw.map(toCelsius);
    return {
      type: 'temperature',
      foodC,
      ambientC,
      tipsC,
      ...(layout.battery !== undefined ? { battery: batteryPercent(msg[layout.battery]) } : {}),
    };
  }

  if (type === TYPE_STATUS && major >= 4) {
    if (msg.length < (major >= 5 ? 10 : 8) || !carriesOwnAddress(msg, address)) return null;
    return { type: 'status', ...(major >= 5 ? { battery: batteryPercent(msg[8]) } : {}) };
  }

  return null;
}

function batteryPercent(value) {
  return Math.min(100, value);
}

// ============================================
// Encoding (demo probes and tests)
// ============================================

function header(type) {
  // Protocol 5.0.0
  return Buffer.from([CHEFIQ_COMPANY_ID & 0xff, CHEFIQ_COMPANY_ID >> 8, type, 0x50]);
}

export function encodeName(name) {
  const field = Buffer.alloc(12);
  field.write(name, 'utf8');
  return Buffer.concat([header(TYPE_NAME), field, Buffer.alloc(2)]);
}

export function encodeTemperature({ ambientC, foodC, tipsC }) {
  const body = Buffer.alloc(14);
  [ambientC, foodC, ...tipsC].forEach((celsius, i) => {
    body.writeInt16LE(celsius === null ? 0x7fff : Math.round(celsius * 10), i * 2);
  });
  return Buffer.concat([header(TYPE_TEMPERATURE), body]);
}

export function encodeStatus({ address, battery }) {
  return Buffer.concat([
    header(TYPE_STATUS),
    addressBytes(address) ?? Buffer.alloc(6),
    Buffer.from([battery, 30, 0, 0, 0, 0, 0, 0]),
  ]);
}
