// Works out from a recipe what is worth measuring, where each probe goes, and
// which probe to use. Pure functions: the UI passes in the user's changes and
// the probes available.

import type {
  PlannedProbe,
  ProbeDevice,
  ProbePlanSettings,
  ProbeSlot,
  ProbeTask,
  Recipe,
  Step,
} from '../types';
import { fToC } from './temperature';
import {
  findFood,
  findIngredientFood,
  getFoodProfile,
  isGroundPoultry,
  madeWithPoultry,
  OTHER_FOOD,
  type FoundFood,
} from './probeFoods';
import { parseLeadingQuantity } from './utils';

/** The probes' internal sensors stop at 100°C (212°F), so not for frying oil or candy */
export const MAX_FOOD_C = 100;
const MAX_PROBES = 4;

export interface PlanNote {
  stepIndex: number;
  kind: 'too-hot' | 'no-probe-appliance';
  targetC: number | null;
}

export interface ProbePlan {
  probes: PlannedProbe[];   // Everything worth watching, in cooking order
  /** Spare-probe ideas beyond the number of probes available are left out */
  notes: PlanNote[];
}

// ============================================
// Reading temperatures out of recipe text
// ============================================

type MentionKind = 'oven' | 'rise' | 'fall' | 'too-hot';

interface Mention {
  kind: MentionKind;
  c: number;
  context: string;
}

const NUMBER = String.raw`(\d{2,3})(?:\s*(?:-|–|—|to)\s*(\d{2,3}))?`;
const UNIT = String.raw`\s*(?:°|º|degrees?|deg\.?)?\s*(fahrenheit|celsius|[FC])\b`;
// "165°F", "190-205 F", "350 degrees", each with an optional "(74°C)" after it
const TEMPERATURE = new RegExp(
  `${NUMBER}(?:${UNIT}|\\s*(?:°|º|degrees?\\b))(?:\\s*[(/]\\s*\\d{2,3}(?:\\s*(?:-|–|to)\\s*\\d{2,3})?\\s*(?:°|º|degrees?)?\\s*[FC]\\b\\)?)?`,
  'gi'
);

const APPLIANCE = /\b(?:oven|preheat(?:ed)?|smoker|grill|griddle|broiler|air fryer|toaster|skillet|bak(?:e|ing)|roast(?:ing)?|smok(?:e|ing)|slow cooker|water bath|sous[- ]vide|immersion|proof(?:er|ing)?|dehydrat\w+|temperature of the)\b/i;
const HOT_FAT_OR_SUGAR = /\b(?:oil|deep[- ]?fry\w*|fry(?:er|ing)|shortening|lard|candy|caramel|sugar|syrup|toffee|brittle|(?:soft|hard|firm)[- ](?:ball|crack))\b/i;
const OUT_OF_FRIDGE = /\b(?:from|out of)(?: the| your)? (?:refrigerator|fridge|freezer)\b/gi;
const COLD_STORAGE = /\b(?:refrigerat\w*|fridge|freez\w*|room temp\w*)\b/i;
// "Drops to 110", but not "drop the meatballs in" or "falls off the bone"
const DROPS_TO = /\b(?:drops?|dropped|falls?|fallen|comes? down|goes down)(?: back)?(?: down)? (?:to|below|under)(?: (?:about|around|at least|roughly))?\s*$/i;
const COOLS = /\b(?:cool(?:s|ed|ing)?|chill(?:s|ed|ing)?)\b(?! (?:racks?|red|pink|cent(?:er|re)|whip))/gi;
const WARMS = /\b(?:re)?heat(?:s|ed|ing)?\b|\bwarm (?:the|it|up|until|to|through)\b|\b(?:bring|scald|simmer|boil|cook|roast|bake|braise|grill|smoke|sear)\b/gi;
/** Coming out of the oven or off the heat, which says nothing about its setting */
const OUT_OF_OVEN = /\b(?:from|off|out of)(?: of)?(?: the| your)?(?: hot| direct)? (?:oven|grill|smoker|heat|pan|skillet|air fryer|stove|burner)\b/gi;
/** The oven itself: "set the oven to 200", "keep the smoker at 200", "6 hours at 160" */
const OVEN_ITSELF = /\b(?:hours?|hrs?|minutes?|mins?) at(?: about| around)?\s*$|\bpreheat(?: \w+){0,4}\s*$|(?<!\b(?:in|on|into) (?:the|a|your) )\b(?:oven|smoker|grill|griddle|air fryer|water bath)(?: temp(?:erature)?)?(?: (?:up|down|back))? to\b|\b(?:oven|smoker|grill|griddle|air fryer|water bath)(?: temp(?:erature)?)? (?:at|is|of|reaches|reads|hits|registers|comes to)\b/i;
/** "Until 130", "until golden and 200", but not "until crisp, 6 hours at 135" */
const UNTIL = /\buntil\b(?![^.;]*\b(?:at|in an?)(?: about| around)?\s*$)[^.;]{0,60}$/i;
const LOW_HEAT = /\b(?:proof\w*|rise|rising|dehydrat\w*|incubat\w*|dry|drying)\b/i;
const INSIDE = /\b(?:internal|inside|thermometer|probe|regist(?:er|ers|ering)|reads?|reading|reach(?:es|ed|ing)?|cent(?:er|re)|thickest|done|temp(?:erature)? (?:is|hits|of))\b/i;
const HEATS = /\b(?:heat(?:ed|ing)?|warm (?:the|up|until|to)|bring|scald|simmer|cook(?:ed)?|until|remove|pull|take)\b/i;

