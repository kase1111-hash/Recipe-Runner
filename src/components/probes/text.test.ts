import { describe, expect, it } from 'vitest';
import type { ProbeFeed } from '../../contexts';
import type { ProbeDevice } from '../../types';
import { connectionOf } from './text';

const feed: ProbeFeed = { source: 'bluetooth', status: 'scanning', message: null, hub: null };
const probe: ProbeDevice = {
  id: 'a', name: 'Probe 1', slot: 1, battery: 90, rssi: null, lastSeen: 0, history: [],
  reading: { t: 0, foodC: 20, ambientC: 20, tipsC: [] },
};

describe('connectionOf', () => {
  it('explains a problem with the hub, unless the probe is heard anyway', () => {
    const offline: ProbeFeed = { ...feed, hub: { status: 'offline', message: 'The hub did not answer.' } };
    expect(connectionOf(null, offline, 0)).toEqual({ ok: false, text: 'The hub did not answer.' });
    expect(connectionOf(probe, offline, 90_000).text).toBe('The hub did not answer.');
    expect(connectionOf(probe, offline, 30_000)).toEqual({ ok: true, text: 'Connected, battery 90%' });
    expect(connectionOf(null, { ...feed, hub: { status: 'connected', message: null } }, 0).text).toMatch(/Take it out of the hub/);
  });
});
