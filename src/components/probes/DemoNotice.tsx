import { useProbes } from '../../contexts';

/** Simulated readings must never be mistaken for real ones: people eat on the strength of these numbers */
export function DemoNotice() {
  const { feed } = useProbes();
  if (feed.source !== 'demo') return null;
  return (
    <div
      role="note"
      style={{
        padding: '0.625rem 0.875rem',
        borderRadius: '0.5rem',
        background: 'var(--warning-bg)',
        border: '1px solid var(--warning-border)',
        color: 'var(--warning-text)',
        fontSize: '0.875rem',
        fontWeight: 600,
      }}
    >
      Demo mode: these are pretend probes, cooking 10 times faster than real ones. Not real temperatures.
    </div>
  );
}
