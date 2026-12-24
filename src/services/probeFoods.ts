// What the probe planner knows about each food: where the probe goes, the safe
// temperature, and where spare probes are most useful.
//
// Safe minimums are the USDA's: https://www.fsis.usda.gov (Safe Temperature Chart)

import { fToC } from './temperature';

export interface Doneness {
  label: string;
  c: number;
}

export interface FoodProfile {
  key: string;
  /** Matched against ingredient names, step text and the recipe name */
  match: RegExp;
  safeC: number | null;
  /** Suggested when a recipe cooks this food without giving a temperature */
  targetC: number;
  spot: string;
  /** Best uses for spare probes, most useful first */
  extraSpots: string[];
  /** Usually cooked as several separate pieces */
  pieces: boolean;
  /** How far the centre typically climbs while resting */
  carryC: number;
  doneness: Doneness[];
  /** Suggest a target even if the recipe gives none */
  suggest: boolean;
  /** Foods in one family can stand in for each other's name ("the chicken" = the thighs) */
  family: string;
  /** Made by the recipe rather than bought, so never recognised from an ingredient */
  dish?: boolean;
}

const f = (label: string, fahrenheit: number): Doneness => ({ label, c: fToC(fahrenheit) });

const RED_MEAT_DONENESS = [f('Rare', 125), f('Medium-rare', 135), f('Medium', 145), f('Medium-well', 150), f('Well done', 160)];
const PIECE_EXTRAS = ['the smallest piece, which finishes first', 'a piece from another part of the pan, since heat is uneven'];

const POULTRY_SAFE = fToC(165);
const GROUND_SAFE = fToC(160);
const WHOLE_CUT_SAFE = fToC(145);

const BIRDS = '(?:chicken|turkey|duck|goose|capon|cornish hen|game hen|hen)s?';

