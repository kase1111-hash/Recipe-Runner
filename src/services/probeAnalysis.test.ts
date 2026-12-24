import { describe, expect, it } from 'vitest';
import type { PlannedProbe, ProbeDevice, ProbeSample } from '../types';
import { analyseProbe, formatEta, noticeText, probeResults, stillWaitingFor, type AnalysisInput } from './probeAnalysis';

const START = 1_700_000_000_000;
const MINUTE = 60_000;

const chicken: PlannedProbe = {
  id: 'a', food: 'whole chicken', profile: 'whole-bird', spot: 'thigh', targetC: 74, pullC: 74, direction: 'rise',
  safeC: 73.9, insertStep: 0, doneStep: 0, restStep: 1, ovenC: 200, role: 'main', group: 'poultry', suggested: false,
  slot: 1, reusedAfter: null, busyUntil: 1,
};
const milk: PlannedProbe = {
  ...chicken, id: 'm', food: 'milk', profile: 'liquid', targetC: 43, pullC: 43, direction: 'fall', safeC: null, ovenC: null, restStep: null, group: 'milk',
};

/** One sample every 10 s, as the server keeps them */
function record(minutes: number, food: (minute: number) => number | null, ambient: (minute: number) => number | null = () => 200): ProbeSample[] {
  return Array.from({ length: Math.floor(minutes * 6) + 1 }, (_, i) => [START + i * 10_000, food(i / 6), ambient(i / 6)]);
}

function device(history: ProbeSample[], rest: Partial<ProbeDevice> = {}): ProbeDevice {
  const [t, foodC, ambientC] = history[history.length - 1];
  return {
    id: 'x', name: 'Probe 1', slot: 1, battery: 90, rssi: -60, lastSeen: t,
    reading: { t, foodC, ambientC, tipsC: [foodC, foodC, foodC, foodC] }, history, ...rest,
  };
}

type Extra = Partial<ProbeDevice> & Partial<AnalysisInput> & { later?: number };
function analyse(task: PlannedProbe, history: ProbeSample[], { confirmed = true, later = 0, reached, wasIn, autoDetect, ...rest }: Extra = {}) {
  return analyseProbe(task, device(history, rest), {
    now: history[history.length - 1][0] + later, since: START, confirmed, reached, wasIn, autoDetect,
  });
}
const kinds = (status: { notices: { kind: string }[] }) => status.notices.map((notice) => notice.kind);

