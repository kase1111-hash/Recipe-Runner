import { beforeEach, describe, expect, it } from 'vitest';
import type { WeighTarget } from './ingredientWeights';
import { judge, NEW_WEIGHING, poured, weighingReducer, type WeighAction, type Weighing } from './weighing';

const matters = { over: 'dry', under: 'wet' };
const TARGETS: WeighTarget[] = [
  { key: 'flour', item: 'flour', grams: 240, matters },
  { key: 'sugar', item: 'sugar', grams: 150, matters },
  { key: 'milk', item: 'milk', grams: 180, matters: null },
];

/** A cook at the scale. Pouring and bowls behave as they do on the server. */
let state: Weighing;
let clock: number;
const act = (action: WeighAction) => { state = weighingReducer(state, action); };
const show = (grams: number, steady: boolean) => act({ type: 'reading', reading: { grams, steady, t: clock } });
/** Lands at once */
function jumpTo(grams: number) {
  clock += 3_000;
  show(grams, false);
  clock += 600;
  show(grams, true);
}
function pour(grams: number) {
  clock += 3_000;
  const from = state.grams;
  for (let i = 1; i <= 20; i++) {
    clock += 150;
    show(Math.round(from + (grams * i) / 20), false);
  }
  clock += 600;
  show(from + grams, true);
}
/** The app ticks by itself once the weight is right */
function wait() {
  clock += 1_200;
  act({ type: 'accept', t: clock });
}

beforeEach(() => {
  state = NEW_WEIGHING;
  clock = 1_000_000;
  show(0, true);
  act({ type: 'plan', recipeId: 'cake', targets: TARGETS, queue: ['flour', 'sugar'] });
});

describe('weighing without taps', () => {
  it('leaves the bowl out, ticks each ingredient and goes on in the same bowl', () => {
    expect(state.current).toBe('flour');
    jumpTo(412);
    expect(poured(state)).toBe(0);
    pour(238);
    expect(poured(state)).toBe(238);
    wait();
    expect(state).toMatchObject({ current: 'sugar', done: { flour: { grams: 238, target: 240 } } });
    expect(poured(state)).toBe(0);
    pour(150);
    wait();
    expect(state).toMatchObject({ current: null, done: { sugar: { grams: 150 } } });
  });

  it('knows a new bowl from the food in it', () => {
    jumpTo(412);
    pour(240);
    wait();
    jumpTo(0);
    jumpTo(700);
    expect(poured(state)).toBe(0);
    expect(state.current).toBe('sugar');
    pour(100);
    expect(poured(state)).toBe(100);
  });

  it('weighs food poured straight onto the scale', () => {
    pour(240);
    expect(poured(state)).toBe(240);
  });

  it('can be told that the first thing on the scale was food', () => {
    jumpTo(240);
    expect(poured(state)).toBe(0);
    act({ type: 'notBowl' });
    expect(poured(state)).toBe(240);
  });

  it('works with a bowl that was already on it, and with the zero button of the scale itself', () => {
    state = NEW_WEIGHING;
    show(412, true);
    act({ type: 'plan', recipeId: 'cake', targets: TARGETS, queue: ['flour', 'sugar'] });
    pour(100);
    expect(poured(state)).toBe(100);

    state = NEW_WEIGHING;
    show(0, true); // Bowl on, zeroed on the scale
    act({ type: 'plan', recipeId: 'cake', targets: TARGETS, queue: ['flour', 'sugar'] });
    pour(100);
    jumpTo(-412);
    jumpTo(100);
    expect(poured(state)).toBe(100);
    jumpTo(-412);
    jumpTo(-100); // Another bowl
    expect(poured(state)).toBe(100); // From the first one
    pour(140);
    expect(poured(state)).toBe(240);
  });
});

describe('a bowl that comes off', () => {
  it('goes on where it was when the same bowl comes back', () => {
    jumpTo(412);
    pour(100);
    jumpTo(0);
    jumpTo(512);
    expect(state.current).toBe('flour');
    expect(poured(state)).toBe(100);
    pour(140);
    expect(poured(state)).toBe(240);
  });

  it('adds up an ingredient that takes several bowls', () => {
    jumpTo(412);
    pour(100);
    jumpTo(0);
    jumpTo(412); // Emptied
    expect(state.current).toBe('flour');
    expect(poured(state)).toBe(100);
    pour(140);
    expect(poured(state)).toBe(240);
  });

  it('ticks an ingredient that was right when the bowl came off', () => {
    jumpTo(412);
    pour(235);
    jumpTo(0);
    expect(state).toMatchObject({ current: 'sugar', done: { flour: { grams: 235 } } });
    expect(state.done.sugar).toBeUndefined();
  });

  it('remembers too much, unless it comes back with less in it', () => {
    jumpTo(412);
    pour(270);
    expect(judge(poured(state), 240)).toBe('over');
    jumpTo(0);
    expect(state).toMatchObject({ current: 'sugar', done: { flour: { grams: 270, target: 240 } } });
    jumpTo(412 + 241);
    expect(state.current).toBe('flour');
    expect(state.done.flour).toBeUndefined();
    expect(poured(state)).toBe(241);
  });

  it('counts nothing when an empty bowl comes and goes', () => {
    jumpTo(412);
    jumpTo(0);
    jumpTo(412);
    expect(state).toMatchObject({ current: 'flour', done: {}, carry: 0 });
    expect(poured(state)).toBe(0);
  });
});

