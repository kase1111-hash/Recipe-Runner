import { useState, useEffect, useRef, useCallback } from 'react';
import { Card, Button, Timer, ProgressBar } from '../common';
import { saveCookingSession, deleteCookingSession } from '../../db';
import { useCookWatchActions, useShortcut } from '../../contexts';
import { useKeepAwake } from '../../hooks/useKeepAwake';
import { readStored, timerKey } from '../../services/storage';
import type { SavedTimer } from '../common/Timer';
import { ProbePanel } from '../probes';
import { ScaleBar, StepWeights } from '../scale';
import type { Recipe, TimerState } from '../../types';

// A resumed session can point past the end of a recipe that has since been
// edited down to fewer steps
function clampStepIndex(index: number, stepCount: number): number {
  if (stepCount === 0) return 0;
  const whole = Number.isFinite(index) ? Math.floor(index) : 0;
  return Math.min(Math.max(0, whole), stepCount - 1);
}

interface StepExecutorProps {
  recipe: Recipe;
  checkedIngredients: string[];
  onComplete: () => void;
  onOpenChef: (stepIndex?: number) => void;
  onBack: () => void;
  initialStepIndex?: number;
  // Reports the step being cooked so the app can resume it after the user
  // leaves the executor (Exit, browser Back) and comes back
  onStepChange?: (stepIndex: number) => void;
}

