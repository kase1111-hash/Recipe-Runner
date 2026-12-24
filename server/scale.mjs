// The kitchen scale: one weight, shown on every device. So far there is only a
// pretend one, to find out whether a scale is worth having. A real scale would
// call update() with what it reads, and everything after that stays the same.

/** Kitchen scales settle within a gram */
const WOBBLE_G = 1;
const STEADY_AFTER_MS = 600;
const PRETEND_BOWL_G = 412;
/** What ordinary kitchen scales can carry */
const MAX_G = 5_000;
const MAX_CHANGE_G = 1_000;

export class Scale {
  #listeners = new Set();
  #kind = null;
  #grams = 0;
  #steady = true;
  #at = Date.now();
  #anchor = 0;
  #settling = null;
  // Pretend scale only
  #bowl = false;
  #food = 0;

  onChange(listener) {
    this.#listeners.add(listener);
  }

  /** null: there is no scale */
  view() {
    if (this.#kind === null) return null;
    return { kind: this.#kind, grams: this.#grams, steady: this.#steady, bowl: this.#bowl, t: this.#at };
  }

  update(grams) {
    this.#grams = Math.round(grams);
    this.#at = Date.now();
    // Steady once it has stayed within a gram of the same weight for a moment
    if (Math.abs(this.#grams - this.#anchor) > WOBBLE_G) {
      this.#anchor = this.#grams;
      this.#steady = false;
      clearTimeout(this.#settling);
      this.#settling = setTimeout(() => {
        this.#steady = true;
        this.#at = Date.now();
        this.#tell();
      }, STEADY_AFTER_MS);
    }
    this.#tell();
  }

  /** Switch the pretend scale on or off */
  pretend(on) {
    this.stop();
    this.#kind = on ? 'pretend' : null;
    this.#bowl = false;
    this.#food = this.#grams = this.#anchor = 0;
    this.#steady = true;
    this.#at = Date.now();
    this.#tell();
  }

  /**
   * Do something to the pretend scale: { bowl: true } puts an empty bowl on it,
   * { bowl: false } takes everything off, { add: 12 } pours in 12 grams and
   * { add: -12 } spoons them out again.
   * @returns {boolean} false when there is no pretend scale, or it makes no sense
   */
  handle({ bowl, add }) {
    if (this.#kind !== 'pretend') return false;
    if (typeof bowl === 'boolean') {
      this.#bowl = bowl;
      this.#food = 0;
    } else if (Number.isFinite(add) && Math.abs(add) <= MAX_CHANGE_G) {
      this.#food = Math.max(0, Math.min(MAX_G - PRETEND_BOWL_G, this.#food + add));
    } else {
      return false;
    }
    this.update((this.#bowl ? PRETEND_BOWL_G : 0) + this.#food);
    return true;
  }

  stop() {
    clearTimeout(this.#settling);
  }

  #tell() {
    for (const listener of this.#listeners) listener();
  }
}
