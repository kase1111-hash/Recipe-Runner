// Turns raw probe readings into what the cook needs to know: how far along,
// how long to go, whether it's done, and whether something looks wrong.
//
// All times are on the server's clock, all temperatures Celsius.

import type { PlannedProbe, ProbeDevice, ProbeResult, ProbeSample, TemperatureUnit } from '../types';
import { getFoodProfile } from './probeFoods';
import { MAX_FOOD_C } from './probePlanner';
import { formatTemp } from './temperature';

const MINUTE = 60_000;

/** No reading for this long means we've lost touch with the probe */
export const LOST_AFTER_MS = MINUTE;
const LOW_BATTERY = 20;

export type ProbePhase =
  | 'waiting'   // Not in the food yet, as far as we can tell
  | 'working'   // On its way to the target
  | 'close'     // Nearly there: stay in the kitchen
  | 'ready'     // Reached it
  | 'over'      // Well past it and still being heated
  | 'resting';  // Reached it and off the heat

export type NoticeKind =
  | 'lost'
  | 'battery-low'
  | 'too-hot'
  | 'not-in-food'
  | 'not-heating'
  | 'stall'
  | 'oven-low'
  | 'oven-high'
  | 'fell-short';

export interface ProbeNotice {
  kind: NoticeKind;
  /** 'info' is reassurance or advice; 'warning' needs doing something about */
  level: 'info' | 'warning';
}

export interface ProbeStatus {
  phase: ProbePhase;
  connected: boolean;
  /** Tapped "It's in", or we saw the food warming up */
  isIn: boolean;
  currentC: number | null;
  ambientC: number | null;
  peakC: number | null;
  progress: number;             // 0-100
  etaMinutes: number | null;
  reachedAt: number | null;
  minutesToTarget: number | null;
  /** Has been at or above the food's safe temperature; null if it has none */
  safe: boolean | null;
  notices: ProbeNotice[];
  samples: ProbeSample[];       // Since this task began, for the chart
}

/** When a task reached its goal, remembered because the readings that showed it don't last */
export interface Reached {
  at: number;
  goalC: number;
  minutes: number | null;
}

export interface AnalysisInput {
  now: number;
  /** When this task began: the step was opened, or "It's in" was tapped. null = not yet */
  since: number | null;
  /** The user tapped "It's in" */
  confirmed: boolean;
  /** Already seen in the food earlier in this task */
  wasIn?: boolean;
  /** Whether warming up is enough to tell the probe is in. Not when it may still be in other food. */
  autoDetect?: boolean;
  reached?: Reached | null;
}

/** The temperature the alarm waits for */
export function goalOf(task: PlannedProbe): number {
  return task.direction === 'rise' ? task.pullC : task.targetC;
}

function samplesSince(device: ProbeDevice, since: number): ProbeSample[] {
  const samples = device.history.filter(([t]) => t >= since);
  const { reading } = device;
  const lastT = samples.length > 0 ? samples[samples.length - 1][0] : -Infinity;
  if (reading && reading.t >= since && reading.t > lastT) {
    samples.push([reading.t, reading.foodC, reading.ambientC]);
  }
  return samples;
}

type FoodPoint = { t: number; c: number; air: number | null };

function foodPoints(samples: ProbeSample[]): FoodPoint[] {
  return samples.flatMap(([t, c, air]) => (c === null ? [] : [{ t, c, air }]));
}

/** Degrees per minute, by least squares */
function slope(points: FoodPoint[]): number | null {
  if (points.length < 5) return null;
  const t0 = points[0].t;
  const xs = points.map(({ t }) => (t - t0) / MINUTE);
  const meanX = xs.reduce((sum, x) => sum + x, 0) / xs.length;
  const meanC = points.reduce((sum, { c }) => sum + c, 0) / points.length;
  let top = 0;
  let bottom = 0;
  points.forEach(({ c }, i) => {
    top += (xs[i] - meanX) * (c - meanC);
    bottom += (xs[i] - meanX) ** 2;
  });
  return bottom > 0 ? top / bottom : null;
}

function averageAmbient(samples: ProbeSample[], from: number): number | null {
  const values = samples.flatMap(([t, , ambient]) => (t >= from && ambient !== null ? [ambient] : []));
  return values.length > 0 ? values.reduce((sum, c) => sum + c, 0) / values.length : null;
}

/** Recent speed. Slow cooks need a longer look before the trend shows. */
function recentSlope(points: FoodPoint[], now: number): number | null {
  const within = (minutes: number) => points.filter(({ t }) => t >= now - minutes * MINUTE);
  const recent = within(5);
  if (recent.length === 0 || recent[recent.length - 1].t - recent[0].t < 1.5 * MINUTE) return null;
  const change = Math.abs(recent[recent.length - 1].c - recent[0].c);
  return slope(change < 2 ? within(15) : recent);
}

