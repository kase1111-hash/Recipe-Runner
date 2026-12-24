import { describe, expect, it } from 'vitest';
import { planProbes } from '../services/probePlanner';
import { scaleRecipe } from '../services/recipeScaling';
import { cToF } from '../services/temperature';
import { moreSampleRecipes } from './moreSampleRecipes';
import { sampleRecipes } from './sampleCookbook';

const text = (recipe: (typeof sampleRecipes)[number]) => recipe.steps.map(({ instruction }) => instruction).join('\n').toLowerCase();

it('gives every sample recipe its own id', () => {
  expect(new Set(sampleRecipes.map(({ id }) => id)).size).toBe(sampleRecipes.length);
});

describe.each(moreSampleRecipes.map((recipe) => [recipe.name, recipe] as const))('%s', (_name, recipe) => {
  it('uses every ingredient', () => {
    const steps = text(recipe);
    // "fresh rosemary" is "the rosemary" in a step, and "eggs" may be "the egg"
    const missing = recipe.ingredients.filter(({ item }) =>
      !item.toLowerCase().split(' ').some((word) => word.length > 2 && !GENERIC.has(word) && steps.includes(word.replace(/(?:es|s)$/, '')))
    );
    expect(missing.map(({ item }) => item)).toEqual([]);
  });

  it('keeps amounts out of the steps, where scaling cannot change them', () => {
    expect(text(recipe).match(/[\d/½¼¾]+ ?(?:cups?|tbsp|tablespoons?|tsp|teaspoons?|lbs?|pounds?|oz|ounces?|cloves?|sticks?|grams?|g|ml)\b/g)).toBeNull();
    const doubled = scaleRecipe(recipe, 2 * Number(/\d+/.exec(recipe.yield)));
    for (const { item, amount } of doubled.ingredients) expect(amount, item).toMatch(/^\d[\d\s/]*$/);
  });

  it('has steps in order, with timers that ring in time', () => {
    recipe.steps.forEach((step, index) => {
      expect(step.index).toBe(index);
      expect(step.tip).toBeTruthy();
      expect(step.visual_prompt).toBeTruthy();
      if (step.timer_default) expect(step.timer_default).toBeLessThanOrEqual(step.time_minutes * 60);
      if (step.temperature) expect(step.temperature.value).toBeGreaterThanOrEqual(250);
    });
  });
});

const GENERIC = new Set(['fresh', 'dried', 'ground', 'unsalted', 'whole', 'all-purpose', 'large', 'yellow', 'red']);

it('plans the probes for the right temperatures', () => {
  const targets = Object.fromEntries(
    moreSampleRecipes.map((recipe) => [recipe.name, [...new Set(planProbes(recipe, [1, 2]).probes.map(({ pullC }) => Math.round(cToF(pullC))))]])
  );
  expect(targets).toEqual({
    'Herb-Crusted Prime Rib': [120],
    'Brown Sugar Glazed Ham': [140],
    'Classic Meatloaf': [160],
    'Oven Pulled Pork': [203],
    'Classic Cheeseburgers': [160],
    'Beef and Bean Chili': [],
    'Chicken Noodle Soup': [165],
    'Creamy Mashed Potatoes': [],
    'Baked Mac and Cheese': [],
    'Flaky Buttermilk Biscuits': [],
    'Fluffy Buttermilk Pancakes': [],
    'Banana Bread': [200],
    'Classic Apple Pie': [],
  });
});
