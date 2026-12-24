import type { ReactNode } from 'react';

/** A line that needs noticing: amber for problems, blue for reassurance */
export function ProbeNotice({ level, children }: { level: 'info' | 'warning'; children: ReactNode }) {
  const warning = level === 'warning';
  return (
    <div
      style={{
        display: 'flex',
        gap: '0.5rem',
        padding: '0.5rem 0.75rem',
        borderRadius: '0.5rem',
        fontSize: '0.875rem',
        lineHeight: 1.45,
        background: warning ? 'var(--warning-bg)' : 'var(--info-bg)',
        border: `1px solid ${warning ? 'var(--warning-border)' : 'var(--info-border)'}`,
        color: warning ? 'var(--warning-text)' : 'var(--text-secondary)',
      }}
    >
      <span aria-hidden="true">{warning ? '⚠️' : 'ℹ️'}</span>
      <span>{children}</span>
    </div>
  );
}
