/* eslint-disable react-refresh/only-export-components */
// The kitchen scale, and what has been weighed on it for this cook

import { createContext, useContext, useEffect, useMemo, useReducer, useRef, useState, type Dispatch, type ReactNode } from 'react';
import { stepOfTarget, weighTargets } from '../services/ingredientWeights';
import { currentScale, onScale, type ScaleFeed } from '../services/scaleFeed';
import { readStored, writeStored } from '../services/storage';
import { judge, NEW_WEIGHING, poured, targetOf, weighingReducer, type WeighAction, type Weighing } from '../services/weighing';
import type { Recipe } from '../types';

const STORAGE_KEY = 'weighing';

/** How long the right weight has to stay on the scale before it is ticked. Close
    enough waits longer: the cook may still be reaching for the last spoonful. */
const TICK_AFTER_MS = { exact: 1_200, enough: 5_000 };

interface ScaleContextType {
  /** null: no scale, and nothing about it is shown */
  feed: ScaleFeed | null;
  weighing: Weighing;
}

const ScaleContext = createContext<ScaleContextType>({ feed: null, weighing: NEW_WEIGHING });
const WeighActionContext = createContext<Dispatch<WeighAction>>(() => {});

export function useScale() {
  return useContext(ScaleContext);
}

export function useWeighAction() {
  return useContext(WeighActionContext);
}

/** Ask for what matters in this recipe, or only in one of its steps */
export function useWeighingPlan(recipe: Recipe, stepIndex: number | null) {
  const { feed } = useScale();
  const act = useWeighAction();
  const targets = useMemo(() => weighTargets(recipe), [recipe]);
  const steps = useMemo(() => stepOfTarget(recipe), [recipe]);
  const hasScale = feed !== null;
  useEffect(() => {
    if (!hasScale) return;
    const queue = targets.filter(({ key, matters }) => matters && (stepIndex === null || steps[key] === stepIndex));
    act({ type: 'plan', recipeId: recipe.id, targets, queue: queue.map(({ key }) => key) });
  }, [hasScale, act, recipe.id, targets, steps, stepIndex]);
}

export function ScaleProvider({ children }: { children: ReactNode }) {
  const [feed, setFeed] = useState<ScaleFeed | null>(currentScale);
  const [weighing, act] = useReducer(weighingReducer, null, (): Weighing => ({ ...NEW_WEIGHING, ...readStored<Weighing>(STORAGE_KEY) }));

  // The server's time of the last reading, and when it got here
  const latest = useRef({ t: 0, at: 0 });
  useEffect(() => {
    const receive = (next: ScaleFeed | null) => {
      setFeed(next);
      if (!next || next.lost) return;
      latest.current = { t: next.t, at: Date.now() };
      act({ type: 'reading', reading: next });
    };
    receive(currentScale());
    return onScale(receive);
  }, []);

  // Tick the ingredient once its weight is right and stays right
  const { current } = weighing;
  const target = targetOf(weighing);
  const settled = feed !== null && !feed.lost && weighing.steady && weighing.base !== null;
  const verdict = settled && target ? judge(poured(weighing), target.grams) : null;
  const delay = verdict === 'exact' || verdict === 'enough' ? TICK_AFTER_MS[verdict] : null;
  useEffect(() => {
    if (delay === null) return;
    const timer = window.setTimeout(() => {
      const { t, at } = latest.current;
      act({ type: 'accept', t: t + Date.now() - at });
    }, delay);
    return () => window.clearTimeout(timer);
  }, [delay, current]);

  useEffect(() => {
    if (weighing.steady) writeStored(STORAGE_KEY, weighing);
  }, [weighing]);

  const value = useMemo(() => ({ feed, weighing }), [feed, weighing]);
  return (
    <WeighActionContext.Provider value={act}>
      <ScaleContext.Provider value={value}>{children}</ScaleContext.Provider>
    </WeighActionContext.Provider>
  );
}
