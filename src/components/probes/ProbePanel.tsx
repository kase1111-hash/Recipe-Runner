// Cooking screen: tells the cook which probe goes in where, then follows it live

import { Button, Card } from '../common';
import { useCookWatch, useCookWatchActions, useProbes } from '../../contexts';
import { formatEta, noticeText, stillWaitingFor, type WatchedProbe } from '../../services/probeAnalysis';
import { continuesFrom, type ProbePlan } from '../../services/probePlanner';
import { formatTemp } from '../../services/temperature';
import type { PlannedProbe, Recipe, TemperatureUnit } from '../../types';
import { DemoNotice } from './DemoNotice';
import { ProbeBadge } from './ProbeBadge';
import { ProbeChart } from './ProbeChart';
import { ProbeNotice } from './ProbeNotice';
import { capitalise, connectionOf, goalText, noteText } from './text';

function lastStep(task: PlannedProbe): number {
  return Math.max(task.doneStep, task.restStep ?? 0);
}

/** What the cook should see about a probe on this step */
function isRelevant({ task, status }: WatchedProbe, stepIndex: number, plan: ProbePlan, all: WatchedProbe[]): boolean {
  const stillCooking = status.isIn && status.reachedAt === null;
  // One probe, two jobs in a row (heat the milk, then cool it): show the current one
  const before = continuesFrom(task, plan);
  if (before && all.find((other) => other.task.id === before.id)?.status.reachedAt === null) return false;
  const next = plan.probes.find((other) => continuesFrom(other, plan)?.id === task.id);
  if (next && status.reachedAt !== null && stepIndex >= next.insertStep) return false;

  if (stepIndex < task.insertStep) return false;
  return stepIndex <= lastStep(task) || stillCooking;
}

function headline(probe: WatchedProbe, all: WatchedProbe[], unit: TemperatureUnit, now: number): string {
  const { task, status } = probe;
  const goal = formatTemp(task.targetC, unit);
  switch (status.phase) {
    case 'waiting':
    case 'working':
    case 'close': {
      if (!status.connected) return 'Waiting to hear from the probe';
      if (status.etaMinutes === null) return 'Too early to say how long';
      const at = new Date(now + status.etaMinutes * 60_000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
      const eta = capitalise(formatEta(status.etaMinutes));
      return status.etaMinutes < 1 ? `${eta} to go` : `${eta} to go, around ${at}`;
    }
    case 'over':
      return 'Past its target. Take it off the heat';
    case 'resting':
      if (status.peakC !== null && status.peakC < task.targetC - 0.3) return `Resting, and still climbing to ${goal}`;
      return `Resting. Reached ${formatTemp(status.peakC, unit)}`;
    case 'ready': {
      if (task.direction === 'fall') return `Cooled to ${goal}. Go to the next step`;
      const waiting = stillWaitingFor(probe, all);
      if (waiting.length > 0) return `This part is done. Keep cooking for probe ${waiting.map(({ task: other }) => other.slot).join(' and ')}`;
      return task.pullC < task.targetC ? `Take it out now and leave the probe in` : 'Ready. Take it off the heat';
    }
  }
}

function InsertCard({ probe }: { probe: WatchedProbe }) {
  const { probes, feed, serverNow, unit } = useProbes();
  const { confirmIn } = useCookWatchActions();
  const { task, status } = probe;
  const connection = connectionOf(probes.find(({ slot }) => slot === task.slot) ?? null, feed, serverNow());
  const liquid = task.profile === 'liquid';

  return (
    <Card style={{ border: '2px solid var(--accent-primary)' }}>
      <div style={{ display: 'flex', gap: '0.875rem', alignItems: 'flex-start' }}>
        <ProbeBadge slot={task.slot} size="3rem" />
        <div style={{ flex: 1, minWidth: 0 }}>
          <h2 style={{ fontSize: '1.125rem', fontWeight: 700, color: 'var(--text-primary)' }}>
            Put probe {task.slot} in the {task.food}
          </h2>
          <p style={{ marginTop: '0.25rem', color: 'var(--text-secondary)' }}>
            {capitalise(task.spot)}.{!liquid && ' Push it in up to the line, so no metal shows.'}
          </p>
          {task.reusedAfter && (
            <p style={{ marginTop: '0.25rem', color: 'var(--text-secondary)' }}>
              It was in the {task.reusedAfter}, so wash it with hot soapy water first.
            </p>
          )}
          <p style={{ marginTop: '0.375rem', fontSize: '0.875rem', color: connection.ok ? 'var(--text-tertiary)' : 'var(--warning-text)' }}>
            Alarm at {goalText(task, unit)}. {connection.ok ? `${connection.text}, reads ${formatTemp(status.currentC, unit)} now` : connection.text}
          </p>
        </div>
      </div>
      <Button size="lg" onClick={() => confirmIn(task.id)} style={{ width: '100%', marginTop: '1rem' }}>
        Probe {task.slot} is in
      </Button>
    </Card>
  );
}

const PROGRESS_COLOR = { waiting: '--progress-bar', working: '--progress-bar', close: '--progress-bar', ready: '--success', resting: '--success', over: '--error' } as const;

function LiveCard({ probe, all }: { probe: WatchedProbe; all: WatchedProbe[] }) {
  const { probes, serverNow, unit } = useProbes();
  const { startOver } = useCookWatchActions();
  const { task, status } = probe;
  const tips = probes.find(({ slot }) => slot === task.slot)?.reading?.tipsC.filter((tip) => tip !== null) ?? [];
  const done = status.reachedAt !== null;

  return (
    <Card
      style={{
        border: `1px solid ${status.phase === 'over' ? 'var(--error)' : done ? 'var(--success-border)' : 'var(--card-border)'}`,
      }}
    >
      <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'flex-start' }}>
        <ProbeBadge slot={task.slot} />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontWeight: 600, color: 'var(--text-primary)' }}>{capitalise(task.food)}</div>
          <div style={{ fontSize: '0.875rem', color: 'var(--text-tertiary)' }}>{capitalise(task.spot)}</div>
        </div>
        <div style={{ textAlign: 'right', flexShrink: 0 }}>
          <div style={{ fontSize: '2.25rem', lineHeight: 1, fontWeight: 700, fontVariantNumeric: 'tabular-nums', color: status.connected ? 'var(--text-primary)' : 'var(--text-tertiary)' }}>
            {formatTemp(status.currentC, unit)}
          </div>
          <div style={{ fontSize: '0.875rem', color: 'var(--text-tertiary)' }}>target {formatTemp(task.pullC, unit)}</div>
        </div>
      </div>

      <div
        role="progressbar"
        aria-label={`Probe ${task.slot} progress`}
        aria-valuenow={Math.round(status.progress)}
        aria-valuemin={0}
        aria-valuemax={100}
        style={{ height: '0.625rem', borderRadius: '0.3125rem', background: 'var(--progress-track)', overflow: 'hidden', margin: '0.875rem 0 0.5rem' }}
      >
        <div style={{ width: `${status.progress}%`, height: '100%', background: `var(${PROGRESS_COLOR[status.phase]})`, transition: 'width 0.5s' }} />
      </div>

      <div style={{ fontWeight: 600, color: status.phase === 'over' ? 'var(--error)' : 'var(--text-primary)' }}>
        {headline(probe, all, unit, serverNow())}
      </div>
      {status.ambientC !== null && status.phase !== 'resting' && (
        <div style={{ fontSize: '0.875rem', color: 'var(--text-tertiary)' }}>
          Air around it {formatTemp(status.ambientC, unit)}
          {task.ovenC !== null && `, oven set to ${formatTemp(task.ovenC, unit)}`}
        </div>
      )}
      {done && status.safe && task.safeC !== null && (
        <div style={{ fontSize: '0.875rem', color: 'var(--success-text)' }}>
          ✓ Reached the USDA safe temperature, {formatTemp(task.safeC, unit)}
        </div>
      )}

      {status.notices.length > 0 && (
        <div style={{ display: 'grid', gap: '0.5rem', marginTop: '0.75rem' }}>
          {status.notices.map((notice) => (
            <ProbeNotice key={notice.kind} level={notice.level}>{noticeText(notice, task, status, unit)}</ProbeNotice>
          ))}
        </div>
      )}

      <details style={{ marginTop: '0.5rem' }}>
        <summary style={{ cursor: 'pointer', padding: '0.5rem 0', fontSize: '0.875rem', color: 'var(--text-secondary)' }}>
          Chart and sensors
        </summary>
        <ProbeChart samples={status.samples} targetC={task.pullC} unit={unit} label={`Probe ${task.slot}, food temperature`} />
        {tips.length > 1 && (
          <p style={{ margin: '0.5rem 0 0', fontSize: '0.875rem', color: 'var(--text-secondary)' }}>
            Sensors along the probe: {tips.map((tip) => formatTemp(tip, unit)).join(', ')}. ChefIQ works out the food temperature from these.
          </p>
        )}
        <Button variant="ghost" size="sm" onClick={() => startOver(task.id)} style={{ marginTop: '0.5rem' }}>
          {done ? 'Use this probe again (next batch, or moved)' : 'This probe is not in the food'}
        </Button>
      </details>
    </Card>
  );
}

