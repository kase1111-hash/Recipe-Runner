// Sample Cookbook Data with Visual Prompts (Phase 2)
// These visual prompts are designed for AI image generation

import { readStored, writeStored } from '../services/storage';
import type { Cookbook, Recipe } from '../types';
import { moreSampleRecipes } from './moreSampleRecipes';

export const sampleCookbook: Cookbook = {
  id: 'classic-american-cooking',
  title: 'Classic American Cooking',
  description: 'Traditional American recipes with clear instructions and visual guidance',
  author: 'Recipe Runner',
  category: 'cooking',
  created_at: new Date().toISOString(),
  modified_at: new Date().toISOString(),
};

export const sampleRecipes: Recipe[] = [
  {
    id: 'classic-roast-chicken',
    cookbook_id: 'classic-american-cooking',
    name: 'Classic Roast Chicken',
    description: 'A perfectly roasted whole chicken with crispy skin and juicy meat',
    total_time: '1 hr 30 min',
    active_time: '20 min',
    yield: '4 servings',
    difficulty: {
      overall: 2,
      technique: 2,
      timing: 2,
      ingredients: 1,
      equipment: 2,
    },
    safe_temp: {
      value: 165,
      unit: '°F',
      location: 'thickest part of thigh, not touching bone',
    },
    equipment: [
      'Roasting pan with rack',
      'Meat thermometer',
      'Kitchen twine',
      'Paper towels',
    ],
    tags: ['dinner', 'protein', 'roasting', 'comfort food'],
    source: {
      type: 'original',
    },
    ingredients: [
      {
        item: 'whole chicken',
        amount: '4',
        unit: 'lb',
        prep: 'patted dry',
        optional: false,
        substitutes: ['two 2lb cornish hens'],
      },
      {
        item: 'unsalted butter',
        amount: '4',
        unit: 'tbsp',
        prep: 'softened',
        optional: false,
        substitutes: ['olive oil'],
      },
      {
        item: 'fresh thyme',
        amount: '2',
        unit: 'tbsp',
        prep: 'chopped',
        optional: false,
        substitutes: ['2 tsp dried thyme'],
      },
      {
        item: 'fresh rosemary',
        amount: '1',
        unit: 'tbsp',
        prep: 'chopped',
        optional: false,
        substitutes: ['1 tsp dried rosemary'],
      },
      {
        item: 'garlic',
        amount: '4',
        unit: 'cloves',
        prep: 'minced',
        optional: false,
        substitutes: ['1 tsp garlic powder'],
      },
      {
        item: 'lemon',
        amount: '1',
        unit: 'whole',
        prep: 'halved',
        optional: false,
        substitutes: [],
      },
      {
        item: 'kosher salt',
        amount: '1',
        unit: 'tbsp',
        prep: null,
        optional: false,
        substitutes: [],
      },
      {
        item: 'black pepper',
        amount: '1',
        unit: 'tsp',
        prep: 'freshly ground',
        optional: false,
        substitutes: [],
      },
    ],
    steps: [
      {
        index: 0,
        title: 'Preheat Oven',
        instruction: 'Position rack in center of oven. Preheat oven to 425°F (220°C). Allow at least 15 minutes for oven to fully preheat.',
        time_minutes: 15,
        time_display: '15 min',
        type: 'passive',
        tip: 'A properly preheated oven is crucial for crispy skin. Don\'t rush this step.',
        visual_prompt: 'Oven temperature dial or digital display showing 425°F. Oven door closed, orange heating element glow visible through glass window. Clean, modern kitchen oven.',
        temperature: {
          value: 425,
          unit: '°F',
          target: 'oven',
        },
        timer_default: 900,
      },
      {
        index: 1,
        title: 'Make Herb Butter',
        instruction: 'In a small bowl, combine softened butter, chopped thyme, rosemary, minced garlic, half the salt, and pepper. Mix until well combined into a fragrant herb paste.',
        time_minutes: 5,
        time_display: '5 min',
        type: 'active',
        tip: 'Make sure butter is truly soft (leave out for 30 min) - cold butter won\'t mix properly.',
        visual_prompt: 'Small glass bowl containing pale yellow herb butter with visible green flecks of thyme and rosemary. Butter is soft and creamy, not melted. A fork rests in the bowl showing the mixed texture. Herbs are evenly distributed throughout.',
        temperature: null,
        timer_default: null,
      },
      {
        index: 2,
        title: 'Prepare the Chicken',
        instruction: 'Remove chicken from refrigerator 30 minutes before cooking to bring to room temperature. Remove giblets from cavity if present. Pat the chicken completely dry inside and out with paper towels.',
        time_minutes: 5,
        time_display: '5 min',
        type: 'active',
        tip: 'A dry bird means crispy skin. Really get in there with the paper towels - this step is important!',
        visual_prompt: 'Raw whole chicken on a cutting board, skin appears dry and matte (not wet or shiny). Paper towels nearby, some used. Clean, pale yellow-pink skin color. Wings tucked, bird positioned breast-up.',
        temperature: null,
        timer_default: null,
      },
      {
        index: 3,
        title: 'Season the Bird',
        instruction: 'Gently loosen the skin over the breast meat with your fingers, being careful not to tear it. Spread half the herb butter under the skin directly on the meat. Rub remaining butter all over the outside of the chicken. Season generously with remaining salt.',
        time_minutes: 5,
        time_display: '5 min',
        type: 'active',
        tip: 'Be gentle - you don\'t want to tear the skin. Start at the neck cavity and work back.',
        visual_prompt: 'Hands gently lifting chicken skin from breast, showing the technique. Skin is separated from the meat but still attached at edges. Green-flecked herb butter visible being spread under the skin. Bird is on a clean cutting board.',
        temperature: null,
        timer_default: null,
      },
      {
        index: 4,
        title: 'Stuff and Truss',
        instruction: 'Place lemon halves inside the cavity. Tie legs together with kitchen twine to help the bird cook evenly. Tuck wing tips under the body.',
        time_minutes: 3,
        time_display: '3 min',
        type: 'active',
        tip: 'Trussing isn\'t just for looks - it helps the thighs cook at the same rate as the breast.',
        visual_prompt: 'Whole chicken trussed with white kitchen twine, legs tied together neatly. Wing tips tucked under. Halved lemon visible peeking from the cavity. Bird is golden from the butter coating, positioned on a roasting rack.',
        temperature: null,
        timer_default: null,
      },
      {
        index: 5,
        title: 'Roast the Chicken',
        instruction: 'Place chicken breast-side up on roasting rack in pan. Roast for 50-60 minutes, or until skin is golden brown and crispy, and internal temperature reaches 165°F at the thickest part of the thigh.',
        time_minutes: 55,
        time_display: '55 min',
        type: 'passive',
        tip: 'Don\'t open the oven door for the first 30 minutes - you\'ll lose crucial heat.',
        visual_prompt: 'Beautifully roasted whole chicken in roasting pan, skin is deep golden brown and crispy looking with visible crisp texture. Rendered juices in the bottom of the pan. Bird looks plump and perfectly cooked.',
        temperature: {
          value: 425,
          unit: '°F',
          target: 'oven',
        },
        timer_default: 3300,
      },
      {
        index: 6,
        title: 'Rest and Carve',
        instruction: 'Transfer chicken to cutting board. Tent loosely with foil and let rest for 10-15 minutes. This allows juices to redistribute. Carve and serve.',
        time_minutes: 15,
        time_display: '15 min',
        type: 'passive',
        tip: 'Resting is crucial - cut too early and all the juices run out. Patience pays off!',
        visual_prompt: 'Roasted chicken resting on wooden cutting board, loosely tented with aluminum foil. Foil is not tight, allowing steam to escape. Juices pooling slightly on the board. A carving knife and fork nearby.',
        temperature: null,
        timer_default: 900,
      },
    ],
    notes: 'Save the pan drippings for gravy! The lemon adds moisture but the flavor is subtle.',
    created_at: new Date().toISOString(),
    modified_at: new Date().toISOString(),
    cook_history: [],
  },
  {
    id: 'chocolate-chip-cookies',
    cookbook_id: 'classic-american-cooking',
    name: 'Perfect Chocolate Chip Cookies',
    description: 'Chewy, gooey chocolate chip cookies with crispy edges',
    total_time: '45 min',
    active_time: '20 min',
    yield: '24 cookies',
    difficulty: {
      overall: 2,
      technique: 2,
      timing: 2,
      ingredients: 1,
      equipment: 1,
    },
    safe_temp: null,
    equipment: [
      'Stand mixer or hand mixer',
      'Baking sheets',
      'Parchment paper',
      'Wire cooling rack',
    ],
    tags: ['baking', 'dessert', 'cookies', 'chocolate'],
    source: {
      type: 'original',
    },
    ingredients: [
      {
        item: 'all-purpose flour',
        amount: '2 1/4',
        unit: 'cups',
        prep: null,
        optional: false,
        substitutes: [],
      },
      {
        item: 'unsalted butter',
        amount: '1',
        unit: 'cup',
        prep: 'softened',
        optional: false,
        substitutes: [],
      },
      {
        item: 'granulated sugar',
        amount: '3/4',
        unit: 'cup',
        prep: null,
        optional: false,
        substitutes: [],
      },
      {
        item: 'brown sugar',
        amount: '3/4',
        unit: 'cup',
        prep: 'packed',
        optional: false,
        substitutes: [],
      },
      {
        item: 'eggs',
        amount: '2',
        unit: 'large',
        prep: 'room temperature',
        optional: false,
        substitutes: ['flax eggs for vegan'],
      },
      {
        item: 'vanilla extract',
        amount: '1',
        unit: 'tsp',
        prep: null,
        optional: false,
        substitutes: [],
      },
      {
        item: 'baking soda',
        amount: '1',
        unit: 'tsp',
        prep: null,
        optional: false,
        substitutes: [],
      },
      {
        item: 'salt',
        amount: '1',
        unit: 'tsp',
        prep: null,
        optional: false,
        substitutes: [],
      },
      {
        item: 'chocolate chips',
        amount: '2',
        unit: 'cups',
        prep: null,
        optional: false,
        substitutes: ['chopped chocolate bar'],
      },
    ],
    steps: [
      {
        index: 0,
        title: 'Preheat and Prep',
        instruction: 'Preheat oven to 375°F (190°C). Line baking sheets with parchment paper.',
        time_minutes: 10,
        time_display: '10 min',
        type: 'passive',
        tip: null,
        visual_prompt: 'Baking sheet lined with white parchment paper, perfectly flat with no wrinkles. Sheet is empty and ready. Clean kitchen counter background.',
        temperature: {
          value: 375,
          unit: '°F',
          target: 'oven',
        },
        timer_default: null,
      },
      {
        index: 1,
        title: 'Cream Butter and Sugars',
        instruction: 'In a large bowl or stand mixer, beat softened butter with both sugars until light and fluffy, about 3-4 minutes. Scrape down the sides halfway through.',
        time_minutes: 4,
        time_display: '4 min',
        type: 'active',
        tip: 'This step creates air pockets for chewy cookies. Don\'t shortcut it!',
        visual_prompt: 'Stand mixer bowl viewed from above containing pale yellow, fluffy butter-sugar mixture with visible air pockets throughout. Texture is light and airy, volume has increased noticeably from starting ingredients. No visible sugar granules. Mixture holds soft peaks on the paddle attachment.',
        temperature: null,
        timer_default: 240,
      },
      {
        index: 2,
        title: 'Add Eggs and Vanilla',
        instruction: 'Add eggs one at a time, beating well after each addition. Add vanilla extract and mix until combined.',
        time_minutes: 2,
        time_display: '2 min',
        type: 'active',
        tip: 'Room temperature eggs incorporate better and won\'t deflate your batter.',
        visual_prompt: 'Mixer bowl with creamy, smooth batter showing eggs just incorporated. Texture is uniform and creamy, slightly glossy. No streaks of egg visible. Batter clings to paddle attachment in a smooth ribbon.',
        temperature: null,
        timer_default: null,
      },
      {
        index: 3,
        title: 'Mix Dry Ingredients',
        instruction: 'In a separate bowl, whisk together flour, baking soda, and salt. Gradually add to wet ingredients, mixing on low speed until just combined.',
        time_minutes: 3,
        time_display: '3 min',
        type: 'active',
        tip: 'Don\'t overmix once flour is added - this makes tough cookies.',
        visual_prompt: 'Cookie dough in mixer bowl with some flour still visible in streaks but mostly incorporated. Dough looks thick and slightly shaggy. Not smooth and not overworked. Last bits of flour visible around edges.',
        temperature: null,
        timer_default: null,
      },
      {
        index: 4,
        title: 'Fold in Chocolate Chips',
        instruction: 'Remove bowl from mixer. Using a rubber spatula, fold in chocolate chips until evenly distributed throughout the dough.',
        time_minutes: 1,
        time_display: '1 min',
        type: 'active',
        tip: 'Use a big spatula and fold gently - think of it like folding a letter.',
        visual_prompt: 'Cookie dough in bowl with dark chocolate chips evenly distributed throughout. Rubber spatula mid-fold showing the folding technique. Chocolate chips visible on surface and throughout dough. Dough has thick, scoopable consistency.',
        temperature: null,
        timer_default: null,
      },
      {
        index: 5,
        title: 'Scoop and Arrange',
        instruction: 'Using a cookie scoop or tablespoon, drop rounded dough balls onto prepared baking sheets. Space 2 inches apart to allow for spreading.',
        time_minutes: 5,
        time_display: '5 min',
        type: 'active',
        tip: 'Keep dough balls uniform in size for even baking.',
        visual_prompt: 'Parchment-lined baking sheet with uniformly rounded cookie dough balls arranged in rows, spaced evenly about 2 inches apart. Each ball is about 1.5 inches in diameter, slightly rough on top. Chocolate chips visible in dough.',
        temperature: null,
        timer_default: null,
      },
      {
        index: 6,
        title: 'Bake',
        instruction: 'Bake for 9-11 minutes, until edges are golden brown but centers still look slightly underdone. They will continue to cook on the hot pan.',
        time_minutes: 10,
        time_display: '10 min',
        type: 'passive',
        tip: 'Slightly underdone is the secret to chewy cookies - they firm up as they cool.',
        visual_prompt: 'Baked cookies on parchment paper, edges are golden brown and set, centers look slightly puffy and pale. Cookies have spread and flattened but not too thin. Some chocolate chips visible melted on surface.',
        temperature: {
          value: 375,
          unit: '°F',
          target: 'oven',
        },
        timer_default: 600,
      },
      {
        index: 7,
        title: 'Cool',
        instruction: 'Let cookies cool on baking sheet for 5 minutes, then transfer to wire rack to cool completely. Cookies will firm up as they cool.',
        time_minutes: 5,
        time_display: '5 min',
        type: 'passive',
        tip: 'Moving them too soon will cause them to break. Be patient!',
        visual_prompt: 'Golden brown cookies cooling on wire rack, showing characteristic crackled surface texture. Cookies are flat with slightly raised centers. Chocolate chips appear set but still slightly melted. Clean kitchen background.',
        temperature: null,
        timer_default: 300,
      },
    ],
    notes: 'Dough can be refrigerated for up to 3 days - cold dough actually makes better cookies!',
    created_at: new Date().toISOString(),
    modified_at: new Date().toISOString(),
    cook_history: [],
  },
  ...moreSampleRecipes,
];

