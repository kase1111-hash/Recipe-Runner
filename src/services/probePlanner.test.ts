import { describe, expect, it } from 'vitest';
import type { Ingredient, ProbePlanSettings, ProbeSlot, Recipe, Step } from '../types';
import { availableSlots, continuesFrom, movePlanSettings, planProbes, withSlot } from './probePlanner';
import { cToF } from './temperature';

type StepInput = string | (Partial<Step> & { instruction: string });

function recipe(name: string, ingredients: (string | [string, string])[], steps: StepInput[], rest: Partial<Recipe> = {}): Recipe {
  return {
    id: 'r', cookbook_id: 'c', name, description: '', total_time: '', active_time: '', yield: '',
    difficulty: { overall: 1, technique: 1, timing: 1, ingredients: 1, equipment: 1 },
    safe_temp: null, equipment: [], tags: [], source: { type: 'original' }, notes: '',
    created_at: '', modified_at: '', cook_history: [],
    ingredients: ingredients.map((item): Ingredient => ({
      item: typeof item === 'string' ? item : item[1],
      amount: typeof item === 'string' ? '' : item[0],
      unit: '', prep: null, optional: false, substitutes: [],
    })),
    steps: steps.map((step, index): Step => ({
      index, title: '', time_minutes: 0, time_display: '', type: 'active', visual_prompt: '',
      ...(typeof step === 'string' ? { instruction: step } : step),
    })),
    ...rest,
  };
}

const plan = (r: Recipe, slots: ProbeSlot[] = [1, 2], settings?: ProbePlanSettings) => planProbes(r, slots, settings);
const f = (c: number) => Math.round(cToF(c));

const roastChicken = recipe('Classic Roast Chicken', [['1', 'whole chicken (4-5 lbs)'], 'butter', 'lemon'], [
  { title: 'Preheat Oven', instruction: 'Position rack in center of oven. Preheat oven to 425°F (220°C).', temperature: { value: 425, unit: '°F', target: 'oven' } },
  { title: 'Season the Bird', instruction: 'Gently loosen the skin over the breast meat with your fingers.' },
  { title: 'Roast the Chicken', instruction: 'Place chicken breast-side up on roasting rack in pan. Roast for 50-60 minutes, or until skin is golden brown and crispy, and internal temperature reaches 165°F at the thickest part of the thigh.', temperature: { value: 425, unit: '°F', target: 'oven' } },
  { title: 'Rest and Carve', instruction: 'Tent loosely with foil and let rest for 10-15 minutes.' },
], { safe_temp: { value: 165, unit: '°F', location: 'thickest part of thigh' } });

