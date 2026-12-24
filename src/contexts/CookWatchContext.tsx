/* eslint-disable react-refresh/only-export-components */
// Watches the probes for the recipe being cooked, and rings when something is
// ready. Lives above the screens, so it keeps watching while the cook asks the
// Chef something or looks at another recipe.

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useKeepAwake } from '../hooks/useKeepAwake';
import { getRecipeInCook } from '../services/currentCook';
import {
  analyseProbe,
  formatEta,
  goalOf,
  noticeText,
  probeResults,
  stillWaitingFor,
  type NoticeKind,
  type Reached,
  type WatchedProbe,
} from '../services/probeAnalysis';
import {
  availableSlots,
  continuesFrom,
  EMPTY_SETTINGS,
  movePlanSettings,
  planProbes,
  sameSpot,
  type ProbePlan,
} from '../services/probePlanner';
import { createAlarmSound, ensureNotificationPermission, showNotification, type AlarmSound } from '../services/notifications';
import { readStored, removeStored, writeStored } from '../services/storage';
import { formatTemp } from '../services/temperature';
import type { ProbePlanSettings, ProbeResult, ProbeSlot, Recipe } from '../types';
import { useProbes } from './ProbeContext';

// ============================================
// Types
// ============================================

export interface ProbeAlarm {
  key: string;
  probe: WatchedProbe;
  title: string;
  /** What it reads, and what to do now */
  detail: string;
}

/** What has happened so far with the probes in this cook. Kept in storage, so a reload loses nothing. */
interface CookRecord {
  recipeId: string;
  stepIndex: number;
  /** When the cook last moved to another step (this device's clock) */
  at: number;
  /** When each task's step was first reached, by task id (server clock) */
  opened: Record<string, number>;
  /** When "It's in" was tapped, by task id (server clock) */
  confirmed: Record<string, number>;
  /** Probes already in the food keep their job */
  pinned: Record<string, ProbeSlot>;
  /** Tasks that got there. The readings that showed it are thinned out later. */
  reached: Record<string, Reached>;
  /** Alarms the cook has stopped, and chimes that have sounded */
  handled: string[];
}

interface CookWatchState {
  plan: ProbePlan;
  watched: WatchedProbe[];
  alarms: ProbeAlarm[];
  /** The recipe being cooked, also while another screen is open */
  cooking: { recipe: Recipe; stepIndex: number } | null;
  /** Results of the cook that just finished */
  results: { recipeId: string; probes: ProbeResult[] } | null;
}

interface CookWatchActions {
  /** Called by the cooking screen, for the step it is showing */
  watchStep: (recipe: Recipe, stepIndex: number) => void;
  confirmIn: (taskId: string) => void;
  /** "It's in" was tapped by mistake, or the probe came out: start again */
  startOver: (taskId: string) => void;
  stopAlarm: () => void;
  finishCook: () => void;
  /** Forget the last cook, for a fresh start */
  resetCook: () => void;
}

const EMPTY_PLAN: ProbePlan = { probes: [], notes: [] };
const MINUTE = 60_000;
const STORAGE_KEY = 'probe_cook';
const SETTINGS_KEY = 'probe_plans';

const CookWatchContext = createContext<CookWatchState>({ plan: EMPTY_PLAN, watched: [], alarms: [], cooking: null, results: null });

const CookWatchActionsContext = createContext<CookWatchActions>({
  watchStep: () => {},
  confirmIn: () => {},
  startOver: () => {},
  stopAlarm: () => {},
  finishCook: () => {},
  resetCook: () => {},
});

interface PlanSettingsContextType {
  settingsFor: (recipeId: string) => ProbePlanSettings;
  saveSettings: (recipeId: string, settings: ProbePlanSettings) => void;
}

const PlanSettingsContext = createContext<PlanSettingsContextType>({
  settingsFor: () => EMPTY_SETTINGS,
  saveSettings: () => {},
});

export function useCookWatch() {
  return useContext(CookWatchContext);
}

export function useCookWatchActions() {
  return useContext(CookWatchActionsContext);
}