describe('analyseProbe', () => {
  it('waits when there is no probe, or its step has not come yet', () => {
    expect(analyseProbe(chicken, null, { now: START, since: START, confirmed: true })).toMatchObject({ phase: 'waiting', connected: false });
    const early = analyseProbe(chicken, device(record(5, () => 90)), { now: START + 5 * MINUTE, since: null, confirmed: false });
    expect(early).toMatchObject({ phase: 'waiting', connected: true, currentC: 90, reachedAt: null });
  });

  it('estimates the time left from how the food is heating', () => {
    // Heating towards a 200° oven: 5° at first, 74° after about 100 minutes
    const rate = Math.log(195 / 126) / 100;
    const heating = (minute: number) => 200 - 195 * Math.exp(-rate * minute);
    const status = analyse(chicken, record(40, heating));
    expect(status.phase).toBe('working');
    expect(status.etaMinutes).toBeGreaterThan(57);
    expect(status.etaMinutes).toBeLessThan(63);
    expect(analyse(chicken, record(96, heating)).phase).toBe('close');
  });

  it('gives no estimate before there is enough to go on', () => {
    expect(analyse(chicken, record(1, (minute) => 5 + minute)).etaMinutes).toBeNull();
    expect(analyse(chicken, record(10, () => 5)).etaMinutes).toBeNull();
  });

  it('is ready at the target, but not on one stray reading', () => {
    const steady = (minute: number) => 5 + minute;
    expect(analyse(chicken, record(68, steady)).reachedAt).toBeNull();
    const done = analyse(chicken, record(70, steady));
    expect(done).toMatchObject({ phase: 'ready', progress: 100, minutesToTarget: 69, safe: true });

    const spike = record(30, (minute) => (minute === 20 ? 95 : 5 + minute));
    expect(analyse(chicken, spike).reachedAt).toBeNull();
  });

  it('does not ring for a probe still hot from the last thing it was in', () => {
    const history = record(4, (minute) => Math.max(8, 85 - minute * 40), () => 30);
    expect(analyse(chicken, history)).toMatchObject({ reachedAt: null, safe: false });
    expect(analyse(chicken, record(4, () => 85), { confirmed: false }).reachedAt).toBeNull();
  });

  it('accepts food that is already done when the probe goes in', () => {
    expect(analyse(chicken, record(3, (minute) => Math.min(80, 72.5 + minute * 30))).phase).toBe('over');
    expect(analyse(chicken, record(1, () => 80)).reachedAt).toBeNull();
    expect(analyse(chicken, record(3, () => 76)).phase).toBe('ready');
  });

  it('notices by itself that the probe is in', () => {
    const warming = record(10, (minute) => (minute < 2 ? 21 - minute * 8 : 5 + (minute - 2)));
    expect(analyse(chicken, warming, { confirmed: false })).toMatchObject({ isIn: true, phase: 'working' });
    // On the counter: no change, so not in
    expect(analyse(chicken, record(10, () => 21, () => 21), { confirmed: false })).toMatchObject({ isIn: false, phase: 'waiting' });
  });

  it('follows the rest: peak temperature, and whether it was enough', () => {
    const early = { ...chicken, pullC: 71 };
    const out = (minute: number) => (minute > 67 ? 35 : 200);
    const climbs = (peak: number) => (minute: number) =>
      minute <= 67 ? 5 + minute : minute <= 72 ? 72 + ((peak - 72) * (minute - 67)) / 5 : peak - (minute - 72) * 0.5;

    const good = analyse(early, record(80, climbs(75), out));
    expect(good).toMatchObject({ phase: 'resting', peakC: expect.closeTo(75, 0), safe: true, notices: [] });

    const short = analyse(early, record(80, climbs(73), out));
    expect(short).toMatchObject({ phase: 'resting', safe: false });
    expect(kinds(short)).toEqual(['fell-short']);
    expect(noticeText(short.notices[0], early, short, 'F')).toContain('peaked at 163°F, short of 165°F');
  });

  it('says when food has gone well past its target', () => {
    expect(analyse(chicken, record(75, (minute) => 5 + minute)).phase).toBe('over');
  });

  it('knows food is resting while the air sensor is still cooling down', () => {
    const food = (minute: number) => Math.min(80, 5 + minute);
    const justOut = record(76, food, (minute) => (minute < 75 ? 215 : 110));
    expect(analyse(chicken, justOut).phase).toBe('resting');
    const doorOpened = record(76, food, (minute) => (minute < 75 ? 215 : 150));
    expect(analyse(chicken, doorOpened).phase).toBe('over');
  });

  it('counts down to zero at the target, until a second reading confirms it', () => {
    const history = record(69, (minute) => 5 + minute);
    expect(analyse(chicken, history)).toMatchObject({ phase: 'close', reachedAt: null, etaMinutes: 0 });
  });

  it('waits for something to cool, once told the probe is in', () => {
    const cooling = (minute: number) => 21 + 61 * Math.exp(-0.03 * minute);
    const status = analyse(milk, record(20, cooling, () => 40));
    expect(status).toMatchObject({ phase: 'working', reachedAt: null });
    expect(status.etaMinutes).toBeGreaterThan(12);
    expect(status.etaMinutes).toBeLessThan(16);
    expect(analyse(milk, record(40, cooling, () => 40)).phase).toBe('ready');
    expect(analyse(milk, record(40, cooling, () => 40), { confirmed: false }).reachedAt).toBeNull();
  });

  it('warns when the probe goes quiet, runs low or gets too hot', () => {
    const history = record(20, (minute) => 5 + minute);
    const lost = analyse(chicken, history, { later: 2 * MINUTE });
    expect(lost).toMatchObject({ connected: false, etaMinutes: null, currentC: 25 });
    expect(kinds(lost)).toEqual(['lost']);
    expect(kinds(analyse(chicken, history, { battery: 12 }))).toEqual(['battery-low']);
    const hot = analyse(chicken, history, { reading: { t: START + 20 * MINUTE, foodC: 25, ambientC: 200, tipsC: [25, 40, 80, 104] } });
    expect(kinds(hot)).toEqual(['too-hot']);
  });

  it('warns when the oven is not at its setting', () => {
    const at = (ambient: number, minutes = 25) => kinds(analyse(chicken, record(minutes, (minute) => 5 + minute, () => ambient)));
    expect(at(200)).toEqual([]);
    expect(at(220)).toEqual(['oven-high']);
    expect(at(185)).toEqual([]);
    expect(at(165)).toEqual(['oven-low']);
    // Still coming up to temperature
    expect(at(165, 10)).toEqual([]);
  });

  it('warns when the probe looks like it is not in the food', () => {
    expect(kinds(analyse(chicken, record(5, (minute) => 20 + minute * 10, (minute) => 25 + minute * 10)))).toEqual(['not-in-food']);
  });

  it('tells a stall from an oven that has gone out', () => {
    const brisket = { ...chicken, profile: 'low-and-slow', targetC: 95, pullC: 95, ovenC: 107 };
    const stalling = record(120, (minute) => Math.min(68, 5 + minute), () => 107);
    expect(kinds(analyse(brisket, stalling))).toEqual(['stall']);
    expect(kinds(analyse(chicken, record(60, (minute) => Math.min(40, 5 + minute), () => 45)))).toContain('not-heating');
  });

});

