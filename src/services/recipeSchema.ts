// Reads the recipe data most food websites embed for search engines
// (schema.org/Recipe as JSON-LD). It is exact and needs no AI.

import type { CourseType, Ingredient, Step } from '../types';
import { formatMinutes, stepTimingFromText, type ParsedRecipe } from './recipeParser';
import { findQuantity, fractionsToDecimals, parseLeadingQuantity } from './utils';

type Json = Record<string, unknown>;

function asArray(value: unknown): unknown[] {
  if (value === undefined || value === null) return [];
  return Array.isArray(value) ? value : [value];
}

function isObject(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Plain text from a value that may hold HTML tags and entities */
function text(value: unknown): string {
  if (typeof value === 'number') return String(value);
  if (typeof value !== 'string') return isObject(value) ? text(value.name ?? value.text ?? value['@value']) : '';
  if (!/[<&]/.test(value)) return value.replace(/\s+/g, ' ').trim();
  // Twice, because many sites escape their entities once too often (&amp;frac12;)
  const decode = (html: string) =>
    new DOMParser().parseFromString(html.replace(/<(?:br|\/p|\/li)[^>]*>/gi, ' '), 'text/html').body.textContent ?? '';
  return decode(decode(value)).replace(/\s+/g, ' ').trim();
}

/** "PT1H30M" in minutes */
function isoMinutes(value: unknown): number {
  const match = /^P(?:(\d+)D)?(?:T(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:\d+(?:\.\d+)?S)?)?$/i.exec(text(value));
  if (!match) return 0;
  return Math.round(Number(match[1] ?? 0) * 1440 + Number(match[2] ?? 0) * 60 + Number(match[3] ?? 0));
}

function findRecipe(value: unknown, depth = 0): Json | null {
  if (depth > 6) return null;
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = findRecipe(item, depth + 1);
      if (found) return found;
    }
    return null;
  }
  if (!isObject(value)) return null;
  if (asArray(value['@type']).includes('Recipe')) return value;
  return findRecipe(value['@graph'], depth + 1) ?? findRecipe(value.mainEntity, depth + 1);
}

// ============================================
// Ingredients
// ============================================

const UNITS =
  /^(cups?|c\.|tablespoons?|tbsps?\.?|tbs\.?|teaspoons?|tsps?\.?|fluid ounces?|fl\.? ?oz\.?|ounces?|ozs?\.?|pounds?|lbs?\.?|kilograms?|kgs?|grams?|g|milligrams?|mg|milliliters?|millilitres?|ml|liters?|litres?|l|pints?|quarts?|qts?\.?|gallons?|cloves?|cans?|sticks?|slices?|pinch(?:es)?|dash(?:es)?|sprigs?|bunch(?:es)?|heads?|packages?|pkgs?\.?|packets?|pieces?|handfuls?|stalks?|jars?|bottles?|bags?|box(?:es)?|large|medium|small)(?=\s|$|,)\s*/i;

const DESCRIBING =
  /^(?:(?:boneless|skinless|bone-in|skin-on|fresh|freshly|dried|frozen|thawed|large|medium|small|thick|thin|lean|low-sodium|low-fat|fat-free|reduced-fat|full-fat|unsalted|salted|unsweetened|organic|free-range|raw|ripe|firm|hot|cold|warm|good-quality)(?:,\s+|\s+(?:and\s+)?))+/i;

export function parseIngredientLine(line: string): Ingredient {
  const optional = /\boptional\b/i.test(line);
  let rest = line.replace(/,?\s*\(?\boptional\b\)?/i, '').trim();
  let amount = '';
  let unit = '';

  const quantity = parseLeadingQuantity(rest);
  if (quantity) {
    const after = quantity.rest.trimStart();
    // "2-pound chicken" is the chicken's size, not an amount
    if (!after.startsWith('-')) {
      amount = rest.slice(0, rest.length - quantity.rest.length).trim() || String(quantity.low);
      rest = after;
      // "1 (14-ounce) can tomatoes" keeps its size with the unit
      const size = /^\([^)]*\)\s*/.exec(rest);
      const measured = UNITS.exec(size ? rest.slice(size[0].length) : rest);
      unit = `${size?.[0] ?? ''}${measured?.[1] ?? ''}`.trim();
      rest = rest.slice((size?.[0].length ?? 0) + (measured?.[0].length ?? 0));
      rest = rest.replace(/^of\s+/i, '');
    }
  }

  // A comma usually starts the preparation: "onion, finely chopped". Not when
  // only describing words come before it: "boneless, skinless chicken breasts".
  const described = DESCRIBING.exec(rest)?.[0].length ?? 0;
  const next = rest.slice(described).search(/,\s/);
  const comma = next < 0 ? -1 : described + next;
  const item = (comma > 0 ? rest.slice(0, comma) : rest).trim();
  const prep = comma > 0 ? rest.slice(comma + 1).trim() : '';
  return { item: item || line.trim(), amount, unit, prep: prep || null, optional, substitutes: [] };
}

// ============================================
// Steps
// ============================================

const HANDS_OFF = /\b(?:bake|roast|simmer|braise|slow[- ]cook|smoke|chill|refrigerate|rest|cool|rise|proof|marinate|soak|freeze|steep|stand)\b/i;

