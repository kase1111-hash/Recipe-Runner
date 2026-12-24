import { describe, expect, it } from 'vitest';
import { parseIngredientLine, recipeFromHtml } from './recipeSchema';

const page = (data: unknown) =>
  `<html><head><script type="application/ld+json">{"@type":"WebSite"}</script>
   <script type="application/ld+json">${JSON.stringify(data)}</script></head><body>Lots of ads</body></html>`;

const CHICKEN = {
  '@type': ['Recipe', 'NewsArticle'],
  name: 'Grandma&#39;s Roast Chicken',
  description: '<p>Crisp &amp; juicy</p>',
  prepTime: 'PT20M',
  cookTime: 'PT1H10M',
  recipeYield: ['6', '6 servings'],
  recipeCategory: ['Dinner'],
  recipeCuisine: 'French',
  keywords: 'Chicken, Sunday roast',
  recipeIngredient: ['1 (4-pound) whole chicken, patted dry', '1 &frac12; tbsp. olive oil'],
  recipeInstructions: [
    {
      '@type': 'HowToSection',
      name: 'Roast',
      itemListElement: [
        { '@type': 'HowToStep', text: 'Preheat the oven to 425°F.' },
        { '@type': 'HowToStep', name: 'Roast it', text: 'Roast for 1 hour to 1 hour 10 minutes, until the thigh reads 165°F.' },
      ],
    },
    { '@type': 'HowToStep', text: 'Let it rest for 10 to 15 minutes. Carve.' },
  ],
};

describe('recipeFromHtml', () => {
  it('reads a full recipe, sections included', () => {
    const recipe = recipeFromHtml(page({ '@graph': [{ '@type': 'WebPage' }, CHICKEN] }), 'https://example.com/chicken')!;
    expect(recipe).toMatchObject({
      name: "Grandma's Roast Chicken",
      description: 'Crisp & juicy',
      total_time: '1 hr 30 min',
      active_time: '20 min',
      yield: '6 servings',
      course_type: 'main_course',
      cuisine: 'French',
      tags: ['chicken', 'sunday roast'],
      source: { type: 'url', url: 'https://example.com/chicken' },
    });
    expect(recipe.steps.map(({ title, time_minutes, timer_default, type }) => [title, time_minutes, timer_default, type])).toEqual([
      ['Preheat the oven to 425°F', 0, null, 'active'],
      ['Roast it', 70, 4200, 'passive'],
      ['Let it rest', 15, 900, 'passive'],
    ]);
  });

  it('splits instructions given as one block of text', () => {
    const recipe = recipeFromHtml(page({ ...CHICKEN, recipeInstructions: '1. Mix it.\n2. Bake 20 minutes.' }), 'https://example.com')!;
    expect(recipe.steps.map((step) => step.instruction)).toEqual(['Mix it.', 'Bake 20 minutes.']);
  });

  it('gives up on pages without a usable recipe, so the AI can try', () => {
    expect(recipeFromHtml('<p>Hello</p>', 'https://example.com')).toBeNull();
    expect(recipeFromHtml('<script type="application/ld+json">{oops</script>', 'https://example.com')).toBeNull();
    expect(recipeFromHtml(page({ ...CHICKEN, recipeInstructions: [] }), 'https://example.com')).toBeNull();
  });
});

describe('parseIngredientLine', () => {
  it.each([
    ['2 cups all-purpose flour, sifted', '2', 'cups', 'all-purpose flour', 'sifted'],
    ['1 1/2 tsp. salt', '1 1/2', 'tsp.', 'salt', null],
    ['½ cup of sugar', '½', 'cup', 'sugar', null],
    ['1 (14-ounce) can tomatoes', '1', '(14-ounce) can', 'tomatoes', null],
    ['3 large eggs', '3', 'large', 'eggs', null],
    ['1-2 cloves garlic, minced', '1-2', 'cloves', 'garlic', 'minced'],
    ['250g butter', '250', 'g', 'butter', null],
    ['Salt and pepper', '', '', 'Salt and pepper', null],
    ['4 garlic cloves', '4', '', 'garlic cloves', null],
  ])('reads "%s"', (line, amount, unit, item, prep) => {
    expect(parseIngredientLine(line)).toMatchObject({ amount, unit, item, prep, optional: false });
  });

  it('spots optional ingredients', () => {
    expect(parseIngredientLine('1 tsp chili flakes (optional)')).toMatchObject({ item: 'chili flakes', optional: true });
  });
});

describe('common lines on recipe sites', () => {
  it.each([
    ['Simmer for 1/2 hour.', 30],
    ['Bake for 1 1/2 hours.', 90],
    ['Braise 1½ hours.', 90],
    ['Roast for 1 to 1 1/2 hours.', 90],
    ['Cook for ½ hour.', 30],
    ['Bake 45 minutes to 1 hour.', 60],
  ])('times "%s"', (instruction, minutes) => {
    const recipe = recipeFromHtml(page({ ...CHICKEN, recipeInstructions: [instruction] }), 'https://example.com')!;
    expect(recipe.steps[0]).toMatchObject({ time_minutes: minutes, timer_default: minutes * 60 });
  });

  it.each([
    ['1 whole chicken', '1', '', 'whole chicken', null],
    ['1 (4 pound) whole chicken', '1', '(4 pound)', 'whole chicken', null],
    ['1 (14-ounce) can tomatoes, drained', '1', '(14-ounce) can', 'tomatoes', 'drained'],
    ['2 pounds boneless, skinless chicken breasts', '2', 'pounds', 'boneless, skinless chicken breasts', null],
    ['4 boneless, skinless chicken thighs, trimmed', '4', '', 'boneless, skinless chicken thighs', 'trimmed'],
    ['1 large onion, finely chopped', '1', 'large', 'onion', 'finely chopped'],
  ])('reads "%s"', (line, amount, unit, item, prep) => {
    expect(parseIngredientLine(line)).toMatchObject({ amount, unit, item, prep });
  });
});