export function StepExecutor({
  recipe,
  checkedIngredients,
  onComplete,
  onOpenChef,
  onBack,
  initialStepIndex = 0,
  onStepChange,
}: StepExecutorProps) {
  const [currentStepIndex, setCurrentStepIndex] = useState(() =>
    clampStepIndex(initialStepIndex, recipe.steps.length)
  );
  // State of each step's timer, by step index. Any timer that isn't idle
  // stays mounted after the user moves to another step, so it keeps counting
  // and still rings — passive steps are exactly when people move ahead.
  // Timers started before a reload or an exit are picked up again.
  const [timerStates, setTimerStates] = useState<Record<number, TimerState>>(() =>
    Object.fromEntries(
      recipe.steps.flatMap((_, idx) => {
        const saved = readStored<SavedTimer>(timerKey(recipe.id, idx));
        return saved?.state ? [[idx, saved.state]] : [];
      })
    )
  );

  const currentStep = recipe.steps[currentStepIndex];
  const isFirstStep = currentStepIndex === 0;
  const isLastStep = currentStepIndex === recipe.steps.length - 1;

  const handleTimerStateChange = useCallback((stepIndex: number, timerState: TimerState) => {
    setTimerStates((prev) => {
      const next = { ...prev };
      if (timerState === 'idle') {
        delete next[stepIndex];
      } else {
        next[stepIndex] = timerState;
      }
      return next;
    });
  }, []);

  // Save cooking session on every step change
  useEffect(() => {
    // Nothing to resume in a recipe without steps
    if (recipe.steps.length === 0) return;
    saveCookingSession({
      recipeId: recipe.id,
      cookbookId: recipe.cookbook_id,
      currentStepIndex,
      checkedIngredients,
      activeTimers: [],
      startedAt: new Date().toISOString(),
      notes: '',
      recipe,
    }).catch(() => {
      // Session save is best-effort
    });
  }, [currentStepIndex, recipe, checkedIngredients]);

  useEffect(() => {
    onStepChange?.(currentStepIndex);
  }, [currentStepIndex, onStepChange]);

  const { watchStep } = useCookWatchActions();
  useEffect(() => {
    if (recipe.steps.length > 0) watchStep(recipe, currentStepIndex);
  }, [watchStep, recipe, currentStepIndex]);

  // Floury hands can't keep tapping the screen awake
  useKeepAwake();

  // Each step starts at its title, not where the last one was scrolled to
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'instant' });
  }, [currentStepIndex]);

  // Swipe navigation for mobile
  const touchStartX = useRef<number | null>(null);
  const touchStartY = useRef<number | null>(null);

  const handleTouchStart = useCallback((e: React.TouchEvent) => {
    touchStartX.current = e.touches[0].clientX;
    touchStartY.current = e.touches[0].clientY;
  }, []);

  const handleTouchEnd = useCallback((e: React.TouchEvent) => {
    if (touchStartX.current === null || touchStartY.current === null) return;
    const deltaX = e.changedTouches[0].clientX - touchStartX.current;
    const deltaY = e.changedTouches[0].clientY - touchStartY.current;
    touchStartX.current = null;
    touchStartY.current = null;
    // Only trigger swipe if horizontal movement > 60px and > vertical movement
    if (Math.abs(deltaX) < 60 || Math.abs(deltaX) < Math.abs(deltaY)) return;
    if (deltaX < 0 && !isLastStep) {
      setCurrentStepIndex((prev) => prev + 1);
    } else if (deltaX > 0 && !isFirstStep) {
      setCurrentStepIndex((prev) => prev - 1);
    }
  }, [isFirstStep, isLastStep]);

  function goToNextStep() {
    if (!currentStep) return;
    if (isLastStep) {
      deleteCookingSession(recipe.id).catch(() => {});
      onComplete();
    } else {
      setCurrentStepIndex((prev) => prev + 1);
    }
  }

  function goToPreviousStep() {
    if (!isFirstStep) {
      setCurrentStepIndex((prev) => prev - 1);
    }
  }

  // Keyboard shortcuts (definitions live in KeyboardShortcuts context).
  // Registered before the empty-steps guard — hooks must not follow an
  // early return.
  useShortcut('cooking-next', goToNextStep, [currentStepIndex, isLastStep, recipe.id]);
  useShortcut('cooking-prev', goToPreviousStep, [currentStepIndex, isFirstStep]);
  useShortcut('cooking-chef', () => onOpenChef(currentStepIndex), [currentStepIndex, onOpenChef]);

  // Guard against empty steps array
  if (!currentStep) {
    return (
      <div style={{ padding: '2rem', textAlign: 'center' }}>
        <p>No steps available for this recipe.</p>
        <Button onClick={onBack}>← Go Back</Button>
      </div>
    );
  }

  // Started timers from other steps first (compact), then this step's own
  const timerStepIndices = recipe.steps
    .map((_, idx) => idx)
    .filter((idx) => idx !== currentStepIndex && recipe.steps[idx].timer_default && timerStates[idx]);
  if (currentStep.timer_default) {
    timerStepIndices.push(currentStepIndex);
  }

  const pageWidth = { width: 'min(1100px, 100%)', margin: '0 auto' };

  return (
    <div style={{ minHeight: '100dvh', background: 'var(--bg-secondary)', display: 'flex', flexDirection: 'column' }}>
      {/* Header */}
      <header
        className="cook-header"
        style={{
          background: 'var(--card-bg)',
          borderBottom: '1px solid var(--border-primary)',
          padding: 'calc(0.625rem + env(safe-area-inset-top)) var(--page-pad) 0.75rem',
        }}
      >
        <div style={{ ...pageWidth, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem' }}>
          <Button variant="ghost" onClick={onBack} style={{ paddingInline: '0.5rem', flexShrink: 0 }}>
            ← Exit
          </Button>
          <div style={{ textAlign: 'center', minWidth: 0 }}>
            <div style={{ fontSize: '0.875rem', color: 'var(--text-tertiary)' }}>
              Step {currentStepIndex + 1} of {recipe.steps.length}
            </div>
            <div
              style={{
                fontWeight: 600,
                color: 'var(--text-primary)',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
            >
              {recipe.name}
            </div>
          </div>
          <Button variant="ghost" onClick={() => onOpenChef(currentStepIndex)} style={{ paddingInline: '0.5rem', flexShrink: 0 }}>
            👨‍🍳 Help
          </Button>
        </div>
        <div style={{ ...pageWidth, marginTop: '0.5rem' }}>
          <ProgressBar value={currentStepIndex + 1} max={recipe.steps.length} showLabel={false} />
        </div>
        <div style={pageWidth}>
          <ScaleBar recipe={recipe} stepIndex={currentStepIndex} />
        </div>
      </header>

      {/* Main Content: one column on phones; on wide screens the probes and
          timers sit beside the instructions, so both stay in view */}
      <main
        className="cook-layout"
        onTouchStart={handleTouchStart}
        onTouchEnd={handleTouchEnd}
        style={{
          width: 'min(1100px + 2 * var(--page-pad), 100%)', // Lines up with the header
          margin: '0 auto',
          flex: 1,
          padding: 'var(--page-pad)',
          touchAction: 'pan-y',
        }}
      >
        <div className="cook-instructions">
          <Card>
            <h1 style={{ fontSize: 'clamp(1.375rem, 4.5vw, 1.75rem)', lineHeight: 1.25, fontWeight: 700, color: 'var(--text-primary)', margin: '0 0 0.375rem' }}>
              {currentStep.title}
            </h1>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.25rem 1rem', fontSize: '0.875rem', color: 'var(--text-tertiary)' }}>
              <span>⏱ {currentStep.time_display}</span>
              <span
                style={{
                  color: currentStep.type === 'active' ? 'var(--accent-primary)' : 'var(--text-tertiary)',
                  fontWeight: 500,
                }}
              >
                {currentStep.type === 'active' ? '🙌 Active' : '⏳ Passive'}
              </span>
            </div>
            <p style={{ fontSize: '1.1875rem', lineHeight: 1.65, color: 'var(--text-secondary)', margin: '1rem 0 0' }}>
              {currentStep.instruction}
            </p>
            <StepWeights recipe={recipe} stepIndex={currentStepIndex} />
          </Card>
        </div>

        <div className="cook-live">
          <ProbePanel recipe={recipe} stepIndex={currentStepIndex} />

          {/* Timers: the current step's at full size, plus a compact one for
              every other step whose timer has been started. They share this
              one parent and are keyed by step index, so a Timer keeps its
              state (and keeps running) as it switches between the two sizes. */}
          {timerStepIndices.length > 0 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
              {timerStepIndices.map((idx) => {
                const step = recipe.steps[idx];
                const isCurrent = idx === currentStepIndex;
                return (
                  <Timer
                    key={idx}
                    compact={!isCurrent}
                    label={isCurrent ? undefined : `Step ${idx + 1} · ${step.title}`}
                    defaultSeconds={step.timer_default ?? 0}
                    onStateChange={(timerState) => handleTimerStateChange(idx, timerState)}
                    storageKey={timerKey(recipe.id, idx)}
                  />
                );
              })}
            </div>
          )}
        </div>

        <div className="cook-extras">
          {currentStep.tip && (
            <Card style={{ padding: '1rem', background: 'var(--warning-bg)', border: '1px solid var(--warning-border)' }}>
              <div style={{ display: 'flex', gap: '0.75rem' }}>
                <span style={{ fontSize: '1.25rem' }}>💡</span>
                <p style={{ margin: 0, fontSize: '0.9375rem', color: 'var(--warning-text)', lineHeight: 1.5 }}>
                  {currentStep.tip}
                </p>
              </div>
            </Card>
          )}

          {currentStep.temperature && (
            <Card style={{ padding: '1rem', background: 'var(--error-bg)', border: '1px solid var(--error-border)' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
                <span style={{ fontSize: '1.5rem' }}>🌡️</span>
                <div>
                  <div style={{ fontWeight: 600, color: 'var(--error-text)' }}>
                    {currentStep.temperature.value}{currentStep.temperature.unit}
                  </div>
                  {currentStep.temperature.target && (
                    <div style={{ fontSize: '0.875rem', color: 'var(--error-text)' }}>
                      {currentStep.temperature.target}
                    </div>
                  )}
                </div>
              </div>
            </Card>
          )}

          {/* Safe Temperature (on last step) */}
          {isLastStep && recipe.safe_temp && (
            <Card style={{ padding: '1rem', background: 'var(--success-bg)', border: '1px solid var(--success-border)' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
                <span style={{ fontSize: '1.5rem' }}>✅</span>
                <div>
                  <div style={{ fontWeight: 600, color: 'var(--success-text)' }}>
                    Safe Internal Temperature: {recipe.safe_temp.value}{recipe.safe_temp.unit}
                  </div>
                  {recipe.safe_temp.location && (
                    <div style={{ fontSize: '0.875rem', color: 'var(--success-text)' }}>
                      Measure at: {recipe.safe_temp.location}
                    </div>
                  )}
                </div>
              </div>
            </Card>
          )}
        </div>
      </main>

      {/* Navigation Footer */}
      <footer
        style={{
          background: 'var(--card-bg)',
          borderTop: '1px solid var(--border-primary)',
          padding: '0.75rem var(--page-pad) calc(0.75rem + env(safe-area-inset-bottom))',
          position: 'sticky',
          bottom: 0,
          zIndex: 10,
        }}
      >
        <div style={{ ...pageWidth, display: 'flex', gap: '0.75rem' }}>
          <Button
            variant="secondary"
            onClick={goToPreviousStep}
            disabled={isFirstStep}
            style={{ minHeight: '3.25rem', flex: 1, paddingInline: '0.5rem', whiteSpace: 'nowrap' }}
          >
            ← Previous
          </Button>
          <Button onClick={goToNextStep} size="lg" style={{ minHeight: '3.25rem', flex: 2 }}>
            {isLastStep ? '✓ Done' : 'Next →'}
          </Button>
        </div>
      </footer>
    </div>
  );
}