function lastIndexOf(pattern: RegExp, text: string): number {
  return [...text.matchAll(pattern)].at(-1)?.index ?? -1;
}

/** Waiting for it to cool, unless it's heated again after that */
function isCooling(context: string): boolean {
  return DROPS_TO.test(context) || lastIndexOf(COOLS, context) > lastIndexOf(WARMS, context);
}

function classify(context: string, c: number): MentionKind | null {
  if (COLD_STORAGE.test(context.replace(OUT_OF_FRIDGE, ' ')) || c < 15) return null;
  if (c > MAX_FOOD_C) {
    return HOT_FAT_OR_SUGAR.test(context) && !/\boven\b/i.test(context) ? 'too-hot' : 'oven';
  }
  const about = context.replace(OUT_OF_OVEN, ' ');
  if (OVEN_ITSELF.test(about)) return 'oven';
  const comesOut = about !== context;
  const untilDone = UNTIL.test(about) && !LOW_HEAT.test(about);
  if (APPLIANCE.test(about) && !INSIDE.test(about) && !comesOut && !untilDone) return 'oven';
  if (isCooling(about)) return 'fall';
  return comesOut || untilDone || INSIDE.test(about) || HEATS.test(about) ? 'rise' : null;
}

/** Whether "bake at 200 degrees" means Celsius in this recipe */
function isMetric(recipe: Recipe): boolean {
  const text = recipe.steps.map((step) => step.instruction).join('\n');
  const units = [...text.matchAll(TEMPERATURE)].flatMap((match) => (match[3] ? [match[3][0].toLowerCase()] : []));
  return units.includes('c') && !units.includes('f');
}

function readTemperatures(step: Step, metric: boolean): Mention[] {
  const mentions: Mention[] = [];
  const text = step.instruction;
  let from = 0;
  for (const match of text.matchAll(TEMPERATURE)) {
    // What this number refers to: the words since the last number or sentence
    const start = match.index ?? 0;
    const before = text.slice(from, start);
    let context = before.slice(Math.max(before.lastIndexOf('. '), before.lastIndexOf('; ')) + 1);
    // "until 165°F internal" names it afterwards
    const after = /^\s*(?:internal\w*|inside|oil|oven)/i.exec(text.slice(start + match[0].length));
    if (after) context += after[0];
    from = start + match[0].length;

    const celsius = match[3] ? /^c/i.test(match[3]) : metric;
    const c = celsius ? Number(match[1]) : fToC(Number(match[1]));
    const kind = classify(context, c);
    if (kind) mentions.push({ kind, c, context });
  }

  const own = step.temperature;
  if (own && Number.isFinite(own.value)) {
    const c = own.unit === '°C' ? own.value : fToC(own.value);
    const target = own.target ?? '';
    const known = mentions.some((mention) => Math.abs(mention.c - c) < 2);
    if (!known && c >= 15) {
      let kind: MentionKind = c > MAX_FOOD_C ? 'oven' : 'rise';
      if (HOT_FAT_OR_SUGAR.test(target) && c > MAX_FOOD_C) kind = 'too-hot';
      else if (APPLIANCE.test(target)) kind = 'oven';
      else if (kind === 'rise' && (isCooling(target) || /\bcool/i.test(step.title))) kind = 'fall';
      mentions.push({ kind, c, context: target });
    }
  }
  return mentions;
}

