// The weight, always in view while prepping and cooking. It follows along by
// itself; the buttons are only for when something is different from usual.

import { useScale, useWeighAction, useWeighingPlan } from '../../contexts';
import { useKeepAwake } from '../../hooks/useKeepAwake';
import { poured, targetOf } from '../../services/weighing';
import type { Recipe } from '../../types';
import { Button } from '../common';
import { PretendControls } from './PretendControls';
import { mayBeFood, scaleMessage, shownGrams, type Tone } from './text';

const COLOR: Record<Tone, string> = { calm: 'var(--text-primary)', good: 'var(--success-text)', bad: 'var(--warning-text)' };
const FILL: Record<Tone, string> = { calm: 'var(--accent-primary)', good: 'var(--success)', bad: 'var(--warning)' };

/** stepIndex null: prepping, so everything that matters is asked for */
export function ScaleBar({ recipe, stepIndex }: { recipe: Recipe; stepIndex: number | null }) {
  const { feed, weighing } = useScale();
  useWeighingPlan(recipe, stepIndex);
  const act = useWeighAction();
  // The screen mustn't go dark while your hands are full
  useKeepAwake(feed !== null && !feed.lost);
  if (!feed) return null;

  const target = targetOf(weighing);
  const { text, tone } = scaleMessage(feed, weighing);
  const grams = shownGrams(weighing);
  const started = target !== null && poured(weighing) > 2;
  const share = target ? Math.min(1, Math.max(0, poured(weighing) / target.grams)) : 0;

  return (
    <section className="scale-bar" aria-label="Kitchen scale">
      <div className="scale-main">
        <div className="scale-weight" style={{ color: feed.lost ? 'var(--text-muted)' : COLOR[tone] }}>
          {feed.lost ? '–' : <>{grams}<small>g</small></>}
        </div>
        <div className="scale-item">
          {target && <><span>{target.item}</span> <small>{target.grams} g</small></>}
        </div>
        <div
          role="status"
          // Not every gram while pouring, only when it is right or wrong
          aria-live={tone === 'calm' ? 'off' : 'polite'}
          className="scale-message"
          style={{ color: tone === 'calm' ? 'var(--text-secondary)' : COLOR[tone], fontWeight: tone === 'calm' ? 400 : 600 }}
        >
          {text}
        </div>
        <div className="scale-buttons">
          {target && mayBeFood(weighing) ? (
            <Button variant="secondary" size="sm" title="What is on the scale is the food itself" onClick={() => act({ type: 'notBowl' })}>No bowl</Button>
          ) : (
            <Button variant="secondary" size="sm" title="Count from here" onClick={() => act({ type: 'zero' })}>Zero</Button>
          )}
          {target && (
            <Button
              variant="secondary"
              size="sm"
              title={started ? 'Leave it at this weight and go on' : 'Go on without weighing this'}
              onClick={() => act(started ? { type: 'next' } : { type: 'skip', key: target.key })}
            >
              {started ? 'Keep' : 'Skip'}
            </Button>
          )}
        </div>
      </div>
      <div className="scale-track" aria-hidden="true">
        <div style={{ width: `${share * 100}%`, background: FILL[tone] }} />
      </div>
      {feed.kind === 'pretend' && <PretendControls bowl={feed.bowl} />}
    </section>
  );
}
