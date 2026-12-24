/** The probe's number. Always this shape, so "which probe" can be found at a glance. */
export function ProbeBadge({ slot, size = '2.25rem', muted = false }: { slot: number | null; size?: string; muted?: boolean }) {
  return (
    <span
      role="img"
      aria-label={slot === null ? 'No probe' : `Probe ${slot}`}
      style={{
        width: size,
        height: size,
        flexShrink: 0,
        borderRadius: '50%',
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        fontWeight: 700,
        fontSize: `calc(${size} * 0.55)`,
        lineHeight: 1,
        fontVariantNumeric: 'tabular-nums',
        background: muted || slot === null ? 'var(--bg-tertiary)' : 'var(--btn-primary-bg)',
        color: muted || slot === null ? 'var(--text-secondary)' : 'var(--btn-primary-text)',
      }}
    >
      {slot ?? '–'}
    </span>
  );
}