// ============================================
// Following the food through the steps
// ============================================

const NO_PROBE_APPLIANCE = /\b(?:pressure[- ]cook\w*|instant pot|microwave\w*|sous[- ]vide|deep[- ]?fry\w*)\b/i;
const OVEN_HEAT = /\b(?:roast(?:ing)?|bak(?:e|ing)|smok(?:e|ing)|grill(?:ing)?|barbecue|broil(?:ing)?|air[- ]?fry(?:ing)?|braise|slow[- ]cook|(?:in|into|to) (?:the )?(?:\w+ )?(?:oven|smoker|air fryer|grill))\b/i;
const STOVE_HEAT = /\b(?:sear|pan[- ]?fry|cook|fry|poach|simmer|saut[eé])\b/i;
const REST = /\b(?:rest(?:s|ing)?|tent|stand)\b/i;

/** Step text with the words that only sound like cooking taken out */
function cookingText(step: Step): string {
  return `${step.title}. ${step.instruction}`
    .replace(/[^.]*\bpreheat[^.]*\.?/gi, ' ')
    .replace(/\b(?:baking|roasting|broiling|grilling|grill|smoker) (?:sheet|dish|powder|soda|pan|tray|rack|paper|stone|steel|time|grate)s?\b/gi, ' ')
    .replace(/\b(?:the|your|a|chuck|rib|beef|pork|pot|lamb|veal|round) roast\b/gi, ' ')
    .replace(/\bsmoked \w+/gi, ' ')
    .replace(/\bfry(?:ing)? pan\b|\bcook(?:ing)? (?:spray|time|oil)\b/gi, ' ');
}

function restText(step: Step): string {
  return `${step.title}. ${step.instruction}`.replace(/\b(?:the )?rest of\b|\bthe rest\b|\bstand mixer\b/gi, ' ');
}

interface RecipeFoods {
  find: (text: string) => FoundFood | null;
  named: FoundFood | null;       // From the recipe's name
  bought: (FoundFood & { single: boolean })[];
}

function readFoods(recipe: Recipe): RecipeFoods {
  const bought: RecipeFoods['bought'] = [];
  for (const ingredient of recipe.ingredients) {
    const whole = /^whole$/i.test(ingredient.unit) ? 'whole ' : '';
    const found = findIngredientFood([whole + ingredient.item, ingredient.prep].filter(Boolean).join(', '));
    if (!found || bought.some((food) => food.profile.key === found.profile.key)) continue;
    const quantity = parseLeadingQuantity(ingredient.amount)?.high;
    // "1 (4 pound) whole chicken" is still one chicken
    const counted = /^(?:whole|large|medium|small|piece|fillet)?s?$/i.test(ingredient.unit.replace(/\([^)]*\)/g, '').trim());
    bought.push({ ...found, single: counted && quantity === 1 });
  }
  const poultry = recipe.ingredients.some((ingredient) => isGroundPoultry(ingredient.item));
  const find = (text: string) => {
    const food = findFood(text);
    return food && poultry ? madeWithPoultry(food) : food;
  };
  return { find, named: find(recipe.name), bought };
}

/** The food a step is about, named as specifically as the ingredients allow */
function foodForStep(recipe: Recipe, foods: RecipeFoods, stepIndex: number): FoundFood | null {
  const step = recipe.steps[stepIndex];
  const mentioned = foods.find(`${step.instruction} ${step.title}`);
  const food =
    mentioned && mentioned.profile.key !== 'liquid' ? mentioned : foods.named ?? foods.bought[0] ?? mentioned;
  if (!food) return null;
  const family = foods.bought.filter((bought) => bought.profile.family === food.profile.family);
  return family.find((bought) => bought.profile.key === food.profile.key) ?? family[0] ?? food;
}

