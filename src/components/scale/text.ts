import type { ScaleFeed } from '../../services/scaleFeed';
import { judge, poured, targetOf, type Weighed, type Weighing } from '../../services/weighing';

export type Tone = 'calm' | 'good' | 'bad';

const NOTHING_G = 2;

/** The big number: what the cook wants to know, with the bowl left out */
export function shownGrams({ base, surface, grams, zero, carry }: Weighing): number {
  return Math.round(base === null ? grams - (surface ?? 0) : carry + grams - zero);
}

/** What was taken for a bowl may be the food itself: only worth asking before anything is poured */
export function mayBeFood(weighing: Weighing): boolean {
  const { base, surface, zero, grams } = weighing;
  return base !== null && surface !== null && base - surface > NOTHING_G && zero === base && Math.abs(grams - zero) <= NOTHING_G;
}

export function weighedText({ grams, target }: Weighed): string {
  const verdict = judge(grams, target);
  if (verdict === 'exact' || verdict === 'enough') return `${grams} g`;
  return `${grams} g, ${Math.abs(grams - target)} g too ${verdict === 'over' ? 'much' : 'little'}`;
}

export function scaleMessage(feed: ScaleFeed, weighing: Weighing): { text: string; tone: Tone } {
  if (feed.lost) return { text: 'No contact with the scale', tone: 'bad' };
  const target = targetOf(weighing);
  const { base, surface, grams, carry, queue, done } = weighing;

  if (!target) {
    const off = queue.map((key) => done[key]).filter((entry) => entry && ['short', 'over'].includes(judge(entry.grams, entry.target)));
    if (off.length > 0) return { text: 'Check what is marked in amber', tone: 'bad' };
    if (queue.length > 0 && queue.every((key) => done[key])) return { text: '✓ Everything that matters is weighed', tone: 'good' };
    return { text: 'Nothing needs weighing now', tone: 'calm' };
  }

  if (base === null) {
    if (surface !== null && grams > surface + NOTHING_G) return { text: 'Let it settle…', tone: 'calm' };
    return carry > NOTHING_G
      ? { text: `${Math.round(target.grams - carry)} g to go. Put a bowl on the scale`, tone: 'calm' }
      : { text: 'Put a bowl on the scale', tone: 'calm' };
  }

  const amount = poured(weighing);
  const off = Math.round(Math.abs(amount - target.grams));
  switch (judge(amount, target.grams)) {
    case 'exact':
      return { text: '✓ Just right', tone: 'good' };
    case 'enough':
      return { text: `${off} g ${amount < target.grams ? 'short' : 'over'}, close enough`, tone: 'good' };
    case 'over':
      return { text: `${off} g too much${target.matters ? ` ${target.matters.over}` : ', spoon some out'}`, tone: 'bad' };
    case 'short':
      return { text: Math.abs(amount) <= NOTHING_G && base > (surface ?? 0) + NOTHING_G ? `Bowl left out. Pour in ${off} g` : `${off} g to go`, tone: 'calm' };
  }
}
