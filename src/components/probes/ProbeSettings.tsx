// Settings: which probe is which, how many there are, and where to open the app

import { useEffect, useRef, useState } from 'react';
import { useProbes } from '../../contexts';
import { LOST_AFTER_MS } from '../../services/probeAnalysis';
import { createAlarmSound, ensureNotificationPermission, type AlarmSound } from '../../services/notifications';
import { formatTemp } from '../../services/temperature';
import type { ProbeSlot } from '../../types';
import { Button } from '../common';
import { DemoNotice } from './DemoNotice';
import { ProbeBadge } from './ProbeBadge';
import { ProbeNotice } from './ProbeNotice';

const SLOTS: ProbeSlot[] = [1, 2, 3, 4];

const heading = { fontSize: '1rem', fontWeight: 600, color: 'var(--text-primary)' } as const;
const helpText = { fontSize: '0.875rem', color: 'var(--text-tertiary)', margin: '0.25rem 0 0.75rem' } as const;

function Segmented<T extends string | number>({ label, options, value, onChange }: { label: string; options: { value: T; text: string }[]; value: T; onChange: (value: T) => void }) {
  return (
    <div role="group" aria-label={label} style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem' }}>
      {options.map((option) => (
        <Button
          key={option.value}
          variant={option.value === value ? 'primary' : 'secondary'}
          aria-pressed={option.value === value}
          onClick={() => onChange(option.value)}
          style={{ minWidth: '3rem' }}
        >
          {option.text}
        </Button>
      ))}
    </div>
  );
}

function signalText(rssi: number | null): string | null {
  if (rssi === null) return null;
  if (rssi >= -70) return 'good signal';
  return rssi >= -85 ? 'fair signal' : 'weak signal, move the computer closer';
}

function TestAlarm() {
  const [ringing, setRinging] = useState(false);
  const sound = useRef<AlarmSound | null>(null);
  useEffect(() => {
    sound.current = createAlarmSound();
    return () => sound.current?.unload();
  }, []);

  function toggle() {
    if (ringing) sound.current?.stop();
    else {
      void ensureNotificationPermission();
      sound.current?.start();
    }
    setRinging(!ringing);
  }

  return <Button variant={ringing ? 'danger' : 'secondary'} onClick={toggle}>{ringing ? 'Stop' : 'Test the alarm'}</Button>;
}

export function ProbeSettings() {
  const { feed, probes, serverNow, unit, setUnit, owned, setOwned, assignSlot, forgetProbe, rescan } = useProbes();
  const now = serverNow();

  const status =
    feed.status === 'no-server'
      ? 'Live readings are off. Start Recipe Runner with run.bat (Windows), run.sh or "npm start" on a computer with Bluetooth.'
      : feed.status === 'connecting' ? 'Connecting…'
      : feed.hub?.message ? feed.hub.message
      : feed.hub?.status === 'connected' ? 'Reading your probes through the ChefIQ hub.'
      : feed.hub ? 'Connecting to your ChefIQ hub…'
      : feed.status === 'scanning' ? 'Listening for probes.'
      : feed.message ?? (feed.status === 'off' ? 'Probe readings are turned off.' : 'Starting Bluetooth…');

  return (
    <div style={{ display: 'grid', gap: '1.75rem' }}>
      <DemoNotice />

      <div>
        <h3 style={heading}>How many ChefIQ probes do you have?</h3>
        <p style={helpText}>Recipes are planned around this number. Spare probes watch a second spot or a second piece.</p>
        <Segmented
          label="Number of probes"
          options={[{ value: 0, text: 'None' }, ...SLOTS.map((slot) => ({ value: slot as number, text: String(slot) }))]}
          value={owned}
          onChange={setOwned}
        />
      </div>

      <div>
        <h3 style={heading}>Your probes</h3>
        <p style={{ ...helpText, color: feed.status === 'scanning' && !feed.hub?.message ? 'var(--text-tertiary)' : 'var(--warning-text)' }}>{status}</p>
        <div style={{ display: 'grid', gap: '1rem' }}>
          {probes.map((probe) => {
            const live = probe.reading !== null && now - probe.reading.t < LOST_AFTER_MS;
            const details = live
              ? [
                  `reads ${formatTemp(probe.reading?.foodC, unit)}`,
                  probe.battery === null ? null : `battery ${probe.battery}%`,
                  signalText(probe.rssi),
                ].filter(Boolean).join(', ')
              : 'not heard right now';
            return (
              <div key={probe.id} style={{ display: 'flex', flexWrap: 'wrap', gap: '0.75rem', alignItems: 'center' }}>
                <ProbeBadge slot={probe.slot} muted={!live} />
                <div style={{ flex: '1 1 10rem', minWidth: 0 }}>
                  <div style={{ fontWeight: 600, color: 'var(--text-primary)' }}>{probe.name ?? 'Unnamed probe'}</div>
                  <div style={{ fontSize: '0.875rem', color: 'var(--text-tertiary)' }}>{details}</div>
                </div>
                <label style={{ fontSize: '0.875rem', color: 'var(--text-secondary)' }}>
                  Number{' '}
                  <select
                    value={probe.slot ?? ''}
                    onChange={(e) => void assignSlot(probe.id, e.target.value ? (Number(e.target.value) as ProbeSlot) : null)}
                    style={{
                      padding: '0.5rem', fontSize: '1rem', borderRadius: '0.5rem',
                      border: '1px solid var(--input-border)', background: 'var(--input-bg)', color: 'var(--text-primary)',
                    }}
                  >
                    <option value="">Not used</option>
                    {SLOTS.map((slot) => <option key={slot} value={slot}>{slot}</option>)}
                  </select>
                </label>
                <Button variant="ghost" size="sm" aria-label={`Forget ${probe.name ?? 'probe'}`} onClick={() => void forgetProbe(probe.id)}>
                  Forget
                </Button>
              </div>
            );
          })}
          {probes.length > 1 && (
            <ProbeNotice level="info">
              Not sure which is which? Hold one in your hand and see which temperature goes up.
            </ProbeNotice>
          )}
          {probes.length === 0 && feed.status === 'scanning' && !feed.hub?.message && (
            <ProbeNotice level="info">
              {feed.hub
                ? 'No probes yet. Take them out of the hub to wake them.'
                : 'No probes heard yet. Take them out of the hub to wake them, and keep the computer running Recipe Runner within about 30 feet. If it still hears nothing, run "npm run hub" there to read them through your ChefIQ hub.'}
            </ProbeNotice>
          )}
          {feed.source !== null && feed.source !== 'off' && (
            <div>
              <Button variant="secondary" size="sm" onClick={() => void rescan()}>
                {feed.source === 'demo' ? 'Restart the demo' : 'Search again'}
              </Button>
            </div>
          )}
        </div>
      </div>

      <div>
        <h3 style={heading}>Show temperatures in</h3>
        <p style={helpText}>For probe readings. Recipe text stays as written.</p>
        <Segmented label="Temperature unit" options={[{ value: 'F', text: '°F' }, { value: 'C', text: '°C' }]} value={unit} onChange={setUnit} />
      </div>

      <div>
        <h3 style={heading}>Alarm</h3>
        <p style={helpText}>Try it on every device you cook with. Phones only ring while this app is open with the screen on, so keep the volume up.</p>
        <TestAlarm />
      </div>
    </div>
  );
}
