// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Scale } from './scale.mjs';

let scale;
beforeEach(() => {
  vi.useFakeTimers();
  scale = new Scale();
});
afterEach(() => {
  scale.stop();
  vi.useRealTimers();
});

describe('scale', () => {
  it('is not there until it is switched on, and starts empty every time', () => {
    expect(scale.view()).toBeNull();
    expect(scale.handle({ add: 10 })).toBe(false);
    scale.pretend(true);
    expect(scale.view()).toMatchObject({ kind: 'pretend', grams: 0, steady: true, bowl: false });
    scale.handle({ bowl: true });
    scale.pretend(false);
    expect(scale.view()).toBeNull();
    scale.pretend(true);
    expect(scale.view()).toMatchObject({ grams: 0, bowl: false });
  });

  it('is steady once the weight has stayed the same for a moment', () => {
    scale.pretend(true);
    scale.handle({ bowl: true });
    const bowl = scale.view().grams;
    expect(scale.view().steady).toBe(false);
    vi.advanceTimersByTime(400);
    scale.handle({ add: 20 }); // Still pouring
    vi.advanceTimersByTime(400);
    expect(scale.view().steady).toBe(false);
    vi.advanceTimersByTime(300);
    expect(scale.view()).toMatchObject({ grams: bowl + 20, steady: true });
  });

  it('does not take a wobble of a gram for pouring, but notices slow pouring', () => {
    scale.pretend(true);
    scale.update(100);
    vi.advanceTimersByTime(700);
    scale.update(101);
    expect(scale.view()).toMatchObject({ grams: 101, steady: true });
    scale.update(102);
    expect(scale.view().steady).toBe(false);
  });

  it('spoons out no more than there is, and empties with the bowl', () => {
    scale.pretend(true);
    scale.handle({ bowl: true });
    const bowl = scale.view().grams;
    scale.handle({ add: 30 });
    scale.handle({ add: -50 });
    expect(scale.view().grams).toBe(bowl);
    scale.handle({ add: 30 });
    scale.handle({ bowl: false });
    expect(scale.view().grams).toBe(0);
    for (const nonsense of [{}, { add: 'lots' }, { add: 1e9 }, { add: NaN }]) expect(scale.handle(nonsense)).toBe(false);
  });
});
