// Recipe page: which probe goes where, and how to change it

import { useState } from 'react';
import { Button, Card } from '../common';
import { useProbePlan, useProbes } from '../../contexts';
import { findFood, getFoodProfile, OTHER_FOOD } from '../../services/probeFoods';
import { continuesFrom, MAX_FOOD_C, withSlot, type ProbePlan } from '../../services/probePlanner';
import { formatTemp, formatTempDifference, fromCelsius, toCelsius } from '../../services/temperature';
import type { PlannedProbe, ProbePlanSettings, ProbeSlot, ProbeTask, Recipe, TemperatureUnit } from '../../types';
import { DemoNotice } from './DemoNotice';
import { ProbeBadge } from './ProbeBadge';
import { ProbeNotice } from './ProbeNotice';
import { capitalise, goalText, noteText } from './text';

const inputStyle = {
  padding: '0.5rem 0.625rem',
  border: '1px solid var(--input-border)',
  borderRadius: '0.5rem',
  background: 'var(--input-bg)',
  color: 'var(--text-primary)',
  fontSize: '1rem',
} as const;

const fieldLabel = { fontSize: '0.8125rem', fontWeight: 600, color: 'var(--text-secondary)', marginBottom: '0.375rem' } as const;

function Choice({ selected, onClick, children, label }: { selected: boolean; onClick: () => void; children: React.ReactNode; label?: string }) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      aria-label={label}
      onClick={onClick}
      style={{
        minHeight: '2.5rem',
        minWidth: '2.5rem',
        padding: '0.375rem 0.75rem',
        borderRadius: '0.5rem',
        border: `1px solid ${selected ? 'var(--accent-primary)' : 'var(--border-secondary)'}`,
        background: selected ? 'var(--accent-light)' : 'var(--card-bg)',
        color: 'var(--text-primary)',
        fontWeight: selected ? 600 : 400,
        fontSize: '0.875rem',
        cursor: 'pointer',
      }}
    >
      {children}
    </button>
  );
}

/** Keeps half-typed numbers to itself and reports only usable temperatures */
function TemperatureInput({ valueC, unit, label, onChange }: { valueC: number; unit: TemperatureUnit; label: string; onChange: (c: number) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const shown = draft ?? String(Math.round(fromCelsius(valueC, unit)));

  function commit() {
    const c = toCelsius(Number(draft), unit);
    if (draft?.trim() && Number.isFinite(c)) onChange(Math.min(MAX_FOOD_C, Math.max(0, c)));
    setDraft(null);
  }

  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.375rem' }}>
      <input
        type="number"
        inputMode="numeric"
        aria-label={label}
        value={shown}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commit();
        }}
        style={{ ...inputStyle, width: '5rem' }}
      />
      °{unit}
    </span>
  );
}

function PlanEditor({ probe, plan, slots, settings, save, unit }: {
  probe: PlannedProbe;
  plan: ProbePlan;
  slots: ProbeSlot[];
  settings: ProbePlanSettings;
  save: (settings: ProbePlanSettings) => void;
  unit: TemperatureUnit;
}) {
  const profile = getFoodProfile(probe.profile);
  const change = (update: ProbePlanSettings['tasks'][string]) =>
    save({ ...settings, tasks: { ...settings.tasks, [probe.id]: { ...settings.tasks[probe.id], ...update } } });

  function remove() {
    if (probe.role === 'custom') {
      save({ ...settings, custom: settings.custom.filter(({ id }) => id !== probe.id) });
    } else {
      change({ off: true });
    }
  }

  return (
    <div style={{ display: 'grid', gap: '1rem', marginTop: '0.75rem', padding: '0.875rem', borderRadius: '0.5rem', background: 'var(--bg-secondary)' }}>
      <div>
        <div style={fieldLabel}>Use probe</div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem' }}>
          {slots.map((slot) => (
            <Choice key={slot} label={`Probe ${slot}`} selected={probe.slot === slot} onClick={() => save(withSlot(settings, plan, probe.id, slot))}>
              {slot}
            </Choice>
          ))}
        </div>
      </div>

      <div>
        <div style={fieldLabel}>{probe.direction === 'fall' ? 'Cool to' : 'Cook to'}</div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', alignItems: 'center', color: 'var(--text-secondary)' }}>
          <TemperatureInput valueC={probe.targetC} unit={unit} label={`Target temperature for ${probe.food}`} onChange={(targetC) => change({ targetC })} />
          {probe.direction === 'rise' && profile.doneness.map(({ label, c }) => (
            <Choice key={label} selected={Math.abs(probe.targetC - c) < 0.3} onClick={() => change({ targetC: c })}>
              {label} {formatTemp(c, unit)}
            </Choice>
          ))}
        </div>
      </div>

      {probe.direction === 'rise' && profile.carryC >= 3 && (
        <label style={{ display: 'flex', gap: '0.625rem', alignItems: 'flex-start', fontSize: '0.875rem', color: 'var(--text-secondary)', cursor: 'pointer' }}>
          <input
            type="checkbox"
            checked={probe.pullC < probe.targetC}
            onChange={(e) => change({ pullEarly: e.target.checked })}
            style={{ width: '1.25rem', height: '1.25rem', flexShrink: 0 }}
          />
          <span>
            Take it out {formatTempDifference(profile.carryC, unit)} early. It keeps cooking while it rests, and the probe
            checks that it reaches {formatTemp(probe.targetC, unit)}.
          </span>
        </label>
      )}

      <div>
        <Button variant="secondary" size="sm" onClick={remove}>
          {probe.role === 'custom' ? 'Remove' : "Don't use a probe here"}
        </Button>
      </div>
    </div>
  );
}

