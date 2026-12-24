// The scale's weight as the kitchen server sends it, over the same connection
// as the probe readings (see ProbeContext).

import type { ScaleReading } from './weighing';

export interface ScaleState extends ScaleReading {
  kind: 'pretend';
  /** Pretend scale only: whether its bowl is on */
  bowl: boolean;
}

export interface ScaleFeed extends ScaleState {
  /** The connection is gone, so the weight may be out of date */
  lost: boolean;
}

let feed: ScaleFeed | null = null;
const listeners = new Set<(feed: ScaleFeed | null) => void>();

function publish(next: ScaleFeed | null) {
  feed = next;
  for (const listener of listeners) listener(next);
}

/** null: there is no scale */
export function scaleSays(state: ScaleState | null): void {
  publish(state && { ...state, lost: false });
}

export function scaleLost(): void {
  if (feed && !feed.lost) publish({ ...feed, lost: true });
}

export function currentScale(): ScaleFeed | null {
  return feed;
}

export function onScale(listener: (feed: ScaleFeed | null) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

async function send(path: string, method: string, body: unknown): Promise<boolean> {
  try {
    const response = await fetch(path, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return response.ok;
  } catch {
    return false;
  }
}

/** For every device at once. Returns whether it worked. */
export function switchPretendScale(on: boolean): Promise<boolean> {
  return send('/api/scale', 'PUT', { on });
}

/** Put the pretend bowl on or take everything off, or pour in or spoon out some grams */
export function pretendScale(change: { bowl: boolean } | { add: number }): void {
  void send('/api/scale/pretend', 'POST', change);
}
