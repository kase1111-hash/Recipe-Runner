import { useEffect, useRef, type ReactNode } from 'react';
import { useEscapeToClose } from '../../contexts';
import { Button } from './Button';

interface AlarmDialogProps {
  label: string;
  onStop: () => void;
  children: ReactNode;
  /** Shown next to "Stop alarm" */
  action?: ReactNode;
}

/** On top of every screen while something rings: food that's ready doesn't wait for the right page */
export function AlarmDialog({ label, onStop, children, action }: AlarmDialogProps) {
  const button = useRef<HTMLButtonElement>(null);
  useEscapeToClose(onStop);
  useEffect(() => {
    button.current?.focus();
  }, []);

  return (
    <div
      role="alertdialog"
      aria-modal="true"
      aria-label={label}
      style={{
        position: 'fixed', inset: 0, zIndex: 300, padding: '1rem',
        display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--overlay-bg)',
      }}
    >
      <div
        style={{
          width: '100%', maxWidth: '460px', maxHeight: '90%', overflowY: 'auto', padding: '1.5rem', borderRadius: '1rem',
          background: 'var(--card-bg)', boxShadow: 'var(--card-shadow-lg)', display: 'grid', gap: '1.25rem',
        }}
      >
        {children}
        <Button ref={button} size="lg" onClick={onStop} style={{ minHeight: '3.5rem' }}>
          Stop alarm
        </Button>
        {action}
      </div>
    </div>
  );
}
