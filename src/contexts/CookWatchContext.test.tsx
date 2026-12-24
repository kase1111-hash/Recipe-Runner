// The whole way from the server's event stream to a ringing alarm
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ProbeAlarmDialog, probeResultText } from '../components/probes';
import { CookingBar } from '../components/step/CookingBar';
import { StepExecutor } from '../components/step/StepExecutor';
import { sampleRecipes } from '../data/sampleCookbook';
import * as db from '../db';
import type { CookingSession, Recipe } from '../types';
import { CookWatchProvider, useCookWatch, useCookWatchActions } from './CookWatchContext';
import { ProbeProvider } from './ProbeContext';

const sound = vi.hoisted(() => ({ play: vi.fn(), stop: vi.fn(), unload: vi.fn(), loop: vi.fn(), playing: vi.fn(() => false) }));
vi.mock('howler', () => ({ Howl: vi.fn(() => sound) }));

const chicken = sampleRecipes.find(({ name }) => name === 'Classic Roast Chicken')!;
const ROAST = 5;
const MINUTE = 60_000;

/** Stands in for the kitchen server's stream */
class FakeStream {
  static CLOSED = 2;
  static latest: FakeStream;
  readyState = 1;
  onerror: (() => void) | null = null;
  listeners: Record<string, (event: { data: string }) => void> = {};
  constructor() {
    FakeStream.latest = this;
  }
  addEventListener(name: string, listener: (event: { data: string }) => void) {
    this.listeners[name] = listener;
  }
  close() {}
}

let air = 215;

function probe(slot: number, foodC: number) {
  const t = Date.now();
  return {
    id: `p${slot}`, name: `Probe ${slot}`, slot, battery: 90, rssi: -60, lastSeen: t,
    reading: { t, foodC, ambientC: air, tipsC: [foodC, foodC, foodC, foodC] },
  };
}

function receive(...temperatures: number[]) {
  const probes = temperatures.map((foodC, i) => probe(i + 1, foodC));
  act(() => FakeStream.latest.listeners.update({
    data: JSON.stringify({ source: 'bluetooth', status: 'scanning', message: null, now: Date.now(), probes }),
  }));
}

/** Readings every 10 s for a while, as the probes send them */
function hold(minutes: number, ...temperatures: number[]) {
  for (let i = 0; i < minutes * 6; i++) {
    act(() => vi.advanceTimersByTime(10_000));
    receive(...temperatures);
  }
}

/** What App does when the last step is done */
function Finish() {
  const { results } = useCookWatch();
  const { finishCook } = useCookWatchActions();
  return <button onClick={finishCook}>finish: {results?.probes.map((probe) => probeResultText(probe, 'F')).join('; ')}</button>;
}

function Kitchen({ step = ROAST, recipe = chicken, elsewhere = false }: { step?: number; recipe?: Recipe; elsewhere?: boolean }) {
  return (
    <ProbeProvider>
      <CookWatchProvider>
        {elsewhere
          ? <CookingBar onReturn={() => {}} onEnd={() => {}} />
          : <StepExecutor recipe={recipe} initialStepIndex={step} checkedIngredients={[]} onComplete={() => {}} onBack={() => {}} onOpenChef={() => {}} />}
        <ProbeAlarmDialog />
        <Finish />
      </CookWatchProvider>
    </ProbeProvider>
  );
}

function renderCook(step = ROAST, recipe = chicken) {
  return render(<Kitchen step={step} recipe={recipe} />);
}

/** The chicken recipe with other steps */
function recipeWith(name: string, ingredient: string, instructions: string[]): Recipe {
  return {
    ...chicken, id: name, name, safe_temp: null,
    ingredients: [{ ...chicken.ingredients[0], item: ingredient, amount: '2', unit: '', prep: null, substitutes: [] }],
    steps: instructions.map((instruction, index) => ({ ...chicken.steps[0], index, title: `Part ${index + 1}`, instruction, temperature: null, timer_default: null })),
  };
}
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name, hidden: true }));