/** Longest cooking time a step names: "Bake 40 to 50 minutes, turning after 20 minutes" is 50 */
function stepTime(instruction: string): string {
  let longest = { minutes: 0, display: '' };
  const pattern = /(\d+(?:\.\d+)?)(?:\s*(?:-|–|to)\s*(\d+(?:\.\d+)?))?\s*(hours?|hrs?|minutes?|mins?)\b(?:\s*(?:and\s*)?(\d+)\s*(?:minutes?|mins?)\b)?/gi;
  for (const [, low, high, unit, extra] of fractionsToDecimals(instruction).matchAll(pattern)) {
    const perUnit = /^h/i.test(unit) ? 60 : 1;
    const minutes = Math.round(Number(high ?? low) * perUnit + Number(extra ?? 0));
    if (minutes > longest.minutes) longest = { minutes, display: formatMinutes(minutes) };
  }
  return longest.display;
}

/** A short name for a step that has none, from its first few words */
function titleFrom(instruction: string): string {
  const clause = instruction.split(/[.,;:(]|\s(?:until|and|for|then|while)\s/i)[0].trim();
  const words = clause.split(/\s+/);
  const title = words.slice(0, 6).join(' ').replace(/\s(?:in|on|to|the|a|an|with|of|into|over|at)$/i, '');
  return title.charAt(0).toUpperCase() + title.slice(1);
}

function toStep(name: string, instruction: string, index: number): Step {
  const time = stepTime(instruction);
  const timing = stepTimingFromText(time);
  const named = name && !instruction.startsWith(name.replace(/[.…]+$/, '')) ? name : '';
  return {
    index,
    title: named || titleFrom(instruction) || `Step ${index + 1}`,
    instruction,
    time_display: time,
    ...timing,
    type: timing.time_minutes >= 10 && HANDS_OFF.test(instruction) ? 'passive' : 'active',
    tip: null,
    visual_prompt: '',
    temperature: null,
  };
}

function readInstructions(value: unknown): { name: string; instruction: string }[] {
  if (typeof value === 'string') {
    // One block of text: numbered or on separate lines, or else as a single step
    const lines = value
      .split(/<\/(?:p|li|div)>|<br\s*\/?>|\r?\n+/i)
      .map((line) => text(line).replace(/^\s*(?:step\s*)?\d+[.):]\s*/i, ''))
      .filter(Boolean);
    return lines.map((instruction) => ({ name: '', instruction }));
  }
  return asArray(value).flatMap((item) => {
    if (typeof item === 'string') return readInstructions(item);
    if (!isObject(item)) return [];
    if (item.itemListElement) return readInstructions(asArray(item.itemListElement));
    const instruction = text(item.text) || text(item.description) || text(item.name);
    return instruction ? [{ name: text(item.name), instruction }] : [];
  });
}

// ============================================
// Recipe
// ============================================

const COURSES: [RegExp, CourseType][] = [
  [/dessert|cake|cookie|pie\b/i, 'dessert'], [/side/i, 'side_dish'], [/appeti[sz]er|starter/i, 'appetizer'],
  [/soup|stew/i, 'soup'], [/salad/i, 'salad'], [/breakfast|brunch/i, 'breakfast'], [/drink|beverage|cocktail/i, 'beverage'],
  [/snack/i, 'snack'], [/sauce|condiment|dip/i, 'sauce'], [/bread/i, 'bread'], [/main|dinner|entr[eé]e|lunch/i, 'main_course'],
];

function readYield(value: unknown): string {
  // Often ["6", "6 servings"]: the wordier one says more
  const best = asArray(value).map(text).filter(Boolean).sort((a, b) => b.length - a.length)[0] ?? '';
  const quantity = findQuantity(best);
  return quantity && !quantity.before.trim() && !quantity.rest.trim() ? `${best} servings` : best;
}

export function recipeFromHtml(html: string, url: string): ParsedRecipe | null {
  const page = new DOMParser().parseFromString(html, 'text/html');
  let data: Json | null = null;
  for (const script of page.querySelectorAll('script[type="application/ld+json"]')) {
    try {
      // Raw line breaks inside strings are common, and invalid JSON
      data = findRecipe(JSON.parse((script.textContent ?? '').replace(/[\r\n\t]+/g, ' ')));
    } catch {
      continue;
    }
    if (data) break;
  }
  if (!data) return null;

  const ingredients = asArray(data.recipeIngredient ?? data.ingredients).map(text).filter(Boolean).map(parseIngredientLine);
  const steps = readInstructions(data.recipeInstructions).map(({ name, instruction }, i) => toStep(name, instruction, i));
  const name = text(data.name);
  if (!name || ingredients.length === 0 || steps.length === 0) return null;

  const prepMinutes = isoMinutes(data.prepTime);
  const totalMinutes = isoMinutes(data.totalTime) || prepMinutes + isoMinutes(data.cookTime);
  const category = asArray(data.recipeCategory).map(text).join(', ');
  const keywords = asArray(data.keywords).flatMap((value) => text(value).split(',')).map((word) => word.trim().toLowerCase());

  return {
    name,
    description: text(data.description),
    total_time: formatMinutes(totalMinutes),
    active_time: formatMinutes(prepMinutes),
    yield: readYield(data.recipeYield ?? data.yield),
    safe_temp: null,
    equipment: asArray(data.tool).map(text).filter(Boolean),
    tags: [...new Set(keywords.filter((word) => word && word.length <= 30))].slice(0, 6),
    course_type: COURSES.find(([pattern]) => pattern.test(category))?.[1] ?? null,
    cuisine: text(asArray(data.recipeCuisine)[0]) || null,
    ingredients,
    steps,
    notes: '',
    source: { type: 'url', url },
    confidence: 0.95,
  };
}