function mentionsOtherFood(step: Step, food: FoundFood): boolean {
  const mentioned = findFood(`${step.instruction} ${step.title}`);
  return mentioned !== null && mentioned.profile.family !== 'liquid' && mentioned.profile.family !== food.profile.family;
}

/** The probe goes in when the food first goes into the oven, not when it's nearly done */
function firstOvenStep(steps: Step[], doneStep: number, food: FoundFood): number {
  let first = doneStep;
  for (let i = doneStep - 1; i >= 0; i--) {
    if (!OVEN_HEAT.test(cookingText(steps[i])) || mentionsOtherFood(steps[i], food)) break;
    first = i;
  }
  return first;
}

function restingStep(steps: Step[], doneStep: number): number | null {
  if (REST.test(restText(steps[doneStep]))) return doneStep;
  const next = steps[doneStep + 1];
  return next && REST.test(restText(next)) ? doneStep + 1 : null;
}

/** The oven setting, unless it changes while the food is in (then there's nothing fixed to compare with) */
function ovenSetting(mentions: Mention[][], insertStep: number, doneStep: number): number | null {
  const settings: number[] = [];
  for (let i = insertStep; i <= doneStep; i++) {
    settings.push(...mentions[i].filter((mention) => mention.kind === 'oven').map((mention) => mention.c));
  }
  for (let i = insertStep - 1; i >= 0; i--) {
    const earlier = mentions[i].filter((mention) => mention.kind === 'oven');
    if (earlier.length > 0) {
      settings.push(earlier[earlier.length - 1].c);
      break;
    }
  }
  if (settings.length === 0) return null;
  return settings.every((c) => Math.abs(c - settings[0]) < 6) ? settings[0] : null;
}

function spotFor(food: FoundFood, context: string): string {
  if (food.profile.key === 'whole-bird') {
    if (/\bbreasts?\b/i.test(context) && !/\b(?:thigh|leg)s?\b/i.test(context)) return food.profile.extraSpots[0];
  }
  return food.profile.spot;
}

// ============================================
// Finding what to measure
// ============================================

