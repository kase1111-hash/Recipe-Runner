import { useLibrarySyncStatus } from '../../services/librarySync';

/** Whether this device has the same library as the others */
export function LibrarySync() {
  const { state, at } = useLibrarySyncStatus();
  const text = {
    waiting: 'Checking…',
    synced: `✓ Up to date${at ? `, checked at ${new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}` : ''}`,
    unreachable:
      "Can't reach the computer that runs Recipe Runner. Changes stay on this device and are shared once it is back.",
  }[state];
  return (
    <p
      role="status"
      style={{ margin: 0, fontSize: '0.875rem', color: state === 'unreachable' ? 'var(--warning-text)' : 'var(--text-secondary)' }}
    >
      {text}
    </p>
  );
}