const ROOM_C = 21;

/**
 * Minutes until `targetC`. Food heats (and cools) more slowly the closer it
 * gets to the temperature around it, so a straight line would be too hopeful.
 */
function minutesUntil(currentC: number, targetC: number, perMinute: number, aroundC: number | null): number | null {
  const rising = targetC > currentC;
  if (rising ? perMinute < 0.02 : perMinute > -0.02) return null;
  const linear = (targetC - currentC) / perMinute;
  const around = rising ? aroundC : ROOM_C;
  let minutes = linear;
  if (around !== null && (rising ? around > targetC + 10 : around < targetC - 4)) {
    const rate = perMinute / (around - currentC);
    minutes = Math.log((around - currentC) / (around - targetC)) / rate;
  }
  return Number.isFinite(minutes) && minutes < 24 * 60 ? Math.max(0, minutes) : null;
}

const NOTHING: ProbeStatus = {
  phase: 'waiting', connected: false, isIn: false, currentC: null, ambientC: null, peakC: null, progress: 0,
  etaMinutes: null, reachedAt: null, minutesToTarget: null, safe: null, notices: [], samples: [],
};

interface Watch {
  points: FoodPoint[];          // Since the probe went into this piece of food
  isIn: boolean;
  /** When it went in, or when this watch began if we can't tell */
  inSince: number;
  /** Has been short of the goal, so getting there means something */
  armed: boolean;
  reachedAt: number | null;
  peakC: number | null;
}

/** Below its goal again and in hot air: moved to a colder spot, or in the next batch */
function backOnTheHeat({ c, air }: FoodPoint, goalC: number): boolean {
  return c <= goalC - 5 && air !== null && air >= 40 && air >= c + 10;
}

/**
 * Goes through the readings in order and says where things stand. Works from
 * the whole record each time, so a reload or a gap in the connection can't
 * lose anything but the detail.
 */
function follow(
  points: FoodPoint[],
  task: PlannedProbe,
  { since, confirmed, wasIn = false, autoDetect = true, reached = null }: AnalysisInput & { since: number }
): Watch {
  const rising = task.direction === 'rise';
  const goalC = goalOf(task);
  const passed = ({ c }: FoodPoint) => (rising ? c >= goalC : c <= goalC);
  // A new target needs reaching again
  const known = reached !== null && Math.abs(reached.goalC - goalC) < 0.05 ? reached : null;
  const told = confirmed || wasIn;

  let first = 0;
  let coldest = points[0];
  let isIn = told;
  let armed = known !== null;
  let reachedAt: number | null = null;
  let peakC: number | null = null;
  let restarted = false;
  let halfMinuteAgo = 0;

  for (let i = 0; i < points.length; i++) {
    const point = points[i];
    const previous = i > first ? points[i - 1] : null;

    if (known && !restarted && reachedAt === null) {
      if (point.t < known.at) {
        if (point.c < coldest.c) coldest = point;
        continue;
      }
      isIn = true;
      reachedAt = known.at;
      peakC = goalC;
    }

    if (rising && reachedAt !== null && previous && backOnTheHeat(point, goalC) && backOnTheHeat(previous, goalC)) {
      restarted = true;
      first = i - 1;
      coldest = previous;
      armed = true;
      reachedAt = null;
      peakC = null;
    }

    // The coldest point marks where the food started warming: before it, the
    // probe was still cooling down from the room (or the last thing it was in)
    if (reachedAt === null && point.c < coldest.c) coldest = point;
    const warmedUp = rising && autoDetect && point.c - coldest.c >= 4 && point.air !== null && point.air > coldest.c + 10;
    if (warmedUp) isIn = true;

    // Only count reaching the target from the other side of it. A probe still
    // hot from earlier would otherwise ring at once. Food that is nearly there
    // when the probe goes in counts too, unless the reading is moving away.
    if (!armed) {
      while (points[halfMinuteAgo].t < point.t - 0.5 * MINUTE) halfMinuteAgo++;
      const change = point.c - points[halfMinuteAgo].c;
      const movingAway = rising ? change <= -0.5 : change >= 0.5;
      const settledIn = told && i > 0 && point.t - (confirmed ? since : points[0].t) >= 1.5 * MINUTE && !movingAway;
      armed = (rising ? point.c <= goalC - 2 : point.c >= goalC + 2) || settledIn || warmedUp;
    }
    if (!armed || !previous) continue;

    // Two readings in a row, so one bad one can't ring the alarm or call food safe
    if (reachedAt === null && isIn && passed(point) && passed(previous)) reachedAt = point.t;
    peakC = Math.max(peakC ?? -Infinity, Math.min(point.c, previous.c));
  }

  return {
    points: points.slice(first),
    isIn,
    inSince: confirmed && !restarted ? since : coldest.t,
    armed,
    reachedAt,
    peakC,
  };
}

