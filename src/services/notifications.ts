// Alarms: sound, vibration and system notifications, shared by the step timers
// and the probes.

import { Howl } from 'howler';
import { getPreferences } from '../db';

// Served from public/ (same origin, so allowed by the CSP's media-src and
// connect-src 'self')
const ALERT_SOUND_SRC = '/timer-alert.wav';

export interface AlarmSound {
  /** Rings until stop(), as the user's alert preference says */
  start: () => void;
  /** Rings once, for things worth knowing that can wait */
  chime: () => void;
  stop: () => void;
  unload: () => void;
}

/**
 * Create it when the screen opens, not when it has to ring: phones only allow
 * sound that was set up before the user's last tap.
 */
export function createAlarmSound(): AlarmSound {
  const sound = new Howl({ src: [ALERT_SOUND_SRC], volume: 0.7, loop: true });
  let vibration: number | undefined;
  let ringing = false;

  function ring(loop: boolean) {
    // "Vibrate" falls back to sound on devices that can't vibrate, or the
    // alarm would be silent. Desktop and tablet browsers often have the
    // function without a motor behind it, so only phones count.
    const alertType = getPreferences().timer_alert_type;
    const canVibrate = typeof navigator.vibrate === 'function';
    const isPhone = /\bMobi/i.test(navigator.userAgent);
    if (alertType !== 'vibrate' || !canVibrate || !isPhone) {
      sound.loop?.(loop);
      sound.play();
    }
    if (alertType !== 'sound' && canVibrate) {
      const buzz = () => navigator.vibrate([200, 100, 200, 100, 200]);
      buzz();
      window.clearInterval(vibration);
      if (loop) vibration = window.setInterval(buzz, 2_000);
    }
  }

  return {
    start: () => {
      if (ringing) return;
      ringing = true;
      ring(true);
    },
    chime: () => {
      if (!ringing) ring(false);
    },
    stop: () => {
      ringing = false;
      window.clearInterval(vibration);
      sound.stop();
    },
    unload: () => {
      window.clearInterval(vibration);
      sound.unload();
    },
  };
}

export function notificationsGranted(): boolean {
  return 'Notification' in window && Notification.permission === 'granted';
}

// Ask at most once per page load, and only from a user gesture — Firefox and
// Safari ignore permission requests made on mount, and Chrome auto-blocks
// sites that re-prompt after dismissals
let notificationPermissionRequested = false;

export function ensureNotificationPermission(): Promise<boolean> {
  if (!('Notification' in window)) return Promise.resolve(false);
  if (Notification.permission === 'granted') return Promise.resolve(true);
  if (Notification.permission === 'denied' || notificationPermissionRequested) {
    return Promise.resolve(false);
  }
  notificationPermissionRequested = true;
  try {
    // Called synchronously from the click handler so it counts as a gesture
    return Notification.requestPermission().then(
      (permission) => permission === 'granted',
      () => false
    );
  } catch {
    return Promise.resolve(false);
  }
}

export function showNotification(title: string, body: string, tag = 'recipe-runner-timer'): void {
  // iOS Safari (outside an installed PWA) has no Notification at all
  if (!notificationsGranted()) return;
  try {
    new Notification(title, {
      body,
      icon: '/icon-192.png',
      badge: '/icon-192.png',
      tag,
      requireInteraction: true,
    });
  } catch {
    // Android Chrome only allows notifications from a service worker — the
    // sound/vibration and on-screen state still signal completion
  }
}