/** The probe plan for any recipe, with the user's changes to it */
export function useProbePlan(recipe: Recipe) {
  const { probes, owned } = useProbes();
  const { settingsFor, saveSettings } = useContext(PlanSettingsContext);
  const settings = settingsFor(recipe.id);
  // Readings arrive every second; only the set of probe numbers matters here
  const slotKey = availableSlots(owned, probes).join();
  const slots = useMemo(() => (slotKey ? (slotKey.split(',').map(Number) as ProbeSlot[]) : []), [slotKey]);
  const plan = useMemo(() => planProbes(recipe, slots, settings), [recipe, slots, settings]);
  const save = useCallback(
    (next: ProbePlanSettings) => saveSettings(recipe.id, next),
    [recipe.id, saveSettings]
  );
  return { plan, slots, settings, save };
}

/** After a recipe's steps were moved around: its probes follow (see movePlanSettings) */
export function useProbePlanMover() {
  const { settingsFor, saveSettings } = useContext(PlanSettingsContext);
  return useCallback(
    (recipeId: string, movedSteps: Map<number, number>) => {
      const settings = settingsFor(recipeId);
      if (settings !== EMPTY_SETTINGS) saveSettings(recipeId, movePlanSettings(settings, movedSteps));
    },
    [settingsFor, saveSettings]
  );
}

// ============================================
// Alarms
// ============================================

/** Worth a single sound even though nobody has to act this second */
const CHIME_NOTICES: NoticeKind[] = ['lost', 'fell-short', 'too-hot', 'not-heating', 'not-in-food'];