export function analyseProbe(task: PlannedProbe, device: ProbeDevice | null, input: AnalysisInput): ProbeStatus {
  const { now, since, confirmed } = input;
  const goalC = goalOf(task);
  const rising = task.direction === 'rise';

  const reading = device?.reading ?? null;
  const connected = reading !== null && now - reading.t < LOST_AFTER_MS;
  const latestC = reading?.foodC ?? null;
  const ambientC = reading?.ambientC ?? null;
  const notices: ProbeNotice[] = [];
  const warn = (kind: NoticeKind) => notices.push({ kind, level: 'warning' });
  const inform = (kind: NoticeKind) => notices.push({ kind, level: 'info' });

  if (connected && device && device.battery !== null && device.battery < LOW_BATTERY) warn('battery-low');
  if (connected && Math.max(latestC ?? 0, ...reading.tipsC.map((tip) => tip ?? 0)) > MAX_FOOD_C + 0.5) warn('too-hot');

  const idle: ProbeStatus = { ...NOTHING, connected, currentC: latestC, ambientC, notices };
  if (since === null) return idle;

  const samples = device ? samplesSince(device, since) : [];
  const allPoints = foodPoints(samples);
  if (allPoints.length === 0) {
    // Nothing heard since: only what was already known still stands
    const { reached = null, wasIn = false } = input;
    if (reached && Math.abs(reached.goalC - goalC) < 0.05) {
      return { ...idle, phase: 'ready', isIn: true, progress: 100, reachedAt: reached.at, minutesToTarget: reached.minutes, samples };
    }
    const isIn = confirmed || wasIn;
    if (isIn && now - since > LOST_AFTER_MS) warn('lost');
    return { ...idle, isIn, samples };
  }

  const { points, isIn, inSince, armed, reachedAt, peakC } = follow(allPoints, task, { ...input, since });
  const currentC = points[points.length - 1].c;
  const minutesIn = isIn ? (now - inSince) / MINUTE : 0;

  // Out of the oven the air sensor needs minutes to cool below the food, so a
  // steep drop counts too
  const hottestAir = Math.max(...samples.filter(([t]) => t >= now - 15 * MINUTE).map(([, , air]) => air ?? 0), 0);
  const offTheHeat =
    rising && ambientC !== null && (ambientC < Math.max(currentC, 40) || (hottestAir >= 120 && ambientC < hottestAir * 0.6));
  const perMinute = recentSlope(points, now);

  const temperatures = points.map(({ c }) => c);
  const startC = rising ? Math.min(...temperatures) : Math.max(...temperatures);
  const journey = goalC - startC;
  const progress =
    reachedAt !== null ? 100 : !isIn || journey === 0 ? 0 : Math.min(99, Math.max(0, ((currentC - startC) / journey) * 100));

  const around = averageAmbient(samples, now - 5 * MINUTE);
  const etaMinutes =
    !connected || !isIn || reachedAt !== null
      ? null
      : armed && (rising ? currentC >= goalC : currentC <= goalC)
        ? 0 // There, waiting for a second reading to confirm it
        : progress >= 8 && perMinute !== null
          ? minutesUntil(currentC, goalC, perMinute, around)
          : null;

  let phase: ProbePhase = 'waiting';
  if (reachedAt !== null) {
    if (offTheHeat) phase = 'resting';
    else if (rising && currentC >= task.targetC + 4) phase = 'over';
    else phase = 'ready';
  } else if (isIn) {
    const nearby = Math.abs(goalC - currentC) <= 5 && progress >= 50;
    phase = nearby || (etaMinutes !== null && etaMinutes <= 5) ? 'close' : 'working';
  }

  // Once it's done the probe goes back in the hub, and that's no loss
  const finished = reachedAt !== null && (!rising || (peakC !== null && peakC >= task.targetC - 0.3));
  if (isIn && !connected && !finished) warn('lost');

  if (connected && isIn && rising) {
    const profile = getFoodProfile(task.profile);
    const cooking = reachedAt === null && !offTheHeat;

    if (cooking && profile.family !== 'liquid' && minutesIn >= 3 && ambientC !== null && ambientC >= 70 && ambientC - currentC < 10) {
      warn('not-in-food');
    }
    if (reachedAt === null && minutesIn >= 15 && perMinute !== null && perMinute < 0.06) {
      const stalled = profile.key === 'low-and-slow' && currentC >= 60 && currentC <= 85 && (ambientC ?? 0) > currentC + 15;
      if (stalled) inform('stall');
      else if (currentC < goalC) warn('not-heating');
    }
    if (cooking && task.ovenC !== null && around !== null) {
      // Cold food cools the air next to it, so allow more time and room on the low side
      if (minutesIn >= 15 && around - task.ovenC >= 14) warn('oven-high');
      else if (minutesIn >= 20 && task.ovenC - around >= 28) warn('oven-low');
    }
    if (phase === 'resting' && peakC !== null && peakC < task.targetC - 0.3 && currentC <= peakC - 1) {
      warn('fell-short');
    }
  }

  return {
    phase,
    connected,
    isIn,
    currentC: latestC ?? currentC,
    ambientC,
    peakC,
    progress,
    etaMinutes,
    reachedAt,
    minutesToTarget:
      reachedAt === null ? null : reachedAt === input.reached?.at ? input.reached.minutes : Math.round((reachedAt - inSince) / MINUTE),
    safe: task.safeC === null ? null : peakC !== null && peakC >= task.safeC - 0.05,
    notices,
    samples,
  };
}