function readTasks(recipe: Recipe): { tasks: ProbeTask[]; notes: PlanNote[] } {
  const { steps } = recipe;
  const metric = isMetric(recipe);
  const mentions = steps.map((step) => readTemperatures(step, metric));
  const foods = readFoods(recipe);
  const tasks: ProbeTask[] = [];
  const notes: PlanNote[] = [];

  const recipeSafe = recipe.safe_temp;
  const recipeSafeC =
    recipeSafe && Number.isFinite(recipeSafe.value)
      ? recipeSafe.unit === '°C' ? recipeSafe.value : fToC(recipeSafe.value)
      : null;

  const add = (food: FoundFood, doneStep: number, rest: Partial<ProbeTask> & Pick<ProbeTask, 'targetC'>) => {
    const { profile, name } = food;
    const direction = rest.direction ?? 'rise';
    const solid = direction === 'rise' && profile.family !== 'liquid';
    const inOven = solid && OVEN_HEAT.test(cookingText(steps[doneStep]));
    const insertStep = inOven ? firstOvenStep(steps, doneStep, food) : doneStep;
    tasks.push({
      id: `s${doneStep}-${profile.key}-${tasks.filter((task) => task.doneStep === doneStep).length}`,
      food: name,
      profile: profile.key,
      spot: profile.spot,
      direction,
      safeC: direction === 'rise' ? profile.safeC : null,
      insertStep,
      doneStep,
      restStep: solid && profile.family !== 'bread' ? restingStep(steps, doneStep) : null,
      ovenC: inOven ? ovenSetting(mentions, insertStep, doneStep) : null,
      role: 'main',
      group: `${profile.family}-${name}`,
      suggested: false,
      ...rest,
    });
  };

  // 1. Temperatures the recipe asks for
  steps.forEach((step, index) => {
    for (const mention of mentions[index]) {
      if (mention.kind === 'oven') continue;
      if (mention.kind === 'too-hot') {
        notes.push({ stepIndex: index, kind: 'too-hot', targetC: mention.c });
        continue;
      }
      if (NO_PROBE_APPLIANCE.test(step.instruction)) {
        notes.push({ stepIndex: index, kind: 'no-probe-appliance', targetC: mention.c });
        continue;
      }
      // "Heat the milk to 180°F" says what it's about; "until it reads 165°F" doesn't
      const nearby = foods.find(mention.context);
      const liquid = nearby?.profile.key === 'liquid' ? nearby : null;
      const food =
        liquid ??
        foodForStep(recipe, foods, index) ??
        { profile: OTHER_FOOD, name: recipe.name.toLowerCase() };
      const spot = spotFor(food, mention.context);
      const direction = mention.kind;
      // "130°F for medium-rare or 140°F for medium" is one probe, not two
      const same = tasks.some(
        (task) => task.doneStep === index && task.direction === direction && task.spot === spot && task.food === food.name
      );
      if (!same) add(food, index, { targetC: mention.c, direction, spot });
    }
  });

  // 2. Food that needs a temperature check the recipe didn't spell out
  const candidates = [
    ...(foods.named?.profile.suggest && foods.named.profile.dish ? [foods.named] : foods.bought),
  ].filter((food) => food.profile.suggest || recipeSafeC !== null);
  if (candidates.length === 0 && recipeSafeC !== null && tasks.length === 0) {
    candidates.push(foods.named ?? { profile: OTHER_FOOD, name: recipe.name.toLowerCase() });
  }

  for (const food of candidates) {
    if (tasks.some((task) => task.direction === 'rise' && getFoodProfile(task.profile).family === food.profile.family)) continue;
    const doneStep = lastCookingStep(steps, food);
    if (doneStep === null) continue;
    if (NO_PROBE_APPLIANCE.test(steps[doneStep].instruction)) {
      notes.push({ stepIndex: doneStep, kind: 'no-probe-appliance', targetC: null });
      continue;
    }
    const fromRecipe = recipeSafeC !== null && recipeSafeC <= MAX_FOOD_C;
    add(food, doneStep, {
      targetC: fromRecipe ? recipeSafeC : food.profile.targetC,
      suggested: !fromRecipe,
      ...(food.profile === OTHER_FOOD && recipeSafe?.location ? { spot: recipeSafe.location } : {}),
    });
  }

  if (recipeSafeC !== null) {
    for (const task of tasks) {
      if (task.direction === 'rise' && task.safeC === null && getFoodProfile(task.profile).family !== 'liquid') {
        task.safeC = recipeSafeC;
      }
    }
  }

  tasks.sort((a, b) => a.insertStep - b.insertStep || a.doneStep - b.doneStep);
  return { tasks: [...tasks, ...spareProbeTasks(recipe, foods, tasks)], notes };
}

/** The last step that cooks this food, preferring the oven or grill to the stove */
function lastCookingStep(steps: Step[], food: FoundFood): number | null {
  for (const heat of [OVEN_HEAT, STOVE_HEAT]) {
    for (let i = steps.length - 1; i >= 0; i--) {
      const text = cookingText(steps[i]);
      if (heat.test(text) && !mentionsOtherFood(steps[i], food)) return i;
    }
  }
  return null;
}

/** With probes to spare, watch a second spot or a second piece of the same food */
function spareProbeTasks(recipe: Recipe, foods: RecipeFoods, mains: ProbeTask[]): ProbeTask[] {
  const extras: ProbeTask[] = [];
  const stuffed = recipe.steps.some((step) => /\bstuffing\b/i.test(step.instruction));

  for (const main of mains) {
    if (main.direction !== 'rise') continue;
    const profile = getFoodProfile(main.profile);
    if (profile.pieces && foods.bought.some((food) => food.profile === profile && food.single)) continue;
    // One extra set per food, on the step that finishes it
    if (mains.some((other) => other.group === main.group && other.doneStep > main.doneStep)) continue;

    let spots = profile.extraSpots;
    if (profile.key === 'whole-bird' && stuffed) spots = ['the centre of the stuffing', ...spots];
    spots
      .filter((spot) => !mains.some((other) => other.group === main.group && other.spot === spot))
      .forEach((spot, i) => {
        extras.push({ ...main, id: `${main.id}+${i + 1}`, spot, role: profile.pieces ? 'piece' : 'spot' });
      });
  }
  return extras;
}