describe('when the probe moves on', () => {
  const chop = { ...chicken, food: 'pork chop', profile: 'pork-pieces', targetC: 62.8, pullC: 62.8, safeC: 62.8, ovenC: null };
  const pan = () => 150;
  // Warms up, touches the pan for a minute, then goes back in the middle at 30°C
  const touched = (minute: number) => (minute < 5 ? 5 + minute * 3 : minute < 6 ? 78 : 30 + (minute - 6) * 2);

  it('does not call food safe because the tip touched the pan', () => {
    expect(analyse(chop, record(5.5, touched, pan)).phase).toBe('over');
    const moved = analyse(chop, record(9, touched, pan));
    expect(moved).toMatchObject({ phase: 'working', reachedAt: null, safe: false, isIn: true });
    const done = analyse(chop, record(23, touched, pan));
    expect(done).toMatchObject({ phase: 'ready', safe: true });
    expect(done.reachedAt).toBeGreaterThan(START + 22 * MINUTE);
    expect(done.minutesToTarget).toBe(17);
  });

  it('watches the next batch, but not a probe that is cooling on the counter', () => {
    const first = (minute: number) => Math.min(66, 5 + minute * 5);
    const out = (minute: number) => (minute < 15 ? 150 : 24);
    const putDown = analyse(chop, record(30, (minute) => (minute < 15 ? first(minute) : Math.max(24, 66 - (minute - 15) * 20)), out));
    expect(putDown.reachedAt).not.toBeNull();
    const second = (minute: number) => (minute < 15 ? first(minute) : minute < 18 ? 24 : 8 + (minute - 18) * 3);
    const again = analyse(chop, record(25, second, (minute) => (minute < 15 || minute >= 18 ? 150 : 24)));
    expect(again).toMatchObject({ phase: 'working', reachedAt: null });
  });

  it('rings for food that was nearly done when the probe went in', () => {
    const nearly = record(4, (minute) => 62 + minute * 2, () => 65);
    expect(analyse(chop, nearly)).toMatchObject({ reachedAt: expect.any(Number) });
    // Seen in the food without a tap, once it warms up
    expect(analyse(chop, record(4, (minute) => 62 + minute * 2, pan), { confirmed: false }).reachedAt).not.toBeNull();
  });

  it('never rings for a probe that is not in food', () => {
    const washed = record(3, (minute) => (minute < 1 ? 21 : 52), () => 23);
    expect(analyse({ ...milk, direction: 'rise' }, washed, { confirmed: false })).toMatchObject({ isIn: false, reachedAt: null });
    const chickenWarming = record(40, (minute) => 5 + minute);
    expect(analyse({ ...milk, direction: 'rise' }, chickenWarming, { confirmed: false, autoDetect: false })).toMatchObject({ isIn: false, reachedAt: null });
  });

  it('remembers what was reached after the readings have been thinned out', () => {
    // Above the target for one minute, of which the server later keeps one reading
    const thinned = record(90, (minute) => (minute < 40 ? 45 + minute : 84 - (minute - 40)), () => 30).filter((_, i) => i % 9 === 0);
    const heating = { ...milk, direction: 'rise' as const, targetC: 83.8, pullC: 83.8 };
    expect(analyse(heating, thinned).reachedAt).toBeNull();
    const reached = { at: START + 39 * MINUTE, goalC: 83.8, minutes: 39 };
    expect(analyse(heating, thinned, { reached })).toMatchObject({ reachedAt: reached.at, minutesToTarget: 39 });
    expect(analyseProbe(heating, null, { now: START, since: START, confirmed: true, reached })).toMatchObject({ reachedAt: reached.at });
    // ...but a higher target has to be reached first
    expect(analyse({ ...heating, targetC: 90, pullC: 90 }, thinned, { reached }).reachedAt).toBeNull();
  });

  it('does not miss a probe that is back in the hub when the food is done', () => {
    const history = record(75, (minute) => 5 + minute);
    expect(kinds(analyse(chicken, history, { later: 5 * MINUTE }))).toEqual([]);
    expect(kinds(analyse(chicken, record(40, (minute) => 5 + minute), { later: 5 * MINUTE }))).toEqual(['lost']);
  });
});