function timing(probe: PlannedProbe, plan: ProbePlan): string {
  const insert = probe.insertStep + 1;
  if (continuesFrom(probe, plan)) return `Stays where it is for step ${insert}`;
  const until = probe.restStep !== null && probe.restStep > probe.doneStep ? `, stays in while it rests in step ${probe.restStep + 1}` : '';
  return `Goes in at step ${insert}${until}`;
}

function AddTask({ recipe, onAdd, unit }: { recipe: Recipe; onAdd: (task: ProbeTask) => void; unit: TemperatureUnit }) {
  const [open, setOpen] = useState(false);
  const [food, setFood] = useState('');
  const [step, setStep] = useState(0);
  const [direction, setDirection] = useState<'rise' | 'fall'>('rise');
  const [targetC, setTargetC] = useState<number | null>(null);

  if (!open) {
    return (
      <Button variant="secondary" size="sm" onClick={() => setOpen(true)}>
        + Watch something else
      </Button>
    );
  }

  const found = findFood(food)?.profile ?? OTHER_FOOD;
  const target = targetC ?? (direction === 'rise' ? found.targetC : 40);

  function add() {
    const id = `custom-${Date.now()}`;
    onAdd({
      id, food: food.trim(), profile: found.key, spot: found.spot, targetC: target, direction,
      safeC: direction === 'rise' ? found.safeC : null,
      insertStep: step, doneStep: step, restStep: null, ovenC: null, role: 'custom', group: id, suggested: false,
    });
    setOpen(false);
    setFood('');
    setTargetC(null);
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (food.trim()) add();
      }}
      style={{ display: 'grid', gap: '0.875rem', padding: '0.875rem', borderRadius: '0.5rem', background: 'var(--bg-secondary)' }}
    >
      <label>
        <div style={fieldLabel}>What should the probe watch?</div>
        <input
          autoFocus
          value={food}
          onChange={(e) => setFood(e.target.value)}
          placeholder="e.g. baked potatoes"
          style={{ ...inputStyle, width: '100%' }}
        />
      </label>
      <label>
        <div style={fieldLabel}>During</div>
        <select value={step} onChange={(e) => setStep(Number(e.target.value))} style={{ ...inputStyle, width: '100%' }}>
          {recipe.steps.map((item, index) => (
            <option key={index} value={index}>Step {index + 1}: {item.title}</option>
          ))}
        </select>
      </label>
      <div>
        <div style={fieldLabel}>Tell me when it</div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', alignItems: 'center', color: 'var(--text-secondary)' }}>
          <Choice selected={direction === 'rise'} onClick={() => setDirection('rise')}>Heats up to</Choice>
          <Choice selected={direction === 'fall'} onClick={() => setDirection('fall')}>Cools down to</Choice>
          <TemperatureInput valueC={target} unit={unit} label="Target temperature" onChange={setTargetC} />
        </div>
      </div>
      <div style={{ display: 'flex', gap: '0.5rem' }}>
        <Button type="submit" size="sm" disabled={!food.trim()}>Add</Button>
        <Button type="button" variant="ghost" size="sm" onClick={() => setOpen(false)}>Cancel</Button>
      </div>
    </form>
  );
}