// ============================================
// Handing out the probes
// ============================================

/** Which numbered probes to plan with: the ones we've heard from, then the ones the user says they own */
export function availableSlots(owned: number, devices: Pick<ProbeDevice, 'slot'>[]): ProbeSlot[] {
  const slots = new Set<ProbeSlot>();
  for (const device of devices) {
    if (device.slot) slots.add(device.slot);
  }
  for (let slot = 1; slot <= MAX_PROBES && slots.size < owned; slot++) {
    slots.add(slot as ProbeSlot);
  }
  return [...slots].sort((a, b) => a - b);
}

function lastStepOf(task: ProbeTask): number {
  return Math.max(task.doneStep, task.restStep ?? 0);
}

/** Heating the milk and then cooling it is one probe that stays put */
export function sameSpot(a: ProbeTask, b: ProbeTask): boolean {
  return a.group === b.group && a.spot === b.spot;
}

const MEANWHILE = /\b(?:meanwhile|in the meantime)\b|\b(?:while|as) (?:the|it|they|your)\b[^.]*\b(?:cook|roast|bak|rest|smok|grill|simmer|brais)(?:s|es|e|ing)\b/i;

/** The last step a probe is in the food for, counting what is done "meanwhile" */
function busyUntil(task: ProbeTask, steps: Step[]): number {
  let last = lastStepOf(task);
  while (steps[last + 1] && MEANWHILE.test(steps[last + 1].instruction)) last++;
  return last;
}

type Booking = ProbeTask & { busyUntil: number };

/** Whether two tasks need a probe at the same time */
function overlap(a: Booking, b: Booking): boolean {
  return !sameSpot(a, b) && a.insertStep <= b.busyUntil && b.insertStep <= a.busyUntil;
}

export const EMPTY_SETTINGS: ProbePlanSettings = { tasks: {}, custom: [] };

export interface CookingNow {
  stepIndex: number;
  /** Probes that have gone in, by task. They keep their job whatever else changes. */
  pinned: Record<string, ProbeSlot>;
  /** Tasks that have reached their goal, so their probe can be used again */
  done: string[];
}

export function planProbes(
  recipe: Recipe,
  slots: ProbeSlot[],
  settings: ProbePlanSettings = EMPTY_SETTINGS,
  { stepIndex, pinned, done }: CookingNow = { stepIndex: -1, pinned: {}, done: [] }
): ProbePlan {
  const { tasks: read, notes } = readTasks(recipe);
  const lastIndex = recipe.steps.length - 1;
  const tasks = [...read, ...settings.custom.filter((task) => task.doneStep <= lastIndex)].map((task) => {
    const change = settings.tasks[task.id];
    return {
      ...task,
      busyUntil: busyUntil(task, recipe.steps),
      ...(change?.targetC === undefined ? {} : { targetC: change.targetC, suggested: false }),
    };
  });

  // An extra spot follows its main task's target unless given its own
  for (const task of tasks) {
    if (task.role !== 'spot' && task.role !== 'piece') continue;
    const main = tasks.find((other) => other.id === task.id.split('+')[0]);
    if (main && settings.tasks[task.id]?.targetC === undefined) task.targetC = main.targetC;
  }

  const isOff = (task: ProbeTask) => settings.tasks[task.id]?.off === true;
  const extraRank = (task: ProbeTask) => Number(task.id.split('+')[1] ?? 0);
  // Everything essential first, then one spare per food, then a second...
  const queue = tasks.filter((task) => !isOff(task)).sort((a, b) => extraRank(a) - extraRank(b));

  const given: { task: Booking; slot: ProbeSlot }[] = [];
  // Moving on to the next step doesn't take the probe out of food that isn't done
  const stillIn = (task: Booking) => task.id in pinned && !done.includes(task.id);
  const isFree = (task: Booking, slot: ProbeSlot) =>
    !given.some(
      (other) =>
        other.slot === slot &&
        (overlap(other.task, task) || (stillIn(other.task) && task.insertStep <= stepIndex && !sameSpot(other.task, task)))
    );
  const isUnused = (slot: ProbeSlot) => !given.some((other) => other.slot === slot);
  const give = (task: Booking, slot: ProbeSlot) => given.push({ task, slot });
  const has = (task: ProbeTask) => given.some((other) => other.task.id === task.id);

  for (const task of queue) {
    if (pinned[task.id]) give(task, pinned[task.id]);
  }
  for (const task of queue) {
    const wanted = settings.tasks[task.id]?.slot;
    if (wanted && !has(task) && isFree(task, wanted)) give(task, wanted);
  }
  for (const task of queue) {
    if (has(task)) continue;
    const sharing = given.find((other) => sameSpot(other.task, task));
    // A probe that has nothing else to do saves washing one
    const slot = sharing?.slot ?? slots.find(isUnused) ?? slots.find((candidate) => isFree(task, candidate));
    if (slot) give(task, slot);
  }

  const probes = tasks
    .map((task): PlannedProbe => {
      const slot = given.find((other) => other.task.id === task.id)?.slot ?? null;
      const before = given
        .filter((other) => other.slot === slot && other.task.id !== task.id && other.task.doneStep < task.insertStep)
        .sort((a, b) => lastStepOf(b.task) - lastStepOf(a.task))[0];
      const carryC = getFoodProfile(task.profile).carryC;
      return {
        ...task,
        slot,
        pullC: settings.tasks[task.id]?.pullEarly && task.direction === 'rise' ? task.targetC - carryC : task.targetC,
        reusedAfter: before && before.task.group !== task.group ? before.task.food : null,
      };
    })
    // Spare-probe ideas are only shown if there's a probe for them (or the user switched them off)
    .filter((probe) => probe.slot !== null || isOff(probe) || probe.role === 'main' || probe.role === 'custom')
    .filter((probe) => !(isOff(probe) && extraRank(probe) > slots.length - 1));

  probes.sort((a, b) => a.insertStep - b.insertStep || a.doneStep - b.doneStep || extraRank(a) - extraRank(b));
  return { probes, notes };
}