// Order matters: the first match wins, so specific cuts come before general ones
export const FOOD_PROFILES: FoodProfile[] = [
  {
    key: 'ground-poultry', family: 'ground', dish: true,
    match: /\b(?:turkey|chicken) (?:burger|meatball|patt(?:y|ie))s?\b/i,
    safeC: POULTRY_SAFE, targetC: POULTRY_SAFE, spot: 'the centre, going in from the side',
    extraSpots: PIECE_EXTRAS, pieces: true, carryC: 2, doneness: [f('Safe', 165)], suggest: true,
  },
  {
    key: 'poultry-meatloaf', family: 'ground', dish: true,
    match: /\b(?:turkey|chicken) meat ?loa(?:f|ves)\b/i,
    safeC: POULTRY_SAFE, targetC: POULTRY_SAFE, spot: 'the centre, going in from the end',
    extraSpots: ['the opposite end'], pieces: false, carryC: 3, doneness: [f('Safe', 165)], suggest: true,
  },
  {
    key: 'poultry-breast', family: 'poultry',
    match: /\b(?:chicken|turkey|duck) breasts?\b(?![- ]side)|\bbreasts? of (?:chicken|turkey|duck)\b/i,
    safeC: POULTRY_SAFE, targetC: POULTRY_SAFE, spot: 'the thickest part, going in from the side',
    extraSpots: PIECE_EXTRAS, pieces: true, carryC: 3, doneness: [f('Safe', 165)], suggest: true,
  },
  {
    key: 'poultry-thigh', family: 'poultry',
    match: /\b(?:chicken|turkey|duck) (?:thigh|leg|drumstick|quarter)s?\b|\bdrumsticks?\b/i,
    safeC: POULTRY_SAFE, targetC: POULTRY_SAFE, spot: 'the thickest part, next to but not touching the bone',
    extraSpots: PIECE_EXTRAS, pieces: true, carryC: 3, doneness: [f('Safe', 165), f('Tender', 175)], suggest: true,
  },
  {
    key: 'whole-bird', family: 'poultry',
    match: new RegExp(`\\b(?:whole|roast(?:ed|ing)?|spatchcocked|smoked|beer[- ]can) (?:\\w+ )?${BIRDS}\\b|\\bturkey\\b(?! (?:bacon|sausage|sandwich|deli|slices|pan|baster))`, 'i'),
    safeC: POULTRY_SAFE, targetC: POULTRY_SAFE, spot: 'the thickest part of the thigh, not touching the bone',
    extraSpots: ['the thickest part of the breast', 'the other thigh, since ovens heat unevenly', 'the other side of the breast'],
    pieces: false, carryC: 3, doneness: [f('Safe', 165), f('Tender thighs', 175)], suggest: true,
  },
  {
    key: 'poultry', family: 'poultry',
    match: new RegExp(`\\b${BIRDS}\\b`, 'i'),
    safeC: POULTRY_SAFE, targetC: POULTRY_SAFE, spot: 'the thickest part, not touching any bone',
    extraSpots: PIECE_EXTRAS, pieces: true, carryC: 3, doneness: [f('Safe', 165)], suggest: true,
  },
  {
    key: 'meatloaf', family: 'ground', dish: true,
    match: /\bmeat ?loa(?:f|ves)\b/i,
    safeC: GROUND_SAFE, targetC: GROUND_SAFE, spot: 'the centre, going in from the end',
    extraSpots: ['the opposite end'], pieces: false, carryC: 3, doneness: [f('Safe', 160)], suggest: true,
  },
  {
    key: 'ground', family: 'ground',
    match: /\b(?:ham)?burgers?\b(?! buns?)|\bpatt(?:y|ies)\b|\bmeatballs?\b|\bsausages?\b|\bbratwursts?\b/i,
    safeC: GROUND_SAFE, targetC: GROUND_SAFE, spot: 'the centre, going in from the side',
    extraSpots: PIECE_EXTRAS, pieces: true, carryC: 2, doneness: [f('Safe', 160)], suggest: true,
  },
  {
    key: 'low-and-slow', family: 'meat',
    match: /\b(?:pork|boston) (?:shoulder|butt)\b|\bpulled pork\b|\bbrisket\b|\bchuck roast\b|\bpot roast\b|\bpicnic (?:roast|shoulder)\b/i,
    safeC: WHOLE_CUT_SAFE, targetC: fToC(203), spot: 'the thickest part, away from bone and pockets of fat',
    extraSpots: ['the thinner end, which finishes first', 'the opposite side of the thickest part'],
    pieces: false, carryC: 3, doneness: [f('Sliceable', 190), f('Tender', 203)], suggest: true,
  },
  {
    key: 'ham', family: 'ham',
    match: /\bham\b/i,
    safeC: fToC(140), targetC: fToC(140), spot: 'the thickest part, not touching the bone',
    extraSpots: ['the opposite side of the bone'], pieces: false, carryC: 4,
    doneness: [f('Pre-cooked, warmed', 140), f('Fresh ham', 145)], suggest: true,
  },
  {
    key: 'pork-pieces', family: 'meat',
    match: /\bpork (?:chop|cutlet|medallion|steak)s?\b/i,
    safeC: WHOLE_CUT_SAFE, targetC: WHOLE_CUT_SAFE, spot: 'the centre, going in from the side, away from bone',
    extraSpots: PIECE_EXTRAS, pieces: true, carryC: 3, doneness: [f('Medium', 145), f('Well done', 160)], suggest: true,
  },
  {
    key: 'pork-roast', family: 'meat',
    match: /\bpork (?:tender)?loins?\b|\bpork roast\b|\broast(?:ed)? pork\b|\bporchetta\b/i,
    safeC: WHOLE_CUT_SAFE, targetC: WHOLE_CUT_SAFE, spot: 'the centre of the thickest part, going in from the end',
    extraSpots: ['the thinner end, which finishes first'], pieces: false, carryC: 4,
    doneness: [f('Medium', 145), f('Well done', 160)], suggest: true,
  },
  {
    key: 'steak', family: 'meat',
    match: /\b(?:(?:rib-?eye|sirloin|t-bone|porterhouse|new york strip|flank|skirt|strip|hanger|flat iron)(?: steak)?|filet mignon|steak|(?:lamb|veal) (?:loin )?chop)s?\b/i,
    safeC: WHOLE_CUT_SAFE, targetC: WHOLE_CUT_SAFE, spot: 'the centre, going in from the side, away from bone and fat',
    extraSpots: PIECE_EXTRAS, pieces: true, carryC: 3, doneness: RED_MEAT_DONENESS, suggest: true,
  },
  {
    key: 'roast', family: 'meat',
    match: /\b(?:prime rib|rib roast|standing rib|beef tenderloin|roast beef|beef roast|eye of round|top round|tri-?tip|beef wellington|chateaubriand|leg of lamb|lamb leg|rack of lamb|lamb rack|lamb roast|lamb shoulder|veal roast)\b/i,
    safeC: WHOLE_CUT_SAFE, targetC: WHOLE_CUT_SAFE, spot: 'the centre of the thickest part, away from bone and fat',
    extraSpots: ['the thinner end, which finishes first', 'the opposite end'], pieces: false, carryC: 5,
    doneness: RED_MEAT_DONENESS, suggest: true,
  },
  {
    key: 'fish', family: 'fish',
    match: /\b(?:salmon|cod|halibut|trout|tuna steak|sea bass|snapper|swordfish|mahi[- ]mahi|haddock|grouper|arctic char|whole fish|fish fillet|fish)s?\b/i,
    safeC: WHOLE_CUT_SAFE, targetC: WHOLE_CUT_SAFE, spot: 'the thickest part, going in from the side',
    extraSpots: PIECE_EXTRAS, pieces: true, carryC: 2, doneness: [f('Medium', 125), f('Safe', 145)], suggest: true,
  },
  {
    key: 'red-meat', family: 'meat',
    match: /\b(?:beef|lamb|pork|veal|venison|bison)\b/i,
    safeC: WHOLE_CUT_SAFE, targetC: WHOLE_CUT_SAFE, spot: 'the centre of the thickest part, away from bone and fat',
    extraSpots: ['the thinner end, which finishes first'], pieces: false, carryC: 4, doneness: RED_MEAT_DONENESS,
    // Could be stew meat, mince or stir-fry strips, where a probe is useless
    suggest: false,
  },
  {
    key: 'casserole', family: 'dish', dish: true,
    match: /\b(?:casserole|lasagn[ae]|baked ziti|shepherd'?s pie|enchiladas)\b/i,
    safeC: POULTRY_SAFE, targetC: POULTRY_SAFE, spot: 'the centre, halfway down, not touching the dish',
    extraSpots: ['halfway between the centre and a corner'], pieces: false, carryC: 0, doneness: [f('Hot through', 165)], suggest: true,
  },
  {
    key: 'cheesecake', family: 'cake', dish: true,
    match: /\bcheesecake\b/i,
    safeC: null, targetC: fToC(150), spot: 'halfway between the edge and the centre',
    extraSpots: [], pieces: false, carryC: 3, doneness: [f('Set, still creamy', 150)], suggest: true,
  },
  {
    key: 'egg-dish', family: 'egg', dish: true,
    match: /\b(?:quiche|frittata|strata|bread pudding|egg bake|custard|flan|cr[eè]me br[uû]l[eé]e)\b/i,
    safeC: fToC(160), targetC: fToC(170), spot: 'the centre, not touching the dish',
    extraSpots: [], pieces: false, carryC: 2, doneness: [f('Set', 170)], suggest: false,
  },
  {
    key: 'bread', family: 'bread', dish: true,
    match: /\b(?:sourdough|brioche|challah|focaccia|ciabatta|(?:banana|zucchini|pumpkin|quick|soda|sandwich|white|wheat|rye|olive|artisan|no[- ]knead|country|milk|the) bread|loa(?:f|ves)|dinner rolls)\b/i,
    safeC: null, targetC: fToC(200), spot: 'the centre, going in from the end or the bottom edge',
    extraSpots: [], pieces: false, carryC: 0, doneness: [f('Soft, enriched', 190), f('Crusty, lean', 205)], suggest: true,
  },
  {
    key: 'liquid', family: 'liquid', dish: true,
    match: /\b(?:milk|cream|yogh?urt|water|syrup|broth|stock|soup|stew|chili|sauce|gravy|chocolate|mixture|brine|curry|mash|wort|must)\b/i,
    safeC: null, targetC: fToC(165), spot: 'the middle of the liquid, not touching the pan, with the handle above the surface',
    extraSpots: [], pieces: false, carryC: 0, doneness: [], suggest: false,
  },
];

/** For targets on foods the table doesn't know, and for tasks people add themselves */
export const OTHER_FOOD: FoodProfile = {
  key: 'other', family: 'other',
  match: /$^/,
  safeC: null, targetC: fToC(165), spot: 'the centre of the thickest part',
  extraSpots: [], pieces: false, carryC: 2, doneness: [], suggest: false,
};

export function getFoodProfile(key: string): FoodProfile {
  return FOOD_PROFILES.find((profile) => profile.key === key) ?? OTHER_FOOD;
}

// "Chicken broth" is not chicken, and mince has no centre to probe
const NOT_THE_FOOD =
  /\b(?:chicken|turkey|beef|pork|lamb|veal|fish|ham|duck|seafood)[- ](?:broth|stock|bouillon|base|gravy|fat|bones?|demi-?glace|seasoning|rub|sauce|soup|carcass(?:es)?|livers?|necks?|giblets|lard|bacon|drippings?|mince|crackling)s?\b|\b(?:ground|minced) (?:chicken|turkey|beef|pork|lamb|veal|meat)\b|\b(?:bread|loaf|cheesecake) (?:crumbs?|pan|tin|flour|machine|knife)\b|\bburger buns?\b/gi;

/** Bought ready-cooked or cut small, where a probe has nothing to do */
const NOT_PROBEABLE =
  /\b(?:cooked|rotisserie|shredded|canned|tinned|leftover|deli|smoked|cured|cubed|diced|chopped|sliced|strips|thinly|bite[- ]size[d]?|stew(?:ing)?|cut into|pieces of|chunks|crumbled)\b/i;

export interface FoundFood {
  profile: FoodProfile;
  name: string;
}

function search(text: string, profiles: FoodProfile[]): FoundFood | null {
  const cleaned = text.replace(NOT_THE_FOOD, ' ');
  for (const profile of profiles) {
    const match = profile.match.exec(cleaned);
    if (match) return { profile, name: match[0].toLowerCase().replace(/^the /, '') };
  }
  return null;
}

const DISHES = FOOD_PROFILES.filter((profile) => profile.dish && profile.key !== 'liquid');
const REST = FOOD_PROFILES.filter((profile) => !DISHES.includes(profile));
const BOUGHT = FOOD_PROFILES.filter((profile) => !profile.dish);

/** The food a recipe name or step is about. "Chicken casserole" is a casserole. */
export function findFood(text: string): FoundFood | null {
  return search(text, DISHES) ?? search(text, REST);
}

const GROUND_POULTRY = /\b(?:ground|minced) (?:turkey|chicken|duck)\b|\b(?:turkey|chicken|duck) mince\b/i;

export function isGroundPoultry(line: string): boolean {
  return GROUND_POULTRY.test(line);
}

/** A "Classic Meatloaf" made with ground turkey needs poultry's temperature */
export function madeWithPoultry(food: FoundFood): FoundFood {
  const key = { meatloaf: 'poultry-meatloaf', ground: 'ground-poultry' }[food.profile.key];
  return key ? { ...food, profile: getFoodProfile(key) } : food;
}

/** The food an ingredient line describes, if it is one a probe could go into */
export function findIngredientFood(line: string): FoundFood | null {
  return NOT_PROBEABLE.test(line) ? null : search(line, BOUGHT);
}
