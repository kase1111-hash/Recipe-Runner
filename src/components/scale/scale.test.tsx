import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ScaleProvider } from '../../contexts';
import { sampleRecipes } from '../../data/sampleCookbook';
import { scaleLost, scaleSays } from '../../services/scaleFeed';
import type { Recipe } from '../../types';
import { MiseEnPlace } from '../recipe';
import { StepWeights } from './StepWeights';

const bananaBread = sampleRecipes.find(({ name }) => name === 'Banana Bread') as Recipe;
const roast = sampleRecipes.find(({ name }) => name === 'Herb-Crusted Prime Rib') as Recipe;

let grams: number;
let posted: unknown[];

/** What the kitchen server would send: the weight at once, and again when it is steady */
function put(total: number) {
  grams = total;
  act(() => {
    scaleSays({ kind: 'pretend', bowl: true, grams, steady: false, t: Date.now() });
    vi.advanceTimersByTime(600);
    scaleSays({ kind: 'pretend', bowl: true, grams, steady: true, t: Date.now() });
  });
}
const pour = (more: number) => put(grams + more);
const wait = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
const bar = () => within(screen.getByRole('region', { name: 'Kitchen scale' }));

function openPrep(recipe = bananaBread) {
  return render(<ScaleProvider><MiseEnPlace recipe={recipe} onComplete={vi.fn()} onBack={vi.fn()} /></ScaleProvider>);
}

beforeEach(() => {
  vi.useFakeTimers();
  posted = [];
  vi.stubGlobal('fetch', vi.fn(async (_url: string, options: RequestInit) => {
    posted.push(JSON.parse(String(options.body)));
    return { ok: true };
  }));
  scaleSays({ kind: 'pretend', bowl: false, grams: 0, steady: true, t: Date.now() });
});
afterEach(() => {
  act(() => scaleSays(null));
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('prepping with a scale', () => {
  it('needs no taps: bowl, flour, sugar', () => {
    openPrep();
    expect(bar().getByText('all-purpose flour')).toBeInTheDocument();
    put(412);
    expect(bar().getByRole('status')).toHaveTextContent('Bowl left out. Pour in 240 g');
    pour(100);
    expect(bar().getByRole('status')).toHaveTextContent('140 g to go');
    pour(138);
    expect(bar().getByRole('status')).toHaveTextContent('Just right');
    wait(1_300);
    expect(bar().getByText('brown sugar')).toBeInTheDocument();
    pour(160);
    wait(1_300);
    expect(bar().getByRole('status')).toHaveTextContent('Everything that matters is weighed');
    // Weighed is gathered, and nobody has to level a cup any more
    expect(screen.getByRole('button', { name: /all-purpose flour: 238 g/ })).toBeInTheDocument();
    expect(screen.getByText(/8 items still to gather, 3 items still to prep/)).toBeInTheDocument();
  });

  it('gives close enough more time, for a last spoonful', () => {
    openPrep();
    put(412);
    pour(230);
    wait(3_000);
    expect(bar().getByText('all-purpose flour')).toBeInTheDocument();
    pour(9);
    wait(1_300);
    expect(screen.getByRole('button', { name: /all-purpose flour: 239 g/ })).toBeInTheDocument();
  });

  it('says what too much does, also at the end of the prep', () => {
    openPrep();
    put(412);
    pour(280);
    expect(bar().getByRole('status')).toHaveTextContent('40 g too much makes it dry and tough');
    wait(10_000);
    expect(bar().getByText('all-purpose flour')).toBeInTheDocument(); // Not ticked by itself
    fireEvent.click(bar().getByRole('button', { name: 'Keep' }));
    expect(screen.getByRole('alert')).toHaveTextContent('All-purpose flour: 280 g instead of 240 g makes it dry and tough.');
  });

  it('can be told there is no bowl, also for the second part of an ingredient', () => {
    openPrep();
    put(412);
    pour(100);
    put(0);
    expect(bar().getByRole('status')).toHaveTextContent('140 g to go. Put a bowl on the scale');
    put(139);
    fireEvent.click(bar().getByRole('button', { name: 'No bowl' }));
    expect(bar().getByRole('status')).toHaveTextContent('Just right');
  });

  it('forgets the weight of something that is replaced', () => {
    openPrep();
    const chips = () => screen.queryAllByRole('button', { name: /^Weigh/ }).length;
    const before = chips();
    fireEvent.click(screen.getByRole('button', { name: 'Substitutes for sour cream' }));
    fireEvent.click(screen.getByText('plain yogurt'));
    expect(chips()).toBe(before - 1);
  });

  it('asks for nothing with a roast, and shows nothing without a scale', () => {
    openPrep(roast);
    expect(bar().getByRole('status')).toHaveTextContent('Nothing needs weighing now');
    act(() => scaleSays(null));
    expect(screen.queryByRole('region', { name: 'Kitchen scale' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Weigh/ })).not.toBeInTheDocument();
  });

  it('says so when the scale is out of contact, and ticks nothing', () => {
    openPrep();
    put(412);
    pour(240);
    act(() => scaleLost());
    expect(bar().getByRole('status')).toHaveTextContent('No contact with the scale');
    wait(10_000);
    expect(screen.queryByRole('button', { name: /all-purpose flour: 240 g/ })).not.toBeInTheDocument();
  });
});

describe('the pretend scale', () => {
  it('pours for as long as the button is held', () => {
    openPrep();
    const button = bar().getByRole('button', { name: 'Hold to pour' });
    fireEvent.pointerDown(button, { button: 0 });
    wait(1_000);
    fireEvent.pointerUp(button);
    const total = () => posted.reduce<number>((sum, change) => sum + ((change as { add?: number }).add ?? 0), 0);
    expect(total()).toBeGreaterThan(20);
    const before = total();
    wait(1_000);
    expect(total()).toBe(before);
  });

  it('stops pouring when the screen is left', () => {
    const { unmount } = openPrep();
    fireEvent.pointerDown(bar().getByRole('button', { name: 'Hold to pour' }), { button: 0 });
    unmount();
    const before = posted.length;
    wait(1_000);
    expect(posted.length).toBe(before);
  });
});

it('shows the weights at the step where they go in', () => {
  const step = bananaBread.steps.findIndex(({ instruction }) => /flour/.test(instruction));
  render(<ScaleProvider><StepWeights recipe={bananaBread} stepIndex={step} /></ScaleProvider>);
  expect(screen.getByRole('button', { name: 'Weigh all-purpose flour, 240 g' })).toBeInTheDocument();
});