describe('several probes in one food', () => {
  const at = (task: PlannedProbe, minutes: number) => ({ task, status: analyse(task, record(minutes, (minute) => 5 + minute)) });
  const breast = { ...chicken, id: 'b', role: 'spot' as const, spot: 'breast', slot: 2 as const };

  it('is not done until every spot is', () => {
    const thighDone = at(chicken, 70);
    const breastNotYet = at(breast, 60);
    expect(stillWaitingFor(thighDone, [thighDone, breastNotYet])).toEqual([breastNotYet]);
    expect(stillWaitingFor(thighDone, [thighDone, at(breast, 70)])).toEqual([]);
  });

  it('lets separate pieces finish on their own', () => {
    const done = at({ ...chicken, role: 'piece' }, 70);
    expect(stillWaitingFor(done, [done, at(breast, 60)])).toEqual([]);
  });

  it('keeps results for the history', () => {
    const waiting = { task: breast, status: analyseProbe(breast, null, { now: START, since: START, confirmed: false }) };
    expect(probeResults([at(chicken, 72), waiting])).toEqual([
      { food: 'whole chicken', spot: 'thigh', target_c: 74, peak_c: expect.closeTo(77, 0), minutes: 69 },
    ]);
  });
});

describe('formatEta', () => {
  it('rounds to what the estimate can support', () => {
    expect(formatEta(0.4)).toBe('under a minute');
    expect(formatEta(4.4)).toBe('about 4 min');
    expect(formatEta(43)).toBe('about 45 min');
    expect(formatEta(59)).toBe('about 1 h');
    expect(formatEta(98)).toBe('about 1 h 40 min');
  });
});