/** What a notice means and what to do about it */
export function noticeText(notice: ProbeNotice, task: PlannedProbe, status: ProbeStatus, unit: TemperatureUnit): string {
  const probe = `Probe ${task.slot}`;
  const air = formatTemp(status.ambientC, unit);
  const oven = formatTemp(task.ovenC, unit);
  switch (notice.kind) {
    case 'lost':
      return `Lost contact with ${probe}. Last reading ${formatTemp(status.currentC, unit)}. Check the food by hand, and bring the computer or hub closer.`;
    case 'battery-low':
      return `${probe} is low on battery. About 10 minutes in the hub gives it around 2 hours.`;
    case 'too-hot':
      return `The metal part of ${probe} is above its ${formatTemp(MAX_FOOD_C, unit)} limit. Push it in up to the line, or take it out.`;
    case 'not-in-food':
      return `${probe} reads almost the same as the air around it. Check that it is in the food, up to the line.`;
    case 'not-heating':
      return `The food has stopped warming up. Check that the heat is still on.`;
    case 'stall':
      return 'This is the stall: big cuts often sit at one temperature for hours. Wait it out, or wrap the meat to speed it up.';
    case 'oven-high':
      return `The air by the food is ${air}, but the recipe says ${oven}. The oven may run hot, so consider turning it down.`;
    case 'oven-low':
      return `The air by the food is ${air}, but the recipe says ${oven}. The oven may run cool, or the door has been open.`;
    case 'fell-short':
      return `It peaked at ${formatTemp(status.peakC, unit)}, short of ${formatTemp(task.targetC, unit)}. Put it back on the heat for a few minutes.`;
  }
}

/** "about 25 min", "about 1 h 40 min": rounded so it doesn't look more exact than it is */
export function formatEta(minutes: number): string {
  if (minutes < 1) return 'under a minute';
  const step = minutes < 10 ? 1 : 5;
  const rounded = Math.round(minutes / step) * step;
  if (rounded < 60) return `about ${rounded} min`;
  const hours = Math.floor(rounded / 60);
  const rest = rounded % 60;
  return rest === 0 ? `about ${hours} h` : `about ${hours} h ${rest} min`;
}

export interface WatchedProbe {
  task: PlannedProbe;
  status: ProbeStatus;
}

/**
 * Other spots in the same piece of food that aren't there yet. A bird isn't
 * done when the thigh is but the breast isn't. (Separate pieces each finish on
 * their own, so they never hold each other up.)
 */
export function stillWaitingFor(probe: WatchedProbe, all: WatchedProbe[]): WatchedProbe[] {
  if (probe.task.role === 'piece' || probe.task.role === 'custom') return [];
  return all.filter(
    ({ task, status }) =>
      task.id !== probe.task.id &&
      task.group === probe.task.group &&
      task.doneStep === probe.task.doneStep &&
      task.direction === probe.task.direction &&
      task.role !== 'piece' &&
      status.isIn &&
      status.reachedAt === null
  );
}

/** What to keep in the cooking history. Probes that never went in are left out. */
export function probeResults(watched: WatchedProbe[]): ProbeResult[] {
  return watched.flatMap(({ task, status }) =>
    status.isIn && status.peakC !== null && task.direction === 'rise'
      ? [{
          food: task.food,
          spot: task.spot,
          target_c: task.targetC,
          peak_c: status.peakC,
          minutes: status.minutesToTarget,
        }]
      : []
  );
}