export function ProbePlanCard({ recipe }: { recipe: Recipe }) {
  const { unit, owned } = useProbes();
  const { plan, slots, settings, save } = useProbePlan(recipe);
  const [editing, setEditing] = useState<string | null>(null);

  // Nobody with probes: the recipe's own safe temperature is enough
  if (owned === 0 || recipe.steps.length === 0) return null;

  const isOff = (probe: PlannedProbe) => settings.tasks[probe.id]?.off === true;
  const active = plan.probes.filter((probe) => !isOff(probe));
  const off = plan.probes.filter(isOff);

  return (
    <Card style={{ marginBottom: '1.5rem' }}>
      <h2 style={{ fontSize: '1.125rem', fontWeight: 600, color: 'var(--text-primary)' }}>Probe plan</h2>
      <p style={{ margin: '0.25rem 0 1rem', fontSize: '0.875rem', color: 'var(--text-tertiary)' }}>
        {active.length > 0
          ? 'You are told when each probe goes in, and an alarm rings when it is done.'
          : 'Nothing in this recipe needs a probe. You can still use one to watch something.'}
      </p>

      <div style={{ display: 'grid', gap: '1rem' }}>
        <DemoNotice />

        {active.map((probe) => (
          <div key={probe.id}>
            <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'flex-start' }}>
              <ProbeBadge slot={probe.slot} />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 600, color: 'var(--text-primary)' }}>
                  {capitalise(probe.food)}: {goalText(probe, unit)}
                </div>
                <div style={{ fontSize: '0.875rem', color: 'var(--text-secondary)' }}>{capitalise(probe.spot)}</div>
                <div style={{ fontSize: '0.8125rem', color: 'var(--text-tertiary)', marginTop: '0.125rem' }}>
                  {probe.slot === null ? 'No probe free for this one. Check it by hand.' : timing(probe, plan)}
                  {probe.suggested && '. Temperature suggested, not from the recipe'}
                </div>
                {probe.reusedAfter && (
                  <div style={{ fontSize: '0.8125rem', color: 'var(--text-tertiary)' }}>
                    Used in the {probe.reusedAfter} first, so wash it in between
                  </div>
                )}
              </div>
              <Button
                variant="ghost"
                size="sm"
                aria-expanded={editing === probe.id}
                aria-label={`Change probe for ${probe.food}, ${probe.spot}`}
                onClick={() => setEditing(editing === probe.id ? null : probe.id)}
              >
                {editing === probe.id ? 'Close' : 'Change'}
              </Button>
            </div>
            {probe.safeC !== null && probe.targetC < probe.safeC - 0.3 && (
              <div style={{ marginTop: '0.5rem' }}>
                <ProbeNotice level="warning">
                  {formatTemp(probe.targetC, unit)} is below the {formatTemp(probe.safeC, unit)} the USDA recommends for this food.
                </ProbeNotice>
              </div>
            )}
            {editing === probe.id && (
              <PlanEditor probe={probe} plan={plan} slots={slots} settings={settings} save={save} unit={unit} />
            )}
          </div>
        ))}

        {plan.notes.map((note) => (
          <ProbeNotice key={`${note.stepIndex}-${note.kind}`} level="info">{noteText(note, unit)}</ProbeNotice>
        ))}

        {off.map((probe) => (
          <div key={probe.id} style={{ display: 'flex', gap: '0.75rem', alignItems: 'center', justifyContent: 'space-between', fontSize: '0.875rem', color: 'var(--text-tertiary)' }}>
            <span>Not used: {probe.food}, {probe.spot}</span>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => save({ ...settings, tasks: { ...settings.tasks, [probe.id]: { ...settings.tasks[probe.id], off: false } } })}
            >
              Use
            </Button>
          </div>
        ))}

        <div>
          <AddTask recipe={recipe} unit={unit} onAdd={(task) => save({ ...settings, custom: [...settings.custom, task] })} />
        </div>
      </div>
    </Card>
  );
}