/** Give a task another probe. If that probe is busy at the time, the two swap. */
export function withSlot(
  settings: ProbePlanSettings,
  plan: ProbePlan,
  taskId: string,
  slot: ProbeSlot
): ProbePlanSettings {
  const task = plan.probes.find((probe) => probe.id === taskId);
  if (!task) return settings;
  const tasks = { ...settings.tasks };
  const change = (id: string, to: ProbeSlot) => {
    tasks[id] = { ...tasks[id], slot: to };
  };
  for (const other of plan.probes) {
    // Fix everyone else in place, so one change doesn't reshuffle the rest
    if (other.slot === null || other.id === taskId) continue;
    const moves = other.slot === slot && overlap(other, task) && task.slot !== null;
    change(other.id, moves ? task.slot! : other.slot);
  }
  change(taskId, slot);
  return { ...settings, tasks };
}

/**
 * The user's changes to a plan, after the recipe's steps were reordered, added
 * or removed. `moved` maps each step that is still there from its old index to
 * its new one.
 */
export function movePlanSettings(settings: ProbePlanSettings, moved: Map<number, number>): ProbePlanSettings {
  const tasks: ProbePlanSettings['tasks'] = {};
  for (const [id, change] of Object.entries(settings.tasks)) {
    const [, step, rest] = /^s(\d+)(-.+)$/s.exec(id) ?? [];
    if (step === undefined) {
      tasks[id] = change; // One of the user's own, which keeps its id
      continue;
    }
    const to = moved.get(Number(step));
    if (to !== undefined) tasks[`s${to}${rest}`] = change;
  }
  const custom = settings.custom.flatMap((task) => {
    const doneStep = moved.get(task.doneStep);
    if (doneStep === undefined) return [];
    const insertStep = Math.min(moved.get(task.insertStep) ?? doneStep, doneStep);
    return [{ ...task, doneStep, insertStep, restStep: task.restStep === null ? null : moved.get(task.restStep) ?? null }];
  });
  return { tasks, custom };
}

/** Same probe, same place as an earlier task: nothing to do but leave it in */
export function continuesFrom(probe: PlannedProbe, plan: ProbePlan): PlannedProbe | null {
  const index = plan.probes.indexOf(probe);
  return (
    plan.probes.slice(0, index).reverse().find((other) => other.slot === probe.slot && sameSpot(other, probe)) ?? null
  );
}
