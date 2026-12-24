// While a recipe is being cooked and another screen is open: the way back to
// it, and its step timers, which must ring wherever the cook is looking.

import { useEffect, useRef, useState } from 'react';
import { AlarmDialog, Button } from '../common';
import type { SavedTimer } from '../common/Timer';
import { useCookWatch } from '../../contexts';
import { useKeepAwake } from '../../hooks/useKeepAwake';
import { createAlarmSound, showNotification, type AlarmSound } from '../../services/notifications';
import { readStored, timerKey, writeStored } from '../../services/storage';
import type { Recipe } from '../../types';

interface CookingBarProps {
  onReturn: (recipe: Recipe, stepIndex: number) => void;
  onEnd: (recipe: Recipe) => void;
}

function savedTimers(recipe: Recipe): { index: number; key: string; timer: SavedTimer }[] {
  return recipe.steps.flatMap((_, index) => {
    const key = timerKey(recipe.id, index);
    const timer = readStored<SavedTimer>(key);
    return timer ? [{ index, key, timer }] : [];
  });
}

/** Rings the saved timers that run out. The cooking screen's own Timer takes over when it opens. */
function useTimersElsewhere(recipe: Recipe) {
  const [ringing, setRinging] = useState<number[]>([]);
  const [running, setRunning] = useState(false);
  const sound = useRef<AlarmSound | null>(null);

  useEffect(() => {
    sound.current = createAlarmSound();
    return () => {
      sound.current?.unload();
      sound.current = null;
    };
  }, []);

  useEffect(() => {
    const check = () => {
      for (const { index, key, timer } of savedTimers(recipe)) {
        if (timer.state !== 'running' || timer.endAt === null || timer.endAt > Date.now()) continue;
        writeStored<SavedTimer>(key, { ...timer, state: 'complete', remainingSeconds: 0, endAt: null, completedAt: timer.endAt });
        showNotification('Timer Complete!', `${recipe.steps[index].title} is done`);
      }
      const timers = savedTimers(recipe);
      const due = timers.filter(({ timer }) => timer.state === 'complete').map(({ index }) => index);
      setRinging((current) => (current.join() === due.join() ? current : due));
      setRunning(timers.some(({ timer }) => timer.state === 'running'));
    };
    check();
    const interval = window.setInterval(check, 1_000);
    return () => window.clearInterval(interval);
  }, [recipe]);

  const isRinging = ringing.length > 0;
  useEffect(() => {
    if (isRinging) sound.current?.start();
    else sound.current?.stop();
  }, [isRinging]);

  const stop = () => {
    for (const { key, timer } of savedTimers(recipe)) {
      if (timer.state === 'complete') writeStored<SavedTimer>(key, { ...timer, state: 'overtime' });
    }
    setRinging([]);
  };
  return { ringing, running, stop };
}

function ActiveCookingBar({ recipe, stepIndex, onReturn, onEnd }: CookingBarProps & { recipe: Recipe; stepIndex: number }) {
  const { ringing, running, stop } = useTimersElsewhere(recipe);
  useKeepAwake(running);
  const back = () => onReturn(recipe, stepIndex);

  return (
    <>
      <div
        role="region"
        aria-label="Cooking now"
        style={{
          display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem 1rem',
          padding: '0.625rem var(--page-pad)', background: 'var(--accent-light)', borderBottom: '1px solid var(--accent-primary)',
        }}
      >
        <div style={{ minWidth: 0, color: 'var(--text-primary)' }}>
          <strong>Cooking {recipe.name}</strong>, step {stepIndex + 1} of {recipe.steps.length}
        </div>
        <div style={{ display: 'flex', gap: '0.5rem' }}>
          <Button size="sm" onClick={back}>Back to cooking</Button>
          <Button size="sm" variant="ghost" onClick={() => onEnd(recipe)}>Stop cooking</Button>
        </div>
      </div>
      {ringing.length > 0 && (
        <AlarmDialog
          label="Timer alarm"
          onStop={stop}
          action={<Button variant="secondary" onClick={() => { stop(); back(); }}>Stop and go back to cooking</Button>}
        >
          {ringing.map((index) => (
            <div key={index}>
              <h2 style={{ fontSize: '1.25rem', color: 'var(--text-primary)' }}>{recipe.steps[index].title}: time is up</h2>
              <p style={{ marginTop: '0.25rem', color: 'var(--text-secondary)' }}>Step {index + 1} of {recipe.name}</p>
            </div>
          ))}
        </AlarmDialog>
      )}
    </>
  );
}

export function CookingBar(props: CookingBarProps) {
  const { cooking } = useCookWatch();
  return cooking ? <ActiveCookingBar key={cooking.recipe.id} {...cooking} {...props} /> : null;
}
