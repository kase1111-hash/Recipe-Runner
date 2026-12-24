// What an ingredient should weigh, and whether getting it wrong would spoil the
// dish. Asking for every ingredient on the scale would only get in the way, so
// just the ones that matter are asked for; the others can be weighed too.

import type { Ingredient, Recipe } from '../types';
import { normalizeUnit } from './shoppingList';
import { parseQuantity } from './utils';

/** What too much or too little of it does to the dish, to follow "30 g too much" */
export interface Matters {
  over: string;
  under: string;
}

export interface WeighTarget {
  /** Position in the recipe's ingredients, with the name so an edit doesn't mix them up */
  key: string;
  item: string;
  grams: number;
  /** null: any reasonable amount works */
  matters: Matters | null;
}

// Grams in one level US cup, flour spooned in and brown sugar packed. The first
// match counts, so the more specific names come first. null: not something a
// cup can be converted for, though the words look like it.
const GRAMS_PER_CUP: [RegExp, number | null][] = [
  [/\b(?:snap peas|lettuce|leaves|ice cream|noodles|milk powder|powdered milk|dry milk|cooked rice)\b/, null],
  [/\b(?:almond|coconut) flour\b/, 100],
  [/\b(?:whole[- ]wheat|rye|spelt) flour\b/, 113],
  [/\bflour\b/, 120],
  [/\b(?:powdered|confectioners'?|icing) sugar\b/, 113],
  [/\bbrown sugar\b/, 213],
  [/\bsugar\b/, 200],
  [/\bcocoa\b/, 84],
  [/\b(?:cornstarch|corn starch|potato starch|tapioca starch)\b/, 112],
  [/\b(?:cornmeal|polenta)\b/, 138],
  [/\b(?:honey|molasses|corn syrup|golden syrup)\b/, 336],
  [/\bsyrup\b/, 312],
  [/\b(?:peanut|almond|nut) butter\b/, 270],
  [/\bbuttermilk\b/, 240],
  [/\bbutter\b/, 227],
  [/\b(?:sour cream|cream cheese|yogurt|yoghurt|mayonnaise|ricotta|mascarpone)\b/, 230],
  [/\bcream\b/, 235],
  [/\bmilk\b/, 240],
  [/\bhalf-and-half\b/, 240],
  [/\b(?:oats|oatmeal)\b/, 90],
  [/\bpanko\b/, 50],
  [/\bbread ?crumbs\b/, 112],
  [/\bparmesan\b/, 100],
  [/\bcheese\b|\b(?:cheddar|mozzarella|gruy[eè]re|monterey jack)\b/, 113],
  [/\bchocolate\b/, 170],
  [/\b(?:walnuts|pecans|almonds|nuts)\b/, 113],
  [/\b(?:raisins|dried cranberries)\b/, 149],
  [/\b(?:vegetable|olive|canola|sunflower|coconut|neutral|peanut|avocado) oil\b/, 200],
  [/\b(?:water|broth|stock|juice|wine|beer|vinegar|cider|coffee)\b/, 237],
  [/\b(?:ketchup|barbecue sauce|tomato sauce)\b/, 250],
  [/\brice\b/, 195],
];

const CUPS_PER_UNIT: Record<string, number> = {
  cup: 1, tbsp: 1 / 16, tsp: 1 / 48, 'fl oz': 1 / 8, pint: 2, quart: 4, gallon: 16,
  ml: 1 / 236.6, l: 1000 / 236.6,
};
const GRAMS_PER_UNIT: Record<string, number> = { g: 1, kg: 1000, oz: 28.35, lb: 453.6 };

/** Below this a cheap scale is off by too much, and spoons do better */
const MIN_GRAMS = 15;
/** What ordinary kitchen scales can carry */
const MAX_GRAMS = 5_000;

const FLOUR_MATTERS: Matters = {
  over: 'makes it dry and tough',
  under: 'leaves it wet and flat',
};
const SUGAR_MATTERS: Matters = {
  over: 'makes it spread and burn',
  under: 'makes it dry and hard',
};
const COCOA_MATTERS: Matters = {
  over: 'makes it dry and bitter',
  under: 'leaves it tasting flat',
};
const LIQUID_MATTERS: Matters = {
  over: 'makes the dough too sticky',
  under: 'makes the bread dense',
};

/** What the recipe's amount weighs, or null when it can't or needn't be weighed */
export function gramsOf({ item, amount, unit }: Pick<Ingredient, 'item' | 'amount' | 'unit'>): number | null {
  const quantity = parseQuantity(amount);
  // "2-3 tbsp" is up to the cook
  if (!quantity || quantity.low !== quantity.high) return null;
  const name = item.toLowerCase();
  const canonical = normalizeUnit(unit);
  let grams: number | undefined;
  if (canonical in GRAMS_PER_UNIT) {
    grams = quantity.low * GRAMS_PER_UNIT[canonical];
  } else if (canonical === 'stick' && /\bbutter\b/.test(name)) {
    grams = quantity.low * 113.4;
  } else if (canonical in CUPS_PER_UNIT) {
    const perCup = GRAMS_PER_CUP.find(([pattern]) => pattern.test(name))?.[1];
    if (perCup) grams = quantity.low * CUPS_PER_UNIT[canonical] * perCup;
  }
  if (grams === undefined || grams < MIN_GRAMS || grams > MAX_GRAMS) return null;
  return Math.round(grams);
}

// Judged by shares, so that scaling a recipe doesn't change what matters
/** Less flour than this only thickens a sauce or binds a filling */
const BAKING_FLOUR_SHARE = 0.08;
/** Less sugar than this, compared with the flour, is only there for the taste */
const SUGAR_TO_FLOUR = 0.25;

function whyItMatters(ingredient: Ingredient, grams: number, flour: number, risesWithYeast: boolean): Matters | null {
  const name = ingredient.item.toLowerCase();
  if (/\b(?:dredg|dust|coat|roll)/.test(`${name} ${ingredient.prep ?? ''}`.toLowerCase())) return null;
  if (/\bflour\b/.test(name)) return FLOUR_MATTERS;
  if (/\bsugar\b/.test(name)) return grams >= flour * SUGAR_TO_FLOUR ? SUGAR_MATTERS : null;
  if (/\bcocoa\b/.test(name)) return COCOA_MATTERS;
  if (risesWithYeast && /\b(?:water|milk|buttermilk)\b/.test(name)) return LIQUID_MATTERS;
  return null;
}

/** Everything in the recipe that a kitchen scale can check */
export function weighTargets(recipe: Pick<Recipe, 'ingredients'>): WeighTarget[] {
  const grams = recipe.ingredients.map(gramsOf);
  const total = grams.reduce<number>((sum, weight) => sum + (weight ?? 0), 0);
  const flour = recipe.ingredients.reduce((sum, { item }, i) => sum + (/\bflour\b/i.test(item) ? grams[i] ?? 0 : 0), 0);
  const bakes = flour > 0 && flour >= total * BAKING_FLOUR_SHARE;
  const risesWithYeast = recipe.ingredients.some(({ item }) => /\byeast\b/i.test(item));
  return recipe.ingredients.flatMap((ingredient, i) => {
    const weight = grams[i];
    if (weight === null) return [];
    return [{ key: keyOf(ingredient, i), item: ingredient.item, grams: weight, matters: bakes ? whyItMatters(ingredient, weight, flour, risesWithYeast) : null }];
  });
}

export function keyOf(ingredient: Pick<Ingredient, 'item'>, index: number): string {
  return `${index}:${ingredient.item}`;
}

// ============================================
// Which step uses it
// ============================================

function wordsOf(item: string): string[] {
  return item.toLowerCase().replace(/\([^)]*\)/g, ' ').split(',')[0].split(/[^a-zé-]+/).filter(Boolean);
}

function mentions(text: string, item: string, others: string[]): boolean {
  const words = wordsOf(item);
  const head = words[words.length - 1];
  if (!head) return false;
  const stem = head.replace(/(?:oes|s)$/, (ending) => (ending === 'oes' ? 'o' : ''));
  // "The brown sugar" isn't the granulated sugar, but "the sugar" can be either
  const foreign = new Set(others.flatMap(wordsOf).filter((word) => !words.includes(word)));
  return [...text.matchAll(new RegExp(`(?:([a-zé-]+) )?\\b${stem}(?:es|s)?\\b`, 'g'))].some(([, before]) => !before || !foreign.has(before));
}

/** The step where each ingredient is first used, by key */
export function stepOfTarget(recipe: Pick<Recipe, 'ingredients' | 'steps'>): Record<string, number> {
  const texts = recipe.steps.map(({ instruction }) => instruction.toLowerCase());
  const steps: Record<string, number> = {};
  recipe.ingredients.forEach((ingredient, i) => {
    const others = recipe.ingredients.filter((other) => other !== ingredient).map(({ item }) => item);
    const step = texts.findIndex((text) => mentions(text, ingredient.item, others));
    if (step >= 0) steps[keyOf(ingredient, i)] = step;
  });
  return steps;
}
