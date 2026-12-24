// Follows what happens on the kitchen scale, so that weighing needs no taps:
// put a bowl on, pour, and go on with the next ingredient. The bowl, a second
// bowl, a bowl that comes back and a spoonful taken out are all told apart by
// how the weight changes.

import type { WeighTarget } from './ingredientWeights';

export interface ScaleReading {
  grams: number;
  /** The weight has stayed the same for a moment */
  steady: boolean;
  /** On the server's clock */
  t: number;
}

export interface Weighed {
  grams: number;
  target: number;
}

interface Lifted {
  base: number;
  zero: number;
  total: number;
  current: string | null;
  carry: number;
  done: Record<string, Weighed>;
}

export interface Weighing {
  recipeId: string;
  targets: WeighTarget[];
  /** The ones to ask for, in this order */
  queue: string[];
  done: Record<string, Weighed>;
  skipped: string[];
  current: string | null;
  /** How much of the current ingredient was already poured in an earlier bowl */
  carry: number;

  /** What the scale shows with nothing on it; null until that is known */
  surface: number | null;
  /** What it showed with the empty bowl; null: nothing on it */
  base: number | null;
  /** What it showed when the current ingredient's turn came */
  zero: number;
  /** The last steady weight */
  total: number;
  /** What it shows now */
  grams: number;
  steady: boolean;
  risingSince: number | null;
  /** What was on it before it was taken off, in case it comes back */
  lifted: Lifted | null;
  /** The ingredient finished last, for a last bit added or taken out afterwards.
      t: when it was ticked; 0 when the cook moved on */
  last: { key: string; t: number } | null;
}

export type WeighAction =
  | { type: 'reading'; reading: ScaleReading }
  | { type: 'plan'; recipeId: string; targets: WeighTarget[]; queue: string[] }
  /** The weight has been right for long enough */
  | { type: 'accept'; t: number }
  | { type: 'choose'; key: string }
  /** On to the next one, whatever this one weighs */
  | { type: 'next' }
  | { type: 'skip'; key: string }
  | { type: 'zero' }
  /** What was taken for a bowl is the food itself */
  | { type: 'notBowl' }
  | { type: 'reset' };

/** Less than this is a wobble */
const NOTHING_G = 2;
/** A bowl lands on the scale at once, pouring takes longer */
const BOWL_LANDS_MS = 1_500;
const SURELY_POURING_MS = 2_500;
/** Anything added this soon after the tick still belongs to that ingredient */
const LAST_BIT_MS = 5_000;

export const NEW_WEIGHING: Weighing = {
  recipeId: '', targets: [], queue: [], done: {}, skipped: [], current: null, carry: 0,
  surface: null, base: null, zero: 0, total: 0, grams: 0, steady: false, risingSince: null, lifted: null, last: null,
};

/** Right on target, and close enough that nobody will taste it */
export function tolerance(target: number): { exact: number; enough: number } {
  return { exact: Math.max(2, target * 0.02), enough: Math.max(3, target * 0.05) };
}

export function judge(grams: number, target: number): 'short' | 'enough' | 'exact' | 'over' {
  const { exact, enough } = tolerance(target);
  const off = grams - target;
  if (Math.abs(off) <= exact) return 'exact';
  if (Math.abs(off) <= enough) return 'enough';
  return off < 0 ? 'short' : 'over';
}

/** How much of the current ingredient there is */
export function poured(state: Weighing): number {
  return state.carry + (state.base === null ? 0 : state.grams - state.zero);
}

export function targetOf(state: Weighing, key: string | null = state.current): WeighTarget | null {
  return state.targets.find((target) => target.key === key) ?? null;
}

function next(state: Weighing): string | null {
  return state.queue.find((key) => !state.done[key] && !state.skipped.includes(key)) ?? null;
}

/** Note what the current ingredient weighs and turn to the next one */
function finish(state: Weighing, grams: number, t = 0): Weighing {
  const target = targetOf(state);
  if (!target) return state;
  const done = { ...state.done, [target.key]: { grams: Math.round(grams), target: target.grams } };
  const finished = { ...state, done, carry: 0, last: { key: target.key, t } };
  return { ...finished, current: next(finished) };
}

function lift(state: Weighing): Weighing {
  const { base, zero, total, current, carry, done } = state;
  const lifted: Lifted = { base: base ?? 0, zero, total, current, carry, done };
  const target = targetOf(state);
  const amount = carry + total - zero;
  let after = state;
  if (target && amount - carry > NOTHING_G) {
    after = judge(amount, target.grams) === 'short' ? { ...state, carry: amount } : finish(state, amount);
  }
  return { ...after, lifted, base: null, surface: null, risingSince: null, last: null };
}

/** The bowl that was taken off is back */
function putBack(state: Weighing, lifted: Lifted): Weighing {
  const { base, zero, current, carry, done } = lifted;
  // Only if nothing else was weighed or chosen in the meantime
  const untouched = Object.keys(state.done).every((key) => key in done || key === current);
  return {
    ...state,
    ...(untouched ? { current, carry, done, zero } : { zero: state.grams }),
    base, total: state.grams, lifted: null, risingSince: null, surface: state.surface ?? 0,
  };
}

