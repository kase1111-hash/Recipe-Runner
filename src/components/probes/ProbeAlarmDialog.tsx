import { useCookWatch, useCookWatchActions } from '../../contexts';
import { AlarmDialog } from '../common';
import { ProbeBadge } from './ProbeBadge';

export function ProbeAlarmDialog() {
  const { alarms } = useCookWatch();
  const { stopAlarm } = useCookWatchActions();
  if (alarms.length === 0) return null;

  return (
    <AlarmDialog label="Probe alarm" onStop={stopAlarm}>
      {alarms.map(({ key, probe, title, detail }) => (
        <div key={key} style={{ display: 'flex', gap: '1rem', alignItems: 'flex-start' }}>
          <ProbeBadge slot={probe.task.slot} size="3rem" />
          <div style={{ minWidth: 0 }}>
            <h2 style={{ fontSize: '1.25rem', color: 'var(--text-primary)' }}>{title}</h2>
            <p style={{ marginTop: '0.25rem', color: 'var(--text-secondary)' }}>{detail}</p>
          </div>
        </div>
      ))}
    </AlarmDialog>
  );
}
