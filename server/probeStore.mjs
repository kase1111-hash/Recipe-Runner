// Everything the server knows about the probes: which is which (slots 1-4),
// their latest reading, and enough history for charts and time estimates.

import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

/** ChefIQ sells up to four probes per Smart Hub */
export const MAX_PROBES = 4;

const HISTORY_INTERVAL_MS = 10_000;
const HISTORY_MAX_AGE_MS = 12 * 60 * 60_000;
// Clients get recent samples in full and older ones thinned to one a minute,
// so opening the app late in a long cook doesn't download thousands of points
const FULL_DETAIL_MS = 60 * 60_000;
const THINNED_INTERVAL_MS = 60_000;
// A gap this long is a new cook: old samples would only skew the estimate
const NEW_SESSION_GAP_MS = 60 * 60_000;
// While a probe is heard directly, its slower readings by way of the hub are left out
const HEARD_DIRECTLY_MS = 30_000;

/** The number in a name like "Probe 2" (set in the ChefIQ app), if it is 1-4 */
function numberFromName(name) {
  const match = /\b([1-9]\d*)\b/.exec(name ?? '');
  const number = match ? Number(match[1]) : NaN;
  return number >= 1 && number <= MAX_PROBES ? number : null;
}

export class ProbeStore {
  /**
   * @param {{ file?: string|null, now?: () => number }} [options]
   *   file: where slot assignments are remembered; null keeps them in memory
   */
  constructor({ file = null, now = Date.now } = {}) {
    this.file = file;
    this.now = now;
    /** @type {Map<string, any>} */
    this.probes = new Map();
    this.listeners = new Set();
    this.#load();
  }

  onChange(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  #changed() {
    for (const listener of this.listeners) listener();
  }

  /** Feed one decoded packet (see decodeAdvertisement) from the probe `id` */
  update(id, packet, { rssi = null, viaHub = false } = {}) {
    const now = this.now();
    let probe = this.probes.get(id);
    if (viaHub && now - (probe?.heardDirectly ?? -Infinity) < HEARD_DIRECTLY_MS) return;
    const isNew = !probe;
    if (!probe) {
      probe = { id, name: null, slot: null, chosen: false, reading: null, history: [], battery: null };
      this.probes.set(id, probe);
    }
    probe.lastSeen = now;
    if (!viaHub) probe.heardDirectly = now;
    probe.rssi = rssi;
    if (packet.battery !== undefined) probe.battery = packet.battery;

    if (packet.type === 'temperature') {
      // The food reading is the coldest sensor. If it's missing, work it out.
      const tips = packet.tipsC.filter((tip) => tip !== null);
      const foodC = packet.foodC ?? (tips.length > 0 ? Math.min(...tips) : null);
      probe.reading = { t: now, foodC, ambientC: packet.ambientC, tipsC: packet.tipsC };
      this.#recordHistory(probe, probe.reading);
    }

    const renamed = packet.type === 'name' && packet.name && packet.name !== probe.name;
    if (renamed) probe.name = packet.name;
    if (isNew || renamed) {
      this.#autoAssign(probe);
      this.#save();
    }
    this.#changed();
  }

