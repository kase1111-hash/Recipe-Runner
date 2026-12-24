import { useEffect } from 'react';

let unsaved = false;

/** Mark that leaving this screen would throw away what was typed */
export function useUnsavedChanges(dirty: boolean): void {
  useEffect(() => {
    if (!dirty) return;
    unsaved = true;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => {
      unsaved = false;
      window.removeEventListener('beforeunload', warn);
    };
  }, [dirty]);
}

/** Whether it's fine to leave the screen. Asks if that would lose something. */
export function confirmLeaving(): boolean {
  return !unsaved || window.confirm('Discard your changes? They have not been saved.');
}