export function ProbePanel({ recipe, stepIndex }: { recipe: Recipe; stepIndex: number }) {
  const { owned, unit } = useProbes();
  const { plan, watched } = useCookWatch();
  if (owned === 0) return null;

  const relevant = watched.filter((probe) => isRelevant(probe, stepIndex, plan, watched));
  const byHand = plan.probes.filter(
    (task) => task.slot === null && task.doneStep === stepIndex && (task.role === 'main' || task.role === 'custom')
  );
  const notes = plan.notes.filter((note) => note.stepIndex === stepIndex);
  const comingUp = watched.filter(({ task, status }) => task.insertStep === stepIndex + 1 && !status.isIn && !continuesFrom(task, plan));
  if (relevant.length + byHand.length + notes.length + comingUp.length === 0) return null;

  return (
    <section aria-label="Probes" style={{ display: 'grid', gap: '1rem' }}>
      {relevant.length > 0 && <DemoNotice />}
      {relevant.filter(({ status }) => !status.isIn).map((probe) => <InsertCard key={probe.task.id} probe={probe} />)}
      {relevant.filter(({ status }) => status.isIn).map((probe) => <LiveCard key={probe.task.id} probe={probe} all={watched} />)}
      {byHand.map((task) => (
        <ProbeNotice key={task.id} level="info">
          No probe is free for the {task.food}. Check it by hand at {task.spot}: {goalText(task, unit)}.
        </ProbeNotice>
      ))}
      {notes.map((note) => <ProbeNotice key={note.kind} level="info">{noteText(note, unit)}</ProbeNotice>)}
      {comingUp.length > 0 && (
        <p style={{ fontSize: '0.875rem', color: 'var(--text-tertiary)' }}>
          Next step: {comingUp.map(({ task }) => `probe ${task.slot} goes in the ${task.food}`).join(', ')}.
          {recipe.steps[stepIndex + 1]?.type === 'passive' ? '' : ' Have it ready.'}
        </p>
      )}
    </section>
  );
}
