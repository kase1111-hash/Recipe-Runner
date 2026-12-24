// Small JSON values in localStorage. Storage can be full, blocked or hold
// something unexpected, and none of that may stop the cooking.

const PREFIX = 'recipe_runner_';

export function readStored<T>(key: string): T | null {
  try {
    const stored = localStorage.getItem(PREFIX + key);
    const value: unknown = stored ? JSON.parse(stored) : null;
    return value !== null && typeof value === 'object' ? (value as T) : null;
  } catch {
    return null;
  }
}

export function writeStored<T>(key: string, value: T): void {
  try {
    localStorage.setItem(PREFIX + key, JSON.stringify(value));
  } catch {
    // Works without it until the next reload
  }
}

export function removeStored(key: string): void {
  try {
    localStorage.removeItem(PREFIX + key);
  } catch {
    // Nothing stored to remove
  }
}

// ============================================
// Step timers
// ============================================

export function timerKey(recipeId: string, stepIndex: number): string {
  return `timer:${recipeId}:${stepIndex}`;
}

/** A timer that is counting down, or ringing */
export function hasActiveTimers(recipeId: string, stepCount: number): boolean {
  return Array.from({ length: stepCount }, (_, i) => readStored<{ state: string }>(timerKey(recipeId, i))).some(
    (timer) => timer?.state === 'running' || timer?.state === 'complete'
  );
}

export function clearTimers(recipeId: string, stepCount: number): void {
  for (let i = 0; i < stepCount; i++) removeStored(timerKey(recipeId, i));
}
