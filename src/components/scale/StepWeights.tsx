import { useMemo } from 'react';
import { useScale } from '../../contexts';
import { stepOfTarget, weighTargets } from '../../services/ingredientWeights';
import type { Recipe } from '../../types';
import { WeighChip } from './WeighChip';

/** What goes in at this step, by weight. Nothing without a scale. */
export function StepWeights({ recipe, stepIndex }: { recipe: Recipe; stepIndex: number }) {
  const { feed } = useScale();
  const targets = useMemo(() => {
    const steps = stepOfTarget(recipe);
    return weighTargets(recipe).filter(({ key }) => steps[key] === stepIndex);
  }, [recipe, stepIndex]);
  if (!feed || targets.length === 0) return null;
  return (
    <div role="group" aria-label="Weights for this step" style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', marginTop: '1rem' }}>
      {targets.map((target) => <WeighChip key={target.key} target={target} showItem />)}
    </div>
  );
}
