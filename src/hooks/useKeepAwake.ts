import { useEffect } from 'react';

/** Keeps the screen on, so nobody unlocks a phone with doughy hands */
export function useKeepAwake(active = true) {
  useEffect(() => {
    if (!active) return;
    let stopped = false;

    if ('wakeLock' in navigator) {
      let lock: WakeLockSentinel | null = null;
      // The browser drops the lock whenever the page is hidden
      const acquire = async () => {
        if (document.visibilityState !== 'visible') return;
        try {
          const acquired = await navigator.wakeLock.request('screen');
          if (stopped) void acquired.release();
          else lock = acquired;
        } catch {
          // Refused, usually on low battery
        }
      };
      void acquire();
      document.addEventListener('visibilitychange', acquire);
      return () => {
        stopped = true;
        document.removeEventListener('visibilitychange', acquire);
        void lock?.release();
      };
    }

    // Browsers only offer the wake lock to https pages, and phones reach the
    // PC over plain http. Playing a silent video does the same job, but may
    // only start from a tap.
    if (!window.matchMedia?.('(pointer: coarse)').matches) return;
    let noSleep: { enable: () => Promise<unknown>; disable: () => void } | null = null;
    const enable = () => {
      noSleep?.enable().catch(() => {});
    };
    import('nosleep.js').then(({ default: NoSleep }) => {
      if (stopped) return;
      noSleep = new NoSleep();
      document.addEventListener('click', enable, { once: true });
    }, () => {});
    return () => {
      stopped = true;
      document.removeEventListener('click', enable);
      noSleep?.disable();
    };
  }, [active]);
}