function isSameBowl(lifted: Lifted, grams: number, targets: WeighTarget[]): boolean {
  if (Math.abs(grams - lifted.total) <= NOTHING_G) return lifted.total - lifted.base > NOTHING_G;
  // Too much was in it, and some was tipped out
  const target = targets.find(({ key }) => key === lifted.current);
  if (!target) return false;
  const before = lifted.carry + lifted.total - lifted.zero;
  const now = before - (lifted.total - grams);
  return judge(before, target.grams) === 'over' && now < before && now > target.grams * 0.8;
}

function putDown(state: Weighing, direct: boolean): Weighing {
  const surface = state.surface ?? 0;
  const level = direct ? surface : state.grams;
  return { ...state, base: level, zero: level, total: state.steady ? state.grams : level, lifted: null, risingSince: null };
}

function follow(state: Weighing, t: number): Weighing {
  const { grams, steady, base, surface, lifted } = state;

  if (base === null) {
    if (surface === null) {
      // Just opened, or something was just taken off: wait and see what is left
      if (!steady) return state;
      if (lifted && isSameBowl(lifted, grams, state.targets)) return putBack(state, lifted);
      if (lifted || Math.abs(grams) <= NOTHING_G) return { ...state, surface: grams, total: grams };
      // There was a bowl on it already. A weight below zero: it was taken off
      return grams < 0 ? { ...state, surface: grams, total: grams } : { ...putDown(state, false), surface: 0 };
    }
    if (grams <= surface + NOTHING_G) return { ...state, risingSince: null, surface: steady ? grams : surface };
    const risingSince = state.risingSince ?? t;
    const rising = { ...state, risingSince };
    if (steady) {
      if (lifted && isSameBowl(lifted, grams, state.targets)) return putBack(state, lifted);
      return putDown(rising, t - risingSince > BOWL_LANDS_MS);
    }
    return t - risingSince > SURELY_POURING_MS ? putDown(rising, true) : rising;
  }

  const inBowl = base > (surface ?? 0) + NOTHING_G;
  const isOff = inBowl ? grams < base - NOTHING_G - 1 : grams <= base + NOTHING_G && state.total > base + 2 * NOTHING_G;
  if (isOff) return follow({ ...lift(state), grams, steady }, t);
  if (!steady) return state;

  const { last } = state;
  const added = grams - state.zero;
  const weighed = last && state.done[last.key];
  if (last && weighed && state.carry === 0) {
    // A spoonful more or less right after the tick, before the next ingredient
    const lastBit = added > 0 && t - last.t < LAST_BIT_MS && added <= tolerance(weighed.target).exact;
    if (lastBit || added < -NOTHING_G) {
      return {
        ...state,
        done: { ...state.done, [last.key]: { ...weighed, grams: weighed.grams + added } },
        zero: grams,
        total: grams,
      };
    }
  } else if (added < -NOTHING_G) {
    return { ...state, zero: grams, total: grams };
  }
  return { ...state, total: grams };
}

export function weighingReducer(state: Weighing, action: WeighAction): Weighing {
  switch (action.type) {
    case 'reading': {
      const { grams, steady, t } = action.reading;
      return follow({ ...state, grams, steady }, t);
    }
    case 'plan': {
      const { recipeId, targets, queue } = action;
      const fresh = state.recipeId === recipeId ? state : { ...state, done: {}, skipped: [], current: null, carry: 0, last: null };
      // Scaled since: what was weighed for the old amount doesn't count
      const amounts = new Map(targets.map((target) => [target.key, target.grams]));
      const done = Object.fromEntries(Object.entries(fresh.done).filter(([key, { target }]) => amounts.get(key) === target));
      const planned = { ...fresh, recipeId, targets, queue, done };
      const busy = targetOf(planned) !== null && poured(planned) > NOTHING_G;
      if (busy) return planned;
      return { ...planned, current: next(planned), carry: 0, zero: planned.base === null ? planned.zero : planned.grams };
    }
    case 'accept':
      return { ...finish(state, poured(state), action.t), zero: state.grams };
    case 'next': {
      if (state.current === null) return state;
      return { ...finish(state, poured(state)), zero: state.grams };
    }
    case 'skip': {
      const skipped = [...state.skipped.filter((key) => key !== action.key), action.key];
      const done = Object.fromEntries(Object.entries(state.done).filter(([key]) => key !== action.key));
      const without = { ...state, skipped, done };
      return state.current === action.key ? { ...without, current: next(without), carry: 0, zero: state.grams } : without;
    }
    case 'choose': {
      if (action.key === state.current || !targetOf(state, action.key)) return state;
      // Leaving one half poured: keep what there is, so the list shows it
      const left = poured(state) > NOTHING_G ? finish(state, poured(state)) : state;
      const before = left.done[action.key];
      return {
        ...left,
        done: Object.fromEntries(Object.entries(left.done).filter(([key]) => key !== action.key)),
        skipped: left.skipped.filter((key) => key !== action.key),
        current: action.key,
        carry: before && judge(before.grams, before.target) === 'short' ? before.grams : 0,
        zero: state.grams,
        last: null,
      };
    }
    case 'zero':
      return { ...state, zero: state.grams, base: state.base === null ? null : Math.min(state.base, state.grams), carry: 0, last: null };
    case 'notBowl':
      return state.base === null || state.surface === null
        ? state
        : { ...state, base: state.surface, zero: state.surface, total: state.grams };
    case 'reset':
      return { ...NEW_WEIGHING, surface: state.surface, base: state.base, zero: state.grams, total: state.total, grams: state.grams, steady: state.steady };
  }
}