  #recordHistory(probe, reading) {
    const last = probe.history.at(-1);
    if (last && reading.t - last[0] > NEW_SESSION_GAP_MS) probe.history = [];
    else if (last && reading.t - last[0] < HISTORY_INTERVAL_MS) return;
    probe.history.push([reading.t, reading.foodC, reading.ambientC]);
    const cutoff = reading.t - HISTORY_MAX_AGE_MS;
    while (probe.history[0][0] < cutoff) probe.history.shift();
  }

  #holderOf(slot) {
    return [...this.probes.values()].find((probe) => probe.slot === slot);
  }

  #freeSlot() {
    for (let slot = 1; slot <= MAX_PROBES; slot++) {
      if (!this.#holderOf(slot)) return slot;
    }
    return null;
  }

  // A probe named "Probe 2" in the ChefIQ app should be Probe 2 here as well.
  // Its name can arrive after its first reading, so it may have to move.
  // Slots picked by hand are never taken over.
  #autoAssign(probe) {
    if (probe.chosen) return;
    const wanted = numberFromName(probe.name);
    if (wanted !== null && probe.slot !== wanted) {
      const holder = this.#holderOf(wanted);
      if (!holder) {
        probe.slot = wanted;
        return;
      }
      if (!holder.chosen && numberFromName(holder.name) !== wanted) {
        holder.slot = probe.slot ?? null;
        probe.slot = wanted;
        if (holder.slot === null) holder.slot = this.#freeSlot();
        return;
      }
    }
    if (probe.slot === null) probe.slot = this.#freeSlot();
  }

  /** Put a probe in a slot by hand; whoever was there swaps places */
  setSlot(id, slot) {
    const probe = this.probes.get(id);
    if (!probe) return false;
    if (slot !== null && !(Number.isInteger(slot) && slot >= 1 && slot <= MAX_PROBES)) return false;
    if (slot !== null) {
      const holder = this.#holderOf(slot);
      if (holder && holder !== probe) {
        holder.slot = probe.slot;
        holder.chosen = true;
      }
    }
    probe.slot = slot;
    probe.chosen = true;
    this.#save();
    this.#changed();
    return true;
  }

  forget(id) {
    const existed = this.probes.delete(id);
    if (existed) {
      this.#save();
      this.#changed();
    }
    return existed;
  }

  /** Client view. History is only included when asked for (new connections). */
  snapshot({ history = false } = {}) {
    const probes = [...this.probes.values()]
      .sort((a, b) => (a.slot ?? 99) - (b.slot ?? 99))
      .map((probe) => ({
        id: probe.id,
        name: probe.name,
        slot: probe.slot,
        battery: probe.battery,
        rssi: probe.rssi ?? null,
        lastSeen: probe.lastSeen ?? null,
        reading: probe.reading,
        ...(history ? { history: this.#thinned(probe.history) } : {}),
      }));
    return { now: this.now(), probes };
  }

  #thinned(history) {
    const recent = this.now() - FULL_DETAIL_MS;
    let lastKept = -Infinity;
    return history.filter(([t]) => {
      if (t >= recent) return true;
      if (t - lastKept < THINNED_INTERVAL_MS) return false;
      lastKept = t;
      return true;
    });
  }

  #load() {
    if (!this.file) return;
    let saved;
    try {
      saved = JSON.parse(readFileSync(this.file, 'utf8'));
    } catch {
      return; // First run, or an unreadable file: start fresh
    }
    if (!Array.isArray(saved?.probes)) return;
    for (const entry of saved.probes) {
      if (typeof entry?.id !== 'string') continue;
      const slot = Number.isInteger(entry.slot) && entry.slot >= 1 && entry.slot <= MAX_PROBES ? entry.slot : null;
      this.probes.set(entry.id, {
        id: entry.id,
        name: typeof entry.name === 'string' ? entry.name : null,
        slot: slot !== null && this.#holderOf(slot) ? null : slot,
        chosen: entry.chosen === true,
        reading: null,
        history: [],
        battery: null,
      });
    }
  }

  #save() {
    if (!this.file) return;
    const probes = [...this.probes.values()].map(({ id, name, slot, chosen }) => ({ id, name, slot, chosen }));
    try {
      mkdirSync(dirname(this.file), { recursive: true });
      // Write then rename, so a crash can't leave a half-written file
      const temporary = `${this.file}.tmp`;
      writeFileSync(temporary, JSON.stringify({ probes }, null, 2));
      renameSync(temporary, this.file);
    } catch (error) {
      console.warn(`Could not remember probe numbers in ${this.file}: ${error.message}`);
    }
  }
}