describe('cooking with probes', () => {
  beforeEach(() => {
    air = 215;
    sound.play.mockClear();
    vi.useFakeTimers();
    vi.stubGlobal('EventSource', FakeStream);
    const stored = new Map<string, string>();
    vi.mocked(window.localStorage.getItem).mockImplementation((key) => stored.get(key) ?? null);
    vi.mocked(window.localStorage.setItem).mockImplementation((key, value) => void stored.set(key, value));
    vi.mocked(window.localStorage.removeItem).mockImplementation((key) => void stored.delete(key));
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('says which probe goes where, with or without a connection', () => {
    renderCook();
    act(() => FakeStream.latest.onerror?.());
    expect(screen.getByRole('heading', { name: 'Put probe 1 in the whole chicken' })).toBeInTheDocument();
    expect(screen.getByText(/thigh, not touching the bone/)).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Put probe 2 in the whole chicken' })).toBeInTheDocument();
    expect(screen.getAllByText(/Live readings are off/)).toHaveLength(2);

    receive(5, 6);
    expect(screen.getByText(/battery 90%, reads 41°F now/)).toBeInTheDocument();
  });

  it('says nothing about probes on steps that need none', () => {
    renderCook(0);
    receive(20, 20);
    expect(screen.queryByRole('region', { name: 'Probes' })).not.toBeInTheDocument();
  });

  it('rings per spot, stays quiet once stopped, and keeps the result', () => {
    renderCook();
    receive(5, 6);
    fireEvent.click(screen.getByRole('button', { name: 'Probe 1 is in' }));
    fireEvent.click(screen.getByRole('button', { name: 'Probe 2 is in' }));
    hold(10, 40, 40);
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();

    // The breast is done first
    hold(2, 65, 74.5);
    const dialog = screen.getByRole('alertdialog');
    expect(within(dialog).getByRole('heading')).toHaveTextContent(/breast is ready/);
    expect(dialog).toHaveTextContent(/Keep cooking: Probe 1/);
    expect(sound.play).toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Stop alarm' }));
    hold(1, 66, 75);
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();

    // Then the thigh, even while looking at another step
    fireEvent.click(screen.getByRole('button', { name: /Previous/ }));
    hold(2, 74.5, 76);
    expect(screen.getByRole('alertdialog')).toHaveTextContent(/Take it off the heat/);
    fireEvent.click(screen.getByRole('button', { name: 'Stop alarm' }));

    fireEvent.click(screen.getByRole('button', { name: /Next/ }));
    expect(screen.getAllByText(/Reached the USDA safe temperature/)).toHaveLength(2);

    const finish = screen.getByRole('button', { name: /finish/ });
    fireEvent.click(finish);
    expect(finish).toHaveTextContent(/thickest part of the thigh\): peaked at 166°F, reached 165°F in 13 min/);
    expect(finish).toHaveTextContent(/thickest part of the breast\): peaked at 169°F/);
  });

  it('carries on after a reload', () => {
    const { unmount } = renderCook();
    receive(5, 6);
    fireEvent.click(screen.getByRole('button', { name: 'Probe 1 is in' }));
    act(() => vi.advanceTimersByTime(5 * MINUTE));
    unmount();

    renderCook();
    receive(30, 6);
    expect(screen.queryByRole('button', { name: 'Probe 1 is in' })).not.toBeInTheDocument();
    expect(screen.getByRole('progressbar', { name: 'Probe 1 progress' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Probe 2 is in' })).toBeInTheDocument();
  });

  it('warns when a probe in the oven goes quiet', () => {
    renderCook();
    receive(5, 6);
    fireEvent.click(screen.getByRole('button', { name: 'Probe 1 is in' }));
    hold(3, 20, 6);
    act(() => vi.advanceTimersByTime(2 * MINUTE));
    expect(screen.getByText(/Lost contact with Probe 1\. Last reading 68°F/)).toBeInTheDocument();
  });

  it('can be told a probe is not in after all', () => {
    renderCook();
    receive(5, 6);
    fireEvent.click(screen.getByRole('button', { name: 'Probe 1 is in' }));
    fireEvent.click(screen.getByRole('button', { name: 'This probe is not in the food', hidden: true }));
    expect(screen.getByRole('button', { name: 'Probe 1 is in' })).toBeInTheDocument();
  });

  it('rings again when the probe was moved to a colder spot', () => {
    renderCook(0, recipeWith('Chops', 'pork chops', ['Cook the pork chops until they reach 145°F.']));
    receive(5);
    click('Probe 1 is in');
    hold(2, 20);
    hold(1, 78);
    expect(screen.getByRole('alertdialog')).toBeInTheDocument();
    click('Stop alarm');

    hold(2, 33);
    expect(screen.queryByText(/USDA safe/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Take it off the heat/)).not.toBeInTheDocument();
    hold(2, 65);
    expect(screen.getByRole('alertdialog')).toHaveTextContent('Pork chops are ready');
  });

  it('leaves the probe in the chicken when another dish starts', () => {
    renderCook(0, recipeWith('Dinner', 'whole chicken', [
      'Roast the chicken until the thigh reaches 165°F.', 'Warm the milk to 110°F.', 'Serve.',
    ]));
    receive(5);
    click('Probe 1 is in');
    hold(20, 30);
    click(/Next/);
    receive(31);
    // Two probes are owned, and the second one is free
    expect(screen.getByRole('heading', { name: 'Put probe 2 in the milk' })).toBeInTheDocument();
    hold(5, 50);
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  });

  it('is not fooled by washing the probe in hot water', () => {
    air = 23;
    renderCook(0, recipeWith('Rolls', 'milk', ['Warm the milk to 110°F.', 'Mix.']));
    receive(22);
    hold(2, 52);
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();

    click('Probe 1 is in');
    hold(2, 8);
    hold(2, 45);
    expect(screen.getByRole('alertdialog')).toHaveTextContent(/ready/);
  });

  it('gives a phone that was asleep a moment to catch up', () => {
    renderCook();
    receive(5, 6);
    click('Probe 1 is in');
    click('Probe 2 is in');
    hold(5, 20, 20);
    sound.play.mockClear();
    act(() => {
      vi.setSystemTime(Date.now() + 5 * MINUTE);
      vi.advanceTimersByTime(10_000);
    });
    expect(sound.play).not.toHaveBeenCalled();
    // Still nothing: now it means something
    act(() => vi.advanceTimersByTime(20_000));
    expect(sound.play).toHaveBeenCalled();
  });

  it.each<[string, Recipe | undefined]>([
    ['nothing else happened', chicken],
    ['a step was added on another device', { ...chicken, steps: [chicken.steps[0], ...chicken.steps] }],
    ['the recipe was deleted on another device', undefined],
  ])('keeps watching after a reload on another screen when %s', async (_what, saved) => {
    vi.spyOn(db, 'getRecipe').mockResolvedValue(saved);
    vi.spyOn(db, 'getCookingSession').mockResolvedValue({ recipe: chicken } as CookingSession);
    const { unmount } = renderCook();
    receive(5, 6);
    click('Probe 1 is in');
    hold(5, 40, 40);
    unmount();

    render(<Kitchen elsewhere />);
    await act(async () => {});
    expect(screen.getByRole('region', { name: 'Cooking now' })).toHaveTextContent('Classic Roast Chicken, step 6 of 7');
    hold(2, 75, 40);
    expect(screen.getByRole('alertdialog')).toHaveTextContent(/ready/);
  });

  it('rings the step timers on other screens too', () => {
    const simmer = recipeWith('Soup', 'onions', ['Simmer.']);
    simmer.steps[0].timer_default = 600;
    const { rerender } = renderCook(0, simmer);
    click(/Start/);
    act(() => vi.advanceTimersByTime(MINUTE));
    rerender(<Kitchen recipe={simmer} elsewhere />);
    act(() => vi.advanceTimersByTime(8 * MINUTE));
    expect(sound.play).not.toHaveBeenCalled();

    act(() => vi.advanceTimersByTime(MINUTE + 1_000));
    expect(sound.play).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('alertdialog')).toHaveTextContent('Part 1: time is up');
    click('Stop alarm');
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();

    // Stopped, so it doesn't start again on the cooking screen
    rerender(<Kitchen recipe={simmer} step={0} />);
    act(() => vi.advanceTimersByTime(MINUTE));
    expect(sound.play).toHaveBeenCalledTimes(1);
  });

  it('still says when yogurt milk has cooled, after a long wait and a reload', () => {
    air = 30;
    const yogurt = recipeWith('Yogurt', 'milk', ['Heat the milk to 180°F.', 'Let the milk cool to 110°F.', 'Whisk in the starter.']);
    const { unmount } = renderCook(0, yogurt);
    receive(10);
    click('Probe 1 is in');
    hold(3, 60);
    hold(1, 83);
    click('Stop alarm');
    click(/Next/);
    const cooling: number[] = [];
    for (let minute = 0; minute < 80; minute++) {
      cooling.push(82 - minute * 0.45);
      hold(0.2, cooling[minute]);
      act(() => vi.advanceTimersByTime(50_000));
    }
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    unmount();

    // What the server still has of it: a reading a minute, none above 180°F
    renderCook(1, yogurt);
    const now = Date.now();
    const history = cooling.map((c, i) => [now - (80 - i) * MINUTE, c, 30]);
    act(() => FakeStream.latest.listeners.snapshot({
      data: JSON.stringify({ source: 'bluetooth', status: 'scanning', message: null, now, probes: [{ ...probe(1, 46), history }] }),
    }));
    expect(screen.queryByRole('button', { name: 'Probe 1 is in' })).not.toBeInTheDocument();
    hold(1, 43);
    expect(screen.getByRole('alertdialog')).toHaveTextContent('Milk: cool enough');
  });
});
