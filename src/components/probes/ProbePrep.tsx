// Prep screen: get the probes this recipe needs charged, awake and to hand

import { Card } from '../common';
import { useProbePlan, useProbes } from '../../contexts';
import type { ProbeSlot, Recipe } from '../../types';
import { formatTemp } from '../../services/temperature';
import { DemoNotice } from './DemoNotice';
import { ProbeBadge } from './ProbeBadge';
import { capitalise, connectionOf } from './text';

export function ProbePrep({ recipe }: { recipe: Recipe }) {
  const { probes, feed, serverNow, unit, owned } = useProbes();
  const { plan, settings } = useProbePlan(recipe);
  const needed = plan.probes.filter((probe) => probe.slot !== null && !settings.tasks[probe.id]?.off);
  if (owned === 0 || needed.length === 0) return null;

  const slots = [...new Set(needed.map((probe) => probe.slot as ProbeSlot))].sort((a, b) => a - b);
  const now = serverNow();
  // One problem with the connection affects them all, so say it once
  const connections = slots.map((slot) => connectionOf(probes.find((probe) => probe.slot === slot) ?? null, feed, now));
  const shared = (feed.status !== 'scanning' || feed.hub?.message) && connections.every(({ ok }) => !ok) ? connections[0].text : null;

  return (
    <Card style={{ marginBottom: '1.5rem' }}>
      <h2 style={{ fontSize: '1.125rem', fontWeight: 600, color: 'var(--text-primary)' }}>Get your probes ready</h2>
      <p style={{ margin: '0.25rem 0 1rem', fontSize: '0.875rem', color: 'var(--text-tertiary)' }}>
        Take {slots.length === 1 ? 'it' : 'them'} out of the hub, clean and dry. The step will tell you when each one goes in.
      </p>
      <div style={{ display: 'grid', gap: '0.875rem' }}>
        <DemoNotice />
        {shared && <p style={{ fontSize: '0.875rem', color: 'var(--warning-text)' }}>{shared}</p>}
        {slots.map((slot, i) => {
          const device = probes.find((probe) => probe.slot === slot);
          const { ok, text } = connections[i];
          const low = ok && device?.battery !== null && device?.battery !== undefined && device.battery < 20;
          return (
            <div key={slot} style={{ display: 'flex', gap: '0.75rem', alignItems: 'flex-start' }}>
              <ProbeBadge slot={slot} />
              <div style={{ minWidth: 0 }}>
                {needed.filter((probe) => probe.slot === slot).map((probe) => (
                  <div key={probe.id} style={{ fontWeight: 600, color: 'var(--text-primary)' }}>
                    {capitalise(probe.food)}
                    <span style={{ fontWeight: 400, color: 'var(--text-secondary)' }}>
                      {' '}at step {probe.insertStep + 1}, to {formatTemp(probe.targetC, unit)}
                    </span>
                  </div>
                ))}
                {!shared && (
                  <div style={{ fontSize: '0.875rem', color: ok && !low ? 'var(--success-text)' : 'var(--warning-text)' }}>
                    {ok && !low ? '✓ ' : ''}{text}
                    {low && '. Charge it in the hub for 10 minutes'}
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </Card>
  );
}