describe('planProbes', () => {
  it('uses both probes on a roast chicken: thigh and breast', () => {
    const { probes } = plan(roastChicken);
    expect(probes).toHaveLength(2);
    expect(probes[0]).toMatchObject({
      slot: 1, food: 'whole chicken', role: 'main', insertStep: 2, doneStep: 2, restStep: 3, suggested: false,
    });
    expect(probes[0].spot).toContain('thigh');
    expect(f(probes[0].targetC)).toBe(165);
    expect(f(probes[0].ovenC!)).toBe(425);
    expect(probes[1]).toMatchObject({ slot: 2, role: 'spot' });
    expect(probes[1].spot).toContain('breast');
  });

  it('uses all four when there are four, and one when there is one', () => {
    expect(plan(roastChicken, [1, 2, 3, 4]).probes.map((probe) => probe.slot)).toEqual([1, 2, 3, 4]);
    expect(plan(roastChicken, [1]).probes.map((probe) => probe.slot)).toEqual([1]);
    // Nothing owned: still says what to check, by hand
    expect(plan(roastChicken, []).probes.map((probe) => probe.slot)).toEqual([null]);
  });

  it('puts a spare probe in the stuffing when there is one', () => {
    const stuffed = recipe('Thanksgiving Turkey', ['whole turkey', 'bread cubes'], [
      'Fill the cavity loosely with the stuffing.',
      'Roast at 325°F until the thigh registers 165°F.',
    ]);
    expect(plan(stuffed).probes.map((probe) => probe.spot)).toEqual([
      expect.stringContaining('thigh'),
      'the centre of the stuffing',
    ]);
  });

  it('watches the smallest piece when cooking several', () => {
    const { probes } = plan(recipe('Baked Chicken', [['4', 'chicken breasts, boneless']], [
      'Bake at 400°F for 20 minutes until the internal temperature is 165°F.',
    ]));
    expect(probes.map((probe) => probe.food)).toEqual(['chicken breasts', 'chicken breasts']);
    expect(probes[1]).toMatchObject({ role: 'piece', spot: expect.stringContaining('smallest') });
    expect(f(probes[0].ovenC!)).toBe(400);
  });

  it('needs no second probe for a single steak', () => {
    expect(plan(recipe('Steak', [['1', 'ribeye steak']], ['Sear until it reads 130°F.'])).probes).toHaveLength(1);
  });

  it('suggests a safe temperature when the recipe leaves it out', () => {
    const { probes } = plan(recipe('Weeknight Salmon', [['4', 'salmon fillets'], 'lemon'], [
      'Preheat oven to 400°F.',
      'Place salmon on a baking sheet and bake for 12-15 minutes.',
      'Serve with lemon.',
    ]));
    expect(probes[0]).toMatchObject({ food: 'salmon', suggested: true, insertStep: 1, doneStep: 1 });
    expect(f(probes[0].targetC)).toBe(145);
  });

  it("uses the recipe's safe temperature for the step that cooks the food", () => {
    const { probes } = plan(recipe('Meatballs', ['ground beef'], ['Mix.', 'Bake for 20 minutes.'], {
      safe_temp: { value: 71, unit: '°C', location: 'centre' },
    }));
    expect(probes[0]).toMatchObject({ food: 'meatballs', targetC: 71, doneStep: 1, suggested: false });
  });

  it('knows a whole chicken when "whole" is given as the unit', () => {
    const imported = recipe('Sunday Chicken', ['chicken'], ['Roast at 425°F for 1 hour.']);
    imported.ingredients[0] = { ...imported.ingredients[0], amount: '1', unit: 'whole' };
    expect(plan(imported).probes.map(({ spot }) => spot)).toEqual([
      'the thickest part of the thigh, not touching the bone', 'the thickest part of the breast',
    ]);
  });

  it('leaves recipes with nothing to probe alone', () => {
    const none = [
      recipe('Chocolate Chip Cookies', ['flour', 'butter'], ['Preheat oven to 375°F.', 'Bake for 9-11 minutes.']),
      recipe('Chicken Noodle Soup', ['chicken broth', 'rotisserie chicken', 'egg noodles'], ['Simmer the broth 20 minutes.', 'Cook noodles.']),
      recipe('Beef Tacos', ['ground beef', 'tortillas'], ['Cook beef until browned.']),
      recipe('Beef Stir Fry', ['beef, sliced thinly', 'soy sauce'], ['Fry the beef for 3 minutes.']),
      recipe('Garlic Bread', ['french bread', 'garlic'], ['Bake at 400°F for 10 minutes.']),
      recipe('Garden Salad', ['lettuce'], ['Toss.']),
      recipe('Yeast Dough', ['flour', 'yeast'], ['Dissolve the yeast in 1 cup of water at 110°F.', 'Bake for 30 minutes.']),
      recipe('Overnight Oats', ['oats', 'milk'], ['Refrigerate at 40°F overnight.']),
    ];
    for (const r of none) expect(plan(r).probes, r.name).toEqual([]);
  });

  it('warns that the probes cannot measure frying oil or sugar', () => {
    const { probes, notes } = plan(recipe('Fried Chicken', ['chicken thighs', 'vegetable oil'], [
      'Heat the oil to 350°F in a heavy pot.',
      'Fry the chicken until the internal temperature reaches 165°F.',
    ]));
    expect(notes).toEqual([{ stepIndex: 0, kind: 'too-hot', targetC: expect.closeTo(176.7, 0) }]);
    expect(probes[0]).toMatchObject({ food: 'chicken thighs', doneStep: 1, ovenC: null });
    expect(plan(recipe('Caramels', ['sugar', 'cream'], ['Cook the sugar to 245°F.'])).notes).toHaveLength(1);
  });

  it('keeps probes out of pressure cookers and microwaves', () => {
    const { probes, notes } = plan(recipe('Instant Pot Pork', ['pork shoulder'], [
      'Pressure cook on high for 60 minutes until the pork reaches 200°F.',
    ]));
    expect(probes).toEqual([]);
    expect(notes[0]).toMatchObject({ kind: 'no-probe-appliance' });
  });

  it('puts the probe in when the food first goes in the oven', () => {
    const { probes } = plan(recipe('Prime Rib', ['prime rib roast'], [
      'Season the roast.',
      'Roast at 450°F for 20 minutes.',
      'Reduce oven to 325°F and roast until it registers 125°F in the center.',
      'Let rest 20 minutes.',
    ]), [1]);
    expect(probes[0]).toMatchObject({ food: 'prime rib', insertStep: 1, doneStep: 2, restStep: 3 });
    // The oven changes while the probe is in, so there is no one setting to check against
    expect(probes[0].ovenC).toBeNull();
    expect(f(probes[0].safeC!)).toBe(145);
  });

  it('follows milk up and back down with the same probe', () => {
    const result = plan(recipe('Homemade Yogurt', ['whole milk', 'yogurt'], [
      'Heat the milk to 180°F, stirring often.',
      'Let the milk cool to 110°F, then whisk in the yogurt.',
    ]), [1, 2]);
    expect(result.probes.map(({ food, direction, slot }) => ({ food, direction, slot }))).toEqual([
      { food: 'milk', direction: 'rise', slot: 1 },
      { food: 'milk', direction: 'fall', slot: 1 },
    ]);
    expect(continuesFrom(result.probes[1], result)).toBe(result.probes[0]);
    expect(result.probes[1].reusedAfter).toBeNull();
  });

  it('gives different foods in the oven together different probes', () => {
    const both = recipe('Surf and Turf', [['2', 'ribeye steaks'], ['2', 'salmon fillets']], [
      'Grill the steaks until they reach 130°F.',
      'Grill the salmon until it reaches 145°F.',
    ]);
    const mains = (slots: ProbeSlot[]) => plan(both, slots).probes.filter((probe) => probe.role === 'main');
    expect(mains([1, 2]).map((probe) => [probe.food, probe.slot])).toEqual([['ribeye steaks', 1], ['salmon', 2]]);
    // With only one it has to move on, and be washed
    expect(mains([1]).map((probe) => probe.slot)).toEqual([1, 1]);
    expect(mains([1])[1].reusedAfter).toBe('ribeye steaks');
  });

  describe('when something is made while the roast is in the oven', () => {
    const dinner = recipe('Roast Chicken and Mash', [['1', 'whole chicken'], 'milk'], [
      'Roast the chicken until the thigh reaches 165°F, about 1 hour.',
      'Meanwhile, warm the milk to 110°F.',
      'Mash the potatoes.',
    ]);
    const milkSlot = (probes: { food: string; slot: ProbeSlot | null }[]) => probes.find(({ food }) => food === 'milk')?.slot;

    it('leaves the probe in the chicken alone', () => {
      const { probes } = plan(dinner, [1, 2]);
      expect(probes.map(({ food, slot }) => [food, slot])).toEqual([['whole chicken', 1], ['milk', 2]]);
      expect(milkSlot(plan(dinner, [1]).probes)).toBeNull();
    });

    it('knows a probe is still busy even when the recipe does not say "meanwhile"', () => {
      const plain = { ...dinner, steps: dinner.steps.map((step, i) => (i === 1 ? { ...step, instruction: 'Warm the milk to 110°F.' } : step)) };
      const [chicken] = plan(plain, [1]).probes;
      const during = (stepIndex: number, done: string[]) =>
        milkSlot(planProbes(plain, [1], undefined, { stepIndex, pinned: { [chicken.id]: 1 }, done }).probes);
      expect(during(0, [])).toBe(1);
      expect(during(1, [])).toBeNull();
      expect(during(1, [chicken.id])).toBe(1);
    });
  });

  it('uses the low end of a range and one target per food per step', () => {
    const pork = plan(recipe('Pulled Pork', ['pork shoulder'], ['Smoke at 225°F until it reaches 195-205°F (90-96°C).']), [1]);
    expect(pork.probes).toHaveLength(1);
    expect(f(pork.probes[0].targetC)).toBe(195);
    expect(f(pork.probes[0].ovenC!)).toBe(225);

    const steak = plan(recipe('Steak', [['1', 'sirloin steak']], ['Cook until it reaches 130°F for medium-rare or 140°F for medium.']));
    expect(steak.probes.map((probe) => f(probe.targetC))).toEqual([130]);
  });

  it('reads separate breast and thigh temperatures', () => {
    const { probes } = plan(recipe('Roast Turkey', ['whole turkey'], [
      'Roast at 350°F until the breast reaches 160°F and the thigh reaches 175°F.',
    ]));
    expect(probes.map((probe) => [f(probe.targetC), probe.spot.includes('breast'), probe.slot])).toEqual([
      [160, true, 1],
      [175, false, 2],
    ]);
  });

  it('reads Celsius recipes', () => {
    const { probes } = plan(recipe('Roast Pork', ['pork loin'], ['Roast at 180°C until the core reaches 63 °C.']), [1]);
    expect(probes[0]).toMatchObject({ food: 'pork loin', targetC: 63, ovenC: 180 });
  });

  it('tells the food from the oven, whatever the wording', () => {
    const main = (name: string, ingredient: string, instruction: string) => {
      const [probe] = plan(recipe(name, [['1', ingredient]], [instruction]), [1]).probes;
      return probe && `${probe.direction} ${f(probe.targetC)}${probe.ovenC === null ? '' : ` in ${f(probe.ovenC)}`}`;
    };
    expect(main('Steak', 'ribeye steak', 'Grill the steak until 130°F.')).toBe('rise 130');
    expect(main('Beef Roast', 'beef roast', 'Roast until 120°F, then sear.')).toBe('rise 120');
    expect(main('Salmon', 'salmon', 'Bake the salmon until flaky and 125°F.')).toBe('rise 125');
    expect(main('Steak', 'ribeye steak', 'Take the steak off the grill at 130°F.')).toBe('rise 130');
    expect(main('Prime Rib', 'prime rib', 'Set the oven to 200°F. Roast until it reaches 120°F.')).toBe('rise 120 in 200');
    expect(main('Prime Rib', 'prime rib', 'Preheat the oven to 200°F. Roast at 200°F until 120°F.')).toBe('rise 120 in 200');
    expect(main('Steak', 'ribeye steak', 'Take the steak out of the fridge and sear until it reaches 130°F.')).toBe('rise 130');
    expect(main('Smoked Salmon', 'salmon', 'Keep a smoker temperature of 180°F until the salmon reaches 145°F.')).toBe('rise 145');
    expect(main('Beef Jerky', 'milk', 'Dry until crisp, 6 hours at 160°F.')).toBeUndefined();
    expect(main('Rolls', 'flour', 'Preheat the oven to 170°F, then turn it off. Let the dough rise in the oven at 80°F.')).toBeUndefined();
  });

  it('only waits for something to cool when the recipe says so', () => {
    const main = (name: string, ingredient: string, instruction: string) => {
      const [probe] = plan(recipe(name, [ingredient], [instruction]), [1]).probes;
      return `${probe.direction} ${f(probe.targetC)}`;
    };
    expect(main('Meatballs', 'ground beef', 'Drop the meatballs into the sauce and simmer until they reach 160°F.')).toBe('rise 160');
    expect(main('Lamb', 'lamb shoulder', 'Braise until the meat falls off the bone and reaches 200°F.')).toBe('rise 200');
    expect(main('Pulled Pork', 'pork shoulder', 'Smoke until the meat falls apart and registers 203°F.')).toBe('rise 203');
    expect(main('Steak', 'sirloin steak', 'Cook until it has a cool red center, 125°F.')).toBe('rise 125');
    expect(main('Yogurt', 'milk', 'Cool slightly, then heat the milk to 180°F.')).toBe('rise 180');
    expect(main('Yogurt', 'milk', 'Remove from the heat and let the milk cool to 110°F.')).toBe('fall 110');
    expect(main('Yogurt', 'milk', 'Wait until the milk drops back down to about 110°F.')).toBe('fall 110');
    expect(main('Yogurt', 'milk', 'Take the milk off the heat. Cool until it reaches 110°F.')).toBe('fall 110');
  });

  it("reads a bare number in the recipe's own unit", () => {
    const steps = (unit: string) => [`Heat the oven to 200°${unit}.`, 'Roast the chicken until it reaches 75 degrees inside.'];
    expect(plan(recipe('Chicken', ['whole chicken'], steps('C')), [1]).probes[0].targetC).toBe(75);
    expect(f(plan(recipe('Chicken', ['whole chicken'], steps('F')), [1]).probes[0].targetC)).toBe(75);
  });

  it('asks for the poultry temperature when ground turkey is used', () => {
    const [loaf] = plan(recipe('Classic Meatloaf', ['ground turkey', 'egg'], ['Bake at 350°F for 1 hour.']), [1]).probes;
    expect([f(loaf.targetC), f(loaf.safeC!), loaf.spot]).toEqual([165, 165, 'the centre, going in from the end']);
    const [beef] = plan(recipe('Classic Meatloaf', ['ground beef', 'egg'], ['Bake at 350°F for 1 hour.']), [1]).probes;
    expect(f(beef.safeC!)).toBe(160);
  });

  it('checks when bread and casseroles are done', () => {
    const bread = plan(recipe('Sourdough Bread', ['bread flour'], ['Bake at 450°F for 40 minutes.', 'Let rest 1 hour.'])).probes;
    expect(bread).toHaveLength(1);
    expect(bread[0]).toMatchObject({ profile: 'bread', suggested: true, restStep: null, doneStep: 0 });
    const casserole = plan(recipe('Chicken and Rice Casserole', ['cooked chicken', 'rice'], ['Bake at 350°F for 45 minutes.'])).probes;
    expect(casserole[0]).toMatchObject({ profile: 'casserole' });
  });

  it("applies the user's changes", () => {
    const [thigh, breast] = plan(roastChicken).probes;
    const changed = plan(roastChicken, [1, 2], {
      tasks: { [thigh.id]: { targetC: 80, pullEarly: true } },
      custom: [],
    }).probes;
    expect(changed[0]).toMatchObject({ targetC: 80, pullC: 77 });
    // The breast follows the main target unless changed itself
    expect(changed[1].targetC).toBe(80);

    const off = plan(roastChicken, [1, 2], { tasks: { [breast.id]: { off: true } }, custom: [] }).probes;
    expect(off.find((probe) => probe.id === breast.id)?.slot).toBeNull();
    expect(off.find((probe) => probe.slot === 2)?.spot).toContain('other thigh');
  });

  it('swaps probes when the one asked for is in use', () => {
    const before = plan(roastChicken);
    const settings = withSlot({ tasks: {}, custom: [] }, before, before.probes[0].id, 2);
    expect(plan(roastChicken, [1, 2], settings).probes.map((probe) => probe.slot)).toEqual([2, 1]);
  });

  it("keeps the user's changes when the recipe's steps move", () => {
    const [thigh] = plan(roastChicken).probes;
    const mine = { ...thigh, id: 'custom-1', food: 'potatoes', group: 'custom-1', role: 'custom' as const };
    const settings = { tasks: { [thigh.id]: { targetC: 80 }, 'custom-1': { slot: 2 as const } }, custom: [mine] };
    const longer = { ...roastChicken, steps: [{ ...roastChicken.steps[0], instruction: 'Salt it.' }, ...roastChicken.steps].map((step, index) => ({ ...step, index })) };
    const moved = movePlanSettings(settings, new Map(roastChicken.steps.map((_, i) => [i, i + 1])));
    const { probes } = plan(longer, [1, 2], moved);
    expect(probes.map(({ food, doneStep, targetC }) => [food, doneStep, targetC])).toEqual([
      ['whole chicken', thigh.doneStep + 1, 80],
      ['potatoes', thigh.doneStep + 1, thigh.targetC],
    ]);

    // The step they were for is gone
    expect(movePlanSettings(settings, new Map())).toEqual({ tasks: { 'custom-1': { slot: 2 } }, custom: [] });
  });

  it('never moves a probe that is already in the food', () => {
    const [thigh] = plan(roastChicken).probes;
    const { probes } = planProbes(roastChicken, [1, 2], undefined, { stepIndex: 2, pinned: { [thigh.id]: 2 }, done: [] });
    expect(probes.map((probe) => probe.slot)).toEqual([2, 1]);
  });

  it('gives something the user added a probe ahead of the spare spots', () => {
    const [thigh] = plan(roastChicken).probes;
    const potatoes = { ...thigh, id: 'custom-1', food: 'potatoes', profile: 'other', spot: 'the largest potato', group: 'custom-1', role: 'custom' as const };
    const { probes } = plan(roastChicken, [1, 2], { tasks: {}, custom: [potatoes] });
    expect(probes.map((probe) => [probe.food, probe.slot])).toEqual([['whole chicken', 1], ['potatoes', 2]]);
  });
});

describe('availableSlots', () => {
  it('prefers probes that have been heard from, then fills up to the number owned', () => {
    expect(availableSlots(2, [])).toEqual([1, 2]);
    expect(availableSlots(2, [{ slot: 3 }])).toEqual([1, 3]);
    expect(availableSlots(2, [{ slot: 3 }, { slot: 4 }])).toEqual([3, 4]);
    expect(availableSlots(2, [{ slot: 1 }, { slot: 2 }, { slot: 3 }])).toEqual([1, 2, 3]);
    expect(availableSlots(4, [{ slot: null }])).toEqual([1, 2, 3, 4]);
    expect(availableSlots(0, [])).toEqual([]);
  });
});
