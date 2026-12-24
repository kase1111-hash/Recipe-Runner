import type { ProbeFeed } from '../../contexts';
import type { PlannedProbe, ProbeDevice, ProbeResult, TemperatureUnit } from '../../types';
import { formatEta, LOST_AFTER_MS, type WatchedProbe } from '../../services/probeAnalysis';
import type { PlanNote } from '../../services/probePlanner';
import { formatTemp } from '../../services/temperature';

export function capitalise(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** Without the target when it's the same for all of them */
export function goalText(probe: PlannedProbe, unit: TemperatureUnit): string {
  const target = formatTemp(probe.targetC, unit);
  if (probe.direction === 'fall') return `cool to ${target}`;
  return probe.pullC < probe.targetC ? `${target}, take out at ${formatTemp(probe.pullC, unit)}` : target;
}

export function noteText(note: PlanNote, unit: TemperatureUnit): string {
  const step = `Step ${note.stepIndex + 1}`;
  if (note.kind === 'too-hot') {
    return `${step} needs ${formatTemp(note.targetC, unit)}. The probes only read food up to ${formatTemp(100, unit)}, so use a frying or candy thermometer there.`;
  }
  return `${step} uses a pressure cooker, microwave, deep fryer or sous vide. Keep the probes out, and check the food by hand afterwards.`;
}

export interface Connection {
  ok: boolean;
  text: string;
}

/** Whether a probe can be heard right now, in words the cook can act on */
export function connectionOf(device: ProbeDevice | null, feed: ProbeFeed, now: number): Connection {
  if (device?.reading && now - device.reading.t < LOST_AFTER_MS) {
    const battery = device.battery === null ? '' : `, battery ${device.battery}%`;
    return { ok: true, text: `Connected${battery}` };
  }
  if (feed.hub?.message) return { ok: false, text: feed.hub.message };
  switch (feed.status) {
    case 'connecting':
      return { ok: false, text: 'Connecting…' };
    case 'no-server':
      return { ok: false, text: 'Live readings are off. Start Recipe Runner with run.bat, run.sh or "npm start".' };
    case 'scanning':
      if (device && feed.hub) {
        return { ok: false, text: 'The hub has no new readings from it. Bring them closer together. If that doesn\'t help, register the probe with the hub again in the ChefIQ app.' };
      }
      return { ok: false, text: 'Not heard yet. Take it out of the hub to wake it.' };
    default:
      return { ok: false, text: feed.message ?? (feed.status === 'off' ? 'Probe readings are turned off.' : 'Starting Bluetooth…') };
  }
}

/** One line per probe that is in the food, for the Chef: it can't see the screen */
export function readingsForChef(watched: WatchedProbe[], unit: TemperatureUnit): string[] {
  return watched
    .filter(({ status }) => status.isIn && status.connected)
    .map(({ task, status }) => {
      const air = status.ambientC === null ? '' : `, air around it ${formatTemp(status.ambientC, unit)}`;
      const eta = status.etaMinutes === null ? '' : `, ${formatEta(status.etaMinutes)} to go`;
      const reached = status.reachedAt === null ? eta : ', target reached';
      return `${task.food} (${task.spot}) is at ${formatTemp(status.currentC, unit)}, target ${formatTemp(task.targetC, unit)}${air}${reached}`;
    });
}

/** One line of a finished cook: "Whole chicken: peaked at 171°F, reached 165°F in 58 min" */
export function probeResultText(result: ProbeResult, unit: TemperatureUnit): string {
  const target = formatTemp(result.target_c, unit);
  const outcome = result.minutes === null ? `did not reach ${target}` : `reached ${target} in ${result.minutes} min`;
  return `${capitalise(result.food)} (${result.spot.split(',')[0]}): peaked at ${formatTemp(result.peak_c, unit)}, ${outcome}`;
}