/** Which sample recipes this device has offered. true: the first two, before it kept a list. */
interface OfferedSamples {
  offered: true | string[];
}

const FIRST_SAMPLES = ['classic-roast-chicken', 'chocolate-chip-cookies'];
const allSamples = () => sampleRecipes.map(({ id }) => id);

/** Fill a new, empty library */
export async function seedSampleData(): Promise<void> {
  // Once only: whoever deletes the samples doesn't want them back
  if (readStored('samples')) return;
  const { db } = await import('../db');

  // Run check + insert in one transaction so concurrent callers (StrictMode
  // double-invokes the init effect; a second tab races the same way) can't
  // both pass the count check and collide on the same primary keys
  const filled = await db.transaction('rw', [db.cookbooks, db.recipes, db.syncBase], async () => {
    // An empty library that has been synced was emptied on purpose
    if ((await db.cookbooks.count()) > 0 || (await db.syncBase.count()) > 0) return false;

    // put() is idempotent on the fixed sample ids, unlike add()
    await db.cookbooks.put(sampleCookbook);
    await db.recipes.bulkPut(sampleRecipes);
    console.log('Sample data seeded successfully');
    return true;
  });
  writeStored<OfferedSamples>('samples', { offered: filled ? allSamples() : FIRST_SAMPLES });
}

/**
 * Add the sample recipes that came with an update of the app, once. Sync first:
 * this device may not know yet that the samples were deleted on another one.
 */
export async function addNewSamples(): Promise<void> {
  const record = readStored<OfferedSamples>('samples');
  if (!record) return;
  const offered = Array.isArray(record.offered) ? record.offered : FIRST_SAMPLES;
  const fresh = sampleRecipes.filter(({ id }) => !offered.includes(id));
  if (fresh.length === 0) return;

  const { db } = await import('../db');
  await db.transaction('rw', [db.cookbooks, db.recipes, db.syncBase], async () => {
    // Whoever deleted the cookbook doesn't want more of it
    if (!(await db.cookbooks.get(sampleCookbook.id))) return;
    const here = await db.recipes.bulkGet(fresh.map(({ id }) => id));
    // Synced before but not here: deleted
    const synced = await db.syncBase.bulkGet(fresh.map(({ id }) => `recipes/${id}`));
    await db.recipes.bulkAdd(fresh.filter((_, i) => !here[i] && !synced[i]));
  });
  writeStored<OfferedSamples>('samples', { offered: allSamples() });
}
