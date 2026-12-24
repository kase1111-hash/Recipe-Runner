/* eslint-disable react-refresh/only-export-components */
// Live ChefIQ probe readings from the kitchen server (server/kitchen.mjs).
// Without that server (plain static hosting, or it isn't running) everything
// still works, only without readings.

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { getPreferences, savePreferences } from '../db';
import { serverHasVersion, serverLost } from '../services/librarySync';
import { scaleLost, scaleSays } from '../services/scaleFeed';
import type { ProbeDevice, ProbeReading, ProbeSample, ProbeSlot, TemperatureUnit } from '../types';

export type ProbeFeedStatus =
  | 'connecting'    // To the kitchen server
  | 'no-server'
  // From here on, as reported by the server
  | 'off' | 'starting' | 'scanning' | 'blocked' | 'unavailable' | 'restarting';

/** Reading the probes through the Smart Hub (server/hub.mjs); null when that isn't set up */
export type HubFeed = { status: 'connecting' | 'connected' | 'offline' | 'signed-out'; message: string | null } | null;

export interface ProbeFeed {
  source: 'bluetooth' | 'demo' | 'off' | null;
  status: ProbeFeedStatus;
  message: string | null;
  hub: HubFeed;
}

interface ProbeContextType {
  feed: ProbeFeed;
  probes: ProbeDevice[];
  /** The server's clock, which all readings are stamped with */
  serverNow: () => number;
  assignSlot: (id: string, slot: ProbeSlot | null) => Promise<void>;
  forgetProbe: (id: string) => Promise<void>;
  rescan: () => Promise<void>;
  unit: TemperatureUnit;
  setUnit: (unit: TemperatureUnit) => void;
  owned: number;
  setOwned: (owned: number) => void;
}

interface ServerProbe extends Omit<ProbeDevice, 'history'> {
  history?: ProbeSample[];
}

interface ServerView {
  source: 'bluetooth' | 'demo' | 'off';
  status: ProbeFeedStatus;
  message: string | null;
  hub?: HubFeed;
  now: number;
  probes: ServerProbe[];
}

const HISTORY_INTERVAL_MS = 10_000;
const HISTORY_MAX = 6_000;

const nothing = async () => {};

const ProbeContext = createContext<ProbeContextType>({
  feed: { source: null, status: 'no-server', message: null, hub: null },
  probes: [],
  serverNow: Date.now,
  assignSlot: nothing,
  forgetProbe: nothing,
  rescan: nothing,
  unit: 'F',
  setUnit: () => {},
  owned: 2,
  setOwned: () => {},
});

export function useProbes() {
  return useContext(ProbeContext);
}

/** Updates carry only the latest reading; the history is built up here */
function extendHistory(history: ProbeSample[], reading: ProbeReading | null): ProbeSample[] {
  if (!reading) return history;
  const last = history[history.length - 1];
  if (last && reading.t - last[0] < HISTORY_INTERVAL_MS) return history;
  return [...history.slice(-HISTORY_MAX), [reading.t, reading.foodC, reading.ambientC]];
}

function mergeProbes(current: ProbeDevice[], incoming: ServerProbe[]): ProbeDevice[] {
  return incoming.map((probe) => ({
    ...probe,
    history: probe.history ?? extendHistory(current.find(({ id }) => id === probe.id)?.history ?? [], probe.reading),
  }));
}

async function send(path: string, method: string, body?: unknown): Promise<ServerView | null> {
  try {
    const response = await fetch(path, {
      method,
      headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return response.ok ? await response.json() : null;
  } catch {
    return null; // The live stream already shows when the server is gone
  }
}

export function ProbeProvider({ children }: { children: ReactNode }) {
  const [feed, setFeed] = useState<ProbeFeed>({ source: null, status: 'connecting', message: null, hub: null });
  const [probes, setProbes] = useState<ProbeDevice[]>([]);
  const [clockOffset, setClockOffset] = useState(0);
  const [unit, setUnitState] = useState(() => getPreferences().temperature_unit);
  const [owned, setOwnedState] = useState(() => getPreferences().probes_owned);

  const receive = useCallback((view: ServerView) => {
    setFeed({ source: view.source, status: view.status, message: view.message, hub: view.hub ?? null });
    setProbes((current) => mergeProbes(current, view.probes));
    setClockOffset((current) => {
      const offset = view.now - Date.now();
      // Ignore network jitter, so the clock doesn't twitch
      return Math.abs(offset - current) > 1_000 ? offset : current;
    });
  }, []);

  useEffect(() => {
    if (typeof EventSource === 'undefined') return;
    let source: EventSource;
    let retry: number | undefined;
    let everConnected = false;

    const connect = () => {
      source = new EventSource('/api/probes/stream');
      const onView = (event: MessageEvent<string>) => {
        everConnected = true;
        receive(JSON.parse(event.data));
      };
      source.addEventListener('snapshot', onView);
      source.addEventListener('update', onView);
      // The same connection brings the scale's weight, and word of library changes on other devices
      source.addEventListener('scale', (event: MessageEvent<string>) => scaleSays(JSON.parse(event.data)));
      source.addEventListener('library', (event: MessageEvent<string>) => serverHasVersion(JSON.parse(event.data)));
      source.onerror = () => {
        serverLost();
        scaleLost();
        setFeed({ source: null, status: 'no-server', message: null, hub: null });
        // The browser reconnects by itself after a dropped connection, but
        // gives up when the answer isn't an event stream
        if (source.readyState === EventSource.CLOSED) {
          retry = window.setTimeout(connect, everConnected ? 5_000 : 60_000);
        }
      };
    };
    connect();
    return () => {
      window.clearTimeout(retry);
      source.close();
    };
  }, [receive]);

  const change = useCallback(
    async (path: string, method: string, body?: unknown) => {
      const view = await send(path, method, body);
      if (view?.probes) receive(view);
    },
    [receive]
  );

  const value = useMemo<ProbeContextType>(
    () => ({
      feed,
      probes,
      serverNow: () => Date.now() + clockOffset,
      assignSlot: (id, slot) => change(`/api/probes/${encodeURIComponent(id)}`, 'PUT', { slot }),
      forgetProbe: (id) => change(`/api/probes/${encodeURIComponent(id)}`, 'DELETE'),
      rescan: () => change('/api/probes/rescan', 'POST'),
      unit,
      setUnit: (next) => {
        setUnitState(next);
        savePreferences({ temperature_unit: next });
      },
      owned,
      setOwned: (next) => {
        setOwnedState(next);
        savePreferences({ probes_owned: next });
      },
    }),
    [feed, probes, clockOffset, change, unit, owned]
  );

  return <ProbeContext.Provider value={value}>{children}</ProbeContext.Provider>;
}