describe('corrections', () => {
  it('gives a last bit, or a spoonful taken out, to the ingredient just ticked', () => {
    jumpTo(412);
    pour(236);
    wait();
    clock += 1_000;
    show(412 + 239, false);
    clock += 600;
    show(412 + 239, true);
    expect(state.done.flour.grams).toBe(239);
    expect(poured(state)).toBe(0);
    jumpTo(412 + 229);
    expect(state.done.flour.grams).toBe(229);
    expect(poured(state)).toBe(0);
    pour(150);
    expect(poured(state)).toBe(150); // All sugar
  });

  it('keeps what there is when moving on, and carries on with it later', () => {
    jumpTo(412);
    pour(100);
    act({ type: 'choose', key: 'milk' });
    expect(state.done.flour).toEqual({ grams: 100, target: 240 });
    expect(poured(state)).toBe(0);
    pour(180);
    act({ type: 'choose', key: 'flour' });
    expect(state.done.milk.grams).toBe(180);
    expect(poured(state)).toBe(100);
    pour(170);
    act({ type: 'next' });
    expect(state).toMatchObject({ current: 'sugar', done: { flour: { grams: 270 } } });
    jumpTo(state.grams - 30);
    expect(state.done.flour.grams).toBe(240);
  });

  it('starts an ingredient again after Zero', () => {
    jumpTo(412);
    pour(100);
    act({ type: 'zero' });
    expect(poured(state)).toBe(0);
    pour(240);
    expect(poured(state)).toBe(240);
  });

  it('leaves out what was skipped until it is chosen', () => {
    act({ type: 'skip', key: 'flour' });
    expect(state.current).toBe('sugar');
    act({ type: 'skip', key: 'sugar' });
    expect(state.current).toBeNull();
    act({ type: 'choose', key: 'flour' });
    expect(state).toMatchObject({ current: 'flour', skipped: ['sugar'] });
  });
});

describe('across the cook', () => {
  it('keeps what was weighed from prep to the steps, and forgets it for another recipe', () => {
    jumpTo(412);
    pour(240);
    wait();
    act({ type: 'plan', recipeId: 'cake', targets: TARGETS, queue: ['sugar'] });
    expect(state).toMatchObject({ current: 'sugar', done: { flour: { grams: 240 } } });
    act({ type: 'plan', recipeId: 'bread', targets: TARGETS, queue: ['flour'] });
    expect(state).toMatchObject({ current: 'flour', done: {} });
  });

  it('does not change ingredient in the middle of pouring', () => {
    jumpTo(412);
    pour(100);
    act({ type: 'plan', recipeId: 'cake', targets: TARGETS, queue: ['sugar'] });
    expect(state.current).toBe('flour');
    expect(poured(state)).toBe(100);
  });

  it('asks again after the recipe was scaled', () => {
    jumpTo(412);
    pour(240);
    wait();
    const doubled = TARGETS.map((target) => ({ ...target, grams: target.grams * 2 }));
    act({ type: 'plan', recipeId: 'cake', targets: doubled, queue: ['flour', 'sugar'] });
    expect(state).toMatchObject({ current: 'flour', done: {} });
  });

  it('starts empty for a new cook, with the bowl still on the scale', () => {
    jumpTo(412);
    pour(240);
    wait();
    act({ type: 'reset' });
    act({ type: 'plan', recipeId: 'cake', targets: TARGETS, queue: ['flour', 'sugar'] });
    expect(state).toMatchObject({ current: 'flour', done: {} });
    expect(poured(state)).toBe(0);
  });
});

it('is stricter with small amounts than a scale can be, by no more than a few grams', () => {
  expect([228, 235, 240, 245, 252].map((grams) => judge(grams, 240))).toEqual(['enough', 'enough', 'exact', 'enough', 'enough']);
  expect([227, 253].map((grams) => judge(grams, 240))).toEqual(['short', 'over']);
  expect([21, 23, 28, 29].map((grams) => judge(grams, 25))).toEqual(['short', 'exact', 'enough', 'over']);
});
