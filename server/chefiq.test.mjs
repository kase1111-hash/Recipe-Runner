// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { decodeAdvertisement, encodeName, encodeStatus, encodeTemperature } from './chefiq.mjs';

// Real advertisements captured from a CQ60 probe (protocol 5.0.0), published
// as test fixtures by chefiq-ble (MIT)
const ADDRESS = 'c9:14:65:ca:07:9a';
const REAL_TEMPERATURE = '015024012b0135012e012b0130012401315a';
const REAL_STATUS = '0350c91465ca079a64201e010301007ac4';
const REAL_NAME = '005050726f6265203100000000000a2b';

const packet = (payload) => Buffer.from(`cd05${payload}`, 'hex');
const decode = (payload, source = { address: ADDRESS, localName: 'CQ60' }) => decodeAdvertisement(packet(payload), source);

describe('real CQ60 probe packets', () => {
  it('reads every temperature sensor', () => {
    expect(decode(REAL_TEMPERATURE)).toEqual({
      type: 'temperature',
      ambientC: 29.2,
      foodC: 29.9,
      tipsC: [30.9, 30.2, 29.9, 30.4],
    });
  });

  it('reads the battery', () => {
    expect(decode(REAL_STATUS)).toEqual({ type: 'status', battery: 100 });
  });

  it('reads the probe name', () => {
    expect(decode(REAL_NAME)).toEqual({ type: 'name', name: 'Probe 1' });
  });

  it('works on macOS, where the real address is hidden', () => {
    expect(decode(REAL_STATUS, { address: '', localName: 'CQ60' })).toEqual({ type: 'status', battery: 100 });
    expect(decode(REAL_STATUS, { address: 'unknown', localName: null })).toEqual({ type: 'status', battery: 100 });
  });
});

describe('older firmware layouts', () => {
  it('reads protocol 4, with battery inside the temperature packet', () => {
    expect(decode('0140551efa00580290019a01a401fa00')).toEqual({
      type: 'temperature', ambientC: 25, foodC: 60, tipsC: [40, 41, 42], battery: 85,
    });
  });

  it('reads protocol 3', () => {
    expect(decode('0130c91465ca079a5a212602dc00dc00')).toEqual({
      type: 'temperature', ambientC: 22, foodC: 55, tipsC: [], battery: 90,
    });
  });
});

describe('things that are not probe readings', () => {
  it('reports a sensor with no reading as null, not as 3276.7 degrees', () => {
    const data = encodeTemperature({ ambientC: 180, foodC: null, tipsC: [null, 20, 21, 22] });
    expect(decodeAdvertisement(data)).toMatchObject({ foodC: null, tipsC: [null, 20, 21, 22] });
  });

  it('ignores the Smart Hub, which has a longer payload', () => {
    expect(decode(REAL_TEMPERATURE + '00'.repeat(6))).toBeNull();
  });

  it('ignores an Inkbird thermometer whose reading looks like the ChefIQ id', () => {
    expect(decodeAdvertisement(packet('101a0003b94008'), { address: '49:42:08:00:3f:7c', localName: 'sps' })).toBeNull();
  });

  it('ignores other companies, truncated packets and unknown protocols', () => {
    expect(decodeAdvertisement(Buffer.from(`4c00${REAL_TEMPERATURE}`, 'hex'))).toBeNull();
    expect(decode(REAL_TEMPERATURE.slice(0, 20))).toBeNull();
    expect(decode(`0190${REAL_TEMPERATURE.slice(4)}`)).toBeNull();
    expect(decodeAdvertisement(Buffer.alloc(0))).toBeNull();
    expect(decodeAdvertisement(undefined)).toBeNull();
  });

  it('ignores a status packet carrying some other device’s address', () => {
    expect(decode(REAL_STATUS, { address: '00:11:22:33:44:55' })).toBeNull();
  });

  it('ignores implausible temperatures', () => {
    expect(decodeAdvertisement(encodeTemperature({ ambientC: 700, foodC: 20, tipsC: [20, 20, 20, 20] }))).toBeNull();
  });
});

describe('encoding used by the demo probes', () => {
  it('round-trips', () => {
    const reading = { ambientC: 204.4, foodC: -2.5, tipsC: [10.1, 20.2, 30.3, null] };
    expect(decodeAdvertisement(encodeTemperature(reading))).toEqual({ type: 'temperature', ...reading });
    expect(decodeAdvertisement(encodeName('Probe 4'))).toEqual({ type: 'name', name: 'Probe 4' });
    expect(decodeAdvertisement(encodeStatus({ address: ADDRESS, battery: 18 }), { address: ADDRESS })).toEqual({ type: 'status', battery: 18 });
  });
});
