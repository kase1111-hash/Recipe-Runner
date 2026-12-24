import { useScale, useWeighAction } from '../../contexts';
import type { WeighTarget } from '../../services/ingredientWeights';
import { judge } from '../../services/weighing';
import { weighedText } from './text';

/** An ingredient's weight. Tap it to weigh that one now, or again. */
export function WeighChip({ target, showItem = false }: { target: WeighTarget; showItem?: boolean }) {
  const { weighing } = useScale();
  const act = useWeighAction();
  const { key, item, grams, matters } = target;
  const weighed = weighing.done[key];
  const isCurrent = weighing.current === key;
  const verdict = weighed ? judge(weighed.grams, weighed.target) : null;
  const isOff = verdict === 'short' || verdict === 'over';
  const look = isOff ? 'off' : weighed ? 'done' : isCurrent ? 'current' : matters ? 'asked' : 'extra';
  const amount = weighed ? weighedText(weighed) : `${grams} g`;

  return (
    <button
      type="button"
      className={`weigh-chip weigh-${look}`}
      aria-pressed={isCurrent}
      aria-label={weighed ? `${item}: ${amount}. Weigh again` : `Weigh ${item}, ${amount}`}
      onClick={() => act({ type: 'choose', key })}
    >
      <span aria-hidden="true">{isOff ? '⚠️' : weighed ? '✓' : '⚖️'}</span>
      {showItem && <span>{item}</span>}
      <strong>{amount}</strong>
      {isCurrent && !weighed && <span>on the scale now</span>}
    </button>
  );
}
