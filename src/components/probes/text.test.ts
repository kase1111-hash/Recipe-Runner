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

  it('says what to do when the hub stops hearing a probe', () => {
    const connected: ProbeFeed = { ...feed, hub: { status: 'connected', message: null } };
    expect(connectionOf(probe, connected, 90_000)).toEqual({ ok: false, text: expect.stringMatching(/register the probe with the hub again/) });
    expect(connectionOf(probe, feed, 90_000).text).toMatch(/Take it out of the hub/);
  });
});