function capitalise(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** "Whole chicken is", "Pork chops are" */
function subject(food: string): string {
  return `${capitalise(food)} ${/[^sui]s$/i.test(food) ? 'are' : 'is'}`;
}

function readyDetail(probe: WatchedProbe, all: WatchedProbe[], unit: 'F' | 'C'): string {
  const { task, status } = probe;
  const reading = `Probe ${task.slot} reads ${formatTemp(status.currentC, unit)}.`;
  if (task.direction === 'fall') return `${reading} It has cooled to ${formatTemp(task.targetC, unit)}.`;

  const others = stillWaitingFor(probe, all);
  if (others.length > 0) {
    const waiting = others.map(({ task: other, status: { currentC, etaMinutes } }) => {
      const eta = etaMinutes === null ? '' : `, ${formatEta(etaMinutes)} to go`;
      return `Probe ${other.slot} (${other.spot}) is at ${formatTemp(currentC, unit)}${eta}`;
    });
    return `${reading} Keep cooking: ${waiting.join('; ')}. Cover the part that is done with foil so it doesn't dry out.`;
  }
  if (task.pullC < task.targetC) {
    return `${reading} Take it off the heat and leave the probe in. It should climb to ${formatTemp(task.targetC, unit)} as it rests.`;
  }
  return task.restStep !== null
    ? `${reading} Take it off the heat. Leave the probe in while it rests.`
    : `${reading} Take it off the heat.`;
}

function currentAlarms(watched: WatchedProbe[], unit: 'F' | 'C'): ProbeAlarm[] {
  return watched.flatMap((probe) => {
    const { task, status } = probe;
    if (status.reachedAt === null) return [];
    const ready: ProbeAlarm = {
      key: `${task.id}:ready`,
      probe,
      title: task.direction === 'fall'
        ? `${capitalise(task.food)}: cool enough`
        : task.role === 'main' || task.role === 'custom'
          ? `${subject(task.food)} ready`
          : `${capitalise(task.food)}: ${task.spot.split(',')[0]} is ready`,
      detail: readyDetail(probe, watched, unit),
    };
    if (status.phase !== 'over' || stillWaitingFor(probe, watched).length > 0) return [ready];
    return [
      ready,
      {
        key: `${task.id}:over`,
        probe,
        title: `${subject(task.food)} overcooking`,
        detail: `Probe ${task.slot} reads ${formatTemp(status.currentC, unit)}, past the ${formatTemp(task.targetC, unit)} target. Take it off the heat now.`,
      },
    ];
  });
}

// ============================================
// Provider
// ============================================

function newRecord(recipeId: string): CookRecord {
  return { recipeId, stepIndex: 0, at: 0, opened: {}, confirmed: {}, pinned: {}, reached: {}, handled: [] };
}

/** Longer ago than the slowest brisket: that cook is over */
const RECORD_KEPT_MS = 24 * 60 * MINUTE;

function loadRecord(): CookRecord | null {
  const stored = readStored<CookRecord>(STORAGE_KEY);
  return stored?.recipeId && Date.now() - (stored.at ?? 0) < RECORD_KEPT_MS ? { ...newRecord(stored.recipeId), ...stored } : null;
}

function without<T>(values: Record<string, T>, taskId: string): Record<string, T> {
  return Object.fromEntries(Object.entries(values).filter(([id]) => id !== taskId));
}

/** Alarms already stopped for a task count for nothing once it starts again */
function withoutTask(handled: string[], taskId: string): string[] {
  return handled.filter((key) => !key.startsWith(`${taskId}:`));
}

export function CookWatchProvider({ children }: { children: ReactNode }) {
  const { feed, probes, owned, serverNow, rescan, unit } = useProbes();
  const [cook, setCook] = useState<{ recipe: Recipe; stepIndex: number } | null>(null);
  const [record, setRecord] = useState<CookRecord>(() => newRecord(''));
  const [results, setResults] = useState<CookWatchState['results']>(null);
  const [allSettings, setAllSettings] = useState<Record<string, ProbePlanSettings>>(
    () => readStored(SETTINGS_KEY) ?? {}
  );

  const settingsFor = useCallback((recipeId: string) => allSettings[recipeId] ?? EMPTY_SETTINGS, [allSettings]);
  const saveSettings = useCallback((recipeId: string, settings: ProbePlanSettings) => {
    setAllSettings((current) => {
      const next = { ...current, [recipeId]: settings };
      writeStored(SETTINGS_KEY, next);
      return next;
    });
  }, []);
  const planSettings = useMemo(() => ({ settingsFor, saveSettings }), [settingsFor, saveSettings]);

  // The page may have been reloaded while another screen was open. The probes
  // in the oven need watching all the same.
  useEffect(() => {
    const stored = loadRecord();
    if (!stored) return;
    let current = true;
    getRecipeInCook(stored.recipeId).then(
      (found) => {
        if (!current || !found) return;
        setCook((active) => active ?? { recipe: found, stepIndex: stored.stepIndex });
        setRecord((active) => (active.recipeId ? active : stored));
      },
      () => {} // The cooking screen picks it up when it's opened
    );
    return () => {
      current = false;
    };
  }, []);

  // ---- What the probes say about this cook ----

  const slotKey = availableSlots(owned, probes).join();
  const settings = cook ? settingsFor(cook.recipe.id) : EMPTY_SETTINGS;
  const recipe = cook?.recipe ?? null;
  const stepIndex = cook?.stepIndex ?? -1;
  const plan = useMemo(() => {
    if (!recipe) return EMPTY_PLAN;
    const slots = slotKey ? (slotKey.split(',').map(Number) as ProbeSlot[]) : [];
    return planProbes(recipe, slots, settings, { stepIndex, pinned: record.pinned, done: Object.keys(record.reached) });
  }, [recipe, stepIndex, slotKey, settings, record.pinned, record.reached]);

  // Lost contact has to be noticed even though no reading arrives to say so
  const [now, setNow] = useState(serverNow);
  // A phone that was asleep hasn't heard anything for a while, and needs a
  // moment to catch up before that means something
  const lastLook = useRef(0);
  const awakeSince = useRef(0);
  useEffect(() => {
    if (!cook) return;
    const refresh = () => {
      const at = Date.now();
      if (at - lastLook.current > 15_000) awakeSince.current = at;
      lastLook.current = at;
      setNow(serverNow());
    };
    refresh();
    const timer = window.setInterval(refresh, 5_000);
    return () => window.clearInterval(timer);
  }, [cook, serverNow, probes]);

  const watched = useMemo(() => {
    const result: WatchedProbe[] = [];
    for (const task of plan.probes) {
      if (task.slot === null) continue;
      const device = probes.find((probe) => probe.slot === task.slot) ?? null;
      const before = continuesFrom(task, plan);
      const previous = before && result.find((other) => other.task.id === before.id);
      const since = previous
        ? previous.status.reachedAt
        : record.confirmed[task.id] ?? record.opened[task.id] ?? null;
      const confirmed = previous ? previous.status.isIn : record.confirmed[task.id] !== undefined;
      // The chicken warming up says nothing about milk that is to get the same probe
      const autoDetect = !plan.probes.some(
        (other) => other.slot === task.slot && !sameSpot(other, task) && record.opened[other.id] !== undefined
      );
      const status = analyseProbe(task, device, {
        now: Math.max(now, device?.reading?.t ?? 0),
        since,
        confirmed,
        wasIn: task.id in record.pinned,
        autoDetect,
        reached: record.reached[task.id],
      });
      result.push({ task, status });
    }
    return result;
  }, [plan, probes, record.confirmed, record.opened, record.pinned, record.reached, now]);

  // Remember what got to its goal. If that changes, the food was swapped, the
  // probe moved or the target raised, so its alarms have to ring again.
  useEffect(() => {
    const changed = watched.filter(({ task, status }) => status.reachedAt !== (record.reached[task.id]?.at ?? null));
    if (changed.length === 0) return;
    setRecord((current) => {
      const next = { ...current, reached: { ...current.reached } };
      for (const { task, status } of changed) {
        if (next.reached[task.id]) next.handled = withoutTask(next.handled, task.id);
        if (status.reachedAt === null) delete next.reached[task.id];
        else next.reached[task.id] = { at: status.reachedAt, goalC: goalOf(task), minutes: status.minutesToTarget };
      }
      return next;
    });
  }, [watched, record.reached]);

  // Don't let the screen go dark while something is in the oven
  useKeepAwake(watched.some(({ status }) => status.isIn && status.connected && status.reachedAt === null));

  // Note when each task's step comes up, and hold on to probes that are in
  useEffect(() => {
    if (!cook) return;
    const opened = plan.probes.filter(({ id, insertStep }) => insertStep <= cook.stepIndex && !(id in record.opened));
    const pinned = watched.filter(({ task, status }) => status.isIn && !(task.id in record.pinned));
    if (opened.length === 0 && pinned.length === 0) return;
    const at = serverNow();
    setRecord((current) => ({
      ...current,
      opened: { ...current.opened, ...Object.fromEntries(opened.map(({ id }) => [id, at])) },
      pinned: { ...current.pinned, ...Object.fromEntries(pinned.map(({ task }) => [task.id, task.slot!])) },
    }));
  }, [cook, plan, watched, record.opened, record.pinned, serverNow]);

  useEffect(() => {
    if (record.recipeId) writeStored(STORAGE_KEY, record);
  }, [record]);

  // ---- Ringing ----

  const alarms = useMemo(
    () => currentAlarms(watched, unit).filter(({ key }) => !record.handled.includes(key)),
    [watched, unit, record.handled]
  );

  const sound = useRef<AlarmSound | null>(null);
  useEffect(() => {
    sound.current = createAlarmSound();
    return () => {
      sound.current?.unload();
      sound.current = null;
    };
  }, []);

  const ringingFor = alarms.map(({ key }) => key).join();
  const latestAlarm = alarms[alarms.length - 1];
  useEffect(() => {
    if (!ringingFor) {
      sound.current?.stop();
      return;
    }
    sound.current?.start();
    showNotification(latestAlarm.title, latestAlarm.detail, 'recipe-runner-probe');
    // Only when what's ringing changes, not on every new reading
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ringingFor]);

  // One chime each for "nearly there" and for problems
  useEffect(() => {
    if (!cook) return;
    const chimes = watched.flatMap(({ task, status }) => [
      ...(status.phase === 'close'
        ? [{
            key: `${task.id}:close`,
            title: `${subject(task.food)} nearly there`,
            detail: `Probe ${task.slot} reads ${formatTemp(status.currentC, unit)}. Target ${formatTemp(task.pullC, unit)}.`,
          }]
        : []),
      ...status.notices
        .filter(({ kind }) => CHIME_NOTICES.includes(kind))
        .filter(({ kind }) => kind !== 'lost' || Date.now() - awakeSince.current > 15_000)
        .map((notice) => ({
          key: `${task.id}:${notice.kind}`,
          title: `Check ${task.food}`,
          detail: noticeText(notice, task, status, unit),
        })),
    ]).filter(({ key }) => !record.handled.includes(key));
    // Back in contact, so losing it again is news again
    const foundAgain = watched
      .filter(({ status }) => status.connected)
      .map(({ task }) => `${task.id}:lost`)
      .filter((key) => record.handled.includes(key));
    if (chimes.length === 0 && foundAgain.length === 0) return;
    if (chimes.length > 0) sound.current?.chime();
    for (const { title, detail } of chimes) showNotification(title, detail, 'recipe-runner-probe');
    setRecord((current) => ({
      ...current,
      handled: [...current.handled.filter((key) => !foundAgain.includes(key)), ...chimes.map(({ key }) => key)],
    }));
  }, [cook, watched, unit, record.handled]);

  // ---- Actions ----

  const latest = useRef({ alarms, watched, cook, feed, rescan, serverNow, record });
  useEffect(() => {
    latest.current = { alarms, watched, cook, feed, rescan, serverNow, record };
  });

  const actions = useMemo<CookWatchActions>(
    () => ({
      watchStep: (nextRecipe, nextStep) => {
        setCook({ recipe: nextRecipe, stepIndex: nextStep });
        setRecord((current) => {
          const known = [current, loadRecord()].find((record) => record?.recipeId === nextRecipe.id);
          return { ...(known ?? newRecord(nextRecipe.id)), stepIndex: nextStep, at: Date.now() };
        });
      },
      confirmIn: (taskId) => {
        // A tap is the moment to ask, and this is what the notifications are for
        void ensureNotificationPermission();
        const { feed: currentFeed, rescan: restart, serverNow: clock, record: soFar } = latest.current;
        // The simulated cook starts when the first pretend probe goes in
        if (currentFeed.source === 'demo' && Object.keys(soFar.confirmed).length === 0) void restart();
        const at = clock();
        setRecord((current) => ({
          ...current,
          confirmed: { ...current.confirmed, [taskId]: at },
          reached: without(current.reached, taskId),
          handled: withoutTask(current.handled, taskId),
        }));
      },
      startOver: (taskId) => {
        const at = latest.current.serverNow();
        setRecord((current) => ({
          ...current,
          opened: { ...current.opened, [taskId]: at },
          confirmed: without(current.confirmed, taskId),
          pinned: without(current.pinned, taskId),
          reached: without(current.reached, taskId),
          handled: withoutTask(current.handled, taskId),
        }));
      },
      stopAlarm: () => {
        const keys = latest.current.alarms.map(({ key }) => key);
        setRecord((current) => ({ ...current, handled: [...current.handled, ...keys] }));
      },
      finishCook: () => {
        const { cook: finished, watched: final } = latest.current;
        if (finished) setResults({ recipeId: finished.recipe.id, probes: probeResults(final) });
        setCook(null);
        setRecord(newRecord(''));
        removeStored(STORAGE_KEY);
      },
      resetCook: () => {
        setCook(null);
        setRecord(newRecord(''));
        setResults(null);
        removeStored(STORAGE_KEY);
      },
    }),
    []
  );

  const value = useMemo(
    () => ({ plan, watched, alarms, cooking: cook, results }),
    [plan, watched, alarms, cook, results]
  );

  return (
    <PlanSettingsContext.Provider value={planSettings}>
      <CookWatchActionsContext.Provider value={actions}>
        <CookWatchContext.Provider value={value}>{children}</CookWatchContext.Provider>
      </CookWatchActionsContext.Provider>
    </PlanSettingsContext.Provider>
  );
}
