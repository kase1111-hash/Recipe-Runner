import { describe, expect, it } from 'vitest';
import { sampleRecipes } from '../data/sampleCookbook';
import type { Recipe } from '../types';
import { gramsOf, keyOf, stepOfTarget, weighTargets } from './ingredientWeights';
import { scaleRecipe } from './recipeScaling';

const grams = (amount: string, unit: string, item: string) => gramsOf({ amount, unit, item });
const named = (name: string) => sampleRecipes.find((recipe) => recipe.name === name) as Recipe;

describe('gramsOf', () => {
  it('converts cups and spoons by ingredient', () => {
    expect(grams('2 1/2', 'cups', 'all-purpose flour')).toBe(300);
    expect(grams('¾', 'cup', 'light brown sugar')).toBe(160);
    expect(grams('1', 'cup', 'granulated sugar')).toBe(200);
    expect(grams('1/2', 'cup', 'powdered sugar')).toBe(57);
    expect(grams('8', 'tbsp', 'unsalted butter')).toBe(114);
    expect(grams('1', 'stick', 'butter')).toBe(113);
    expect(grams('2', 'cups', 'buttermilk')).toBe(480);
    expect(grams('1/4', 'cup', 'peanut butter')).toBe(68);
    expect(grams('250', 'ml', 'whole milk')).toBe(254);
  });

  it('takes weights as they are, for any food', () => {
    expect(grams('1', 'lb', 'elbow macaroni')).toBe(454);
    expect(grams('500', 'g', 'something new')).toBe(500);
    expect(grams('8', 'oz', 'egg noodles')).toBe(227);
  });

  it('leaves alone what a scale is no help with', () => {
    expect(grams('1', 'tsp', 'granulated sugar')).toBeNull(); // Too light
    expect(grams('14', 'lb', 'turkey')).toBeNull();           // Too heavy
    expect(grams('2', 'whole', 'eggs')).toBeNull();
    expect(grams('1', 'can', 'crushed tomatoes')).toBeNull();
    expect(grams('2-3', 'tbsp', 'all-purpose flour')).toBeNull();
    expect(grams('to taste', '', 'sugar')).toBeNull();
    expect(grams('2', 'cups', 'sugar snap peas')).toBeNull();
    expect(grams('1', 'cup', 'butter lettuce')).toBeNull();
    expect(grams('1', 'cup', 'fresh parsley')).toBeNull();
  });
});

describe('weighTargets', () => {
  const asked = (recipe: Recipe) => weighTargets(recipe).filter(({ matters }) => matters).map(({ item, grams }) => `${item} ${grams}`);

  it('asks only for what would spoil the dish', () => {
    expect(asked(named('Fluffy Buttermilk Pancakes'))).toEqual(['all-purpose flour 240']);
    expect(asked(named('Banana Bread'))).toEqual(['all-purpose flour 240', 'brown sugar 160']);
    expect(asked(named('Classic Apple Pie'))).toEqual(['all-purpose flour 300', 'light brown sugar 160']);
    // The roux in the mac and cheese isn't baking, and a roast has nothing to measure out
    for (const name of ['Baked Mac and Cheese', 'Herb-Crusted Prime Rib', 'Brown Sugar Glazed Ham', 'Beef and Bean Chili']) {
      expect(asked(named(name)), name).toEqual([]);
    }
  });

  it('asks for the liquid in bread, but not for flour to dust with', () => {
    const ingredient = (amount: string, unit: string, item: string, prep: string | null = null) =>
      ({ amount, unit, item, prep, optional: false, substitutes: [] });
    const bread = {
      ...named('Banana Bread'),
      ingredients: [
        ingredient('4', 'cups', 'bread flour'),
        ingredient('1 1/2', 'cups', 'warm water'),
        ingredient('2', 'tsp', 'instant yeast'),
        ingredient('1/2', 'cup', 'flour', 'for dusting'),
      ],
    };
    expect(asked(bread)).toEqual(['bread flour 480', 'warm water 356']);
  });

  it('asks for the same ingredients when a recipe is scaled, only more of them', () => {
    const scaled = (name: string, factor: number) => scaleRecipe(named(name), factor * Number(/\d+/.exec(named(name).yield)));
    expect(asked(scaled('Fluffy Buttermilk Pancakes', 2))).toEqual(['all-purpose flour 480']);
    expect(asked(scaled('Baked Mac and Cheese', 4))).toEqual([]);
  });
});

describe('stepOfTarget', () => {
  it('finds the step where each ingredient goes in', () => {
    const pie = named('Classic Apple Pie');
    const steps = stepOfTarget(pie);
    const titleFor = (item: string) => {
      const index = pie.ingredients.findIndex((ingredient) => ingredient.item === item);
      return pie.steps[steps[keyOf(pie.ingredients[index], index)]]?.instruction ?? '';
    };
    expect(titleFor('all-purpose flour')).toMatch(/flour/);
    expect(titleFor('granulated sugar')).not.toBe(titleFor('light brown sugar'));
    expect(titleFor('light brown sugar')).toMatch(/brown sugar/);
  });

  it('knows a step for everything the sample recipes ask to weigh', () => {
    for (const recipe of sampleRecipes) {
      const steps = stepOfTarget(recipe);
      const lost = weighTargets(recipe).filter(({ key, matters }) => matters && !(key in steps));
      expect(lost.map(({ item }) => `${recipe.name}: ${item}`)).toEqual([]);
    }
  });
});
