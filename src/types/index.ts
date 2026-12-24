// Recipe Runner Data Models
// Based on Spec.md v1.0

// ============================================
// Core Types
// ============================================

export type RecipeCategory =
  | 'cooking'
  | 'baking'
  | 'herbalism'
  | 'fermentation'
  | 'preservation'
  | 'craft';

export type StepType = 'active' | 'passive';

export type TimerState = 'idle' | 'running' | 'paused' | 'complete' | 'overtime';

export type SourceType = 'book' | 'url' | 'original' | 'pdf' | 'ocr';

// ============================================
// Course Type Labels
// ============================================

export type CourseType =
  | 'main_course'
  | 'side_dish'
  | 'appetizer'
  | 'soup'
  | 'salad'
  | 'dessert'
  | 'breakfast'
  | 'beverage'
  | 'snack'
  | 'sauce'
  | 'bread'
  | 'base';  // For stocks, broths, foundational recipes

export const CourseTypeLabels: Record<CourseType, { label: string; icon: string; description: string }> = {
  main_course: { label: 'Main Course', icon: '🍖', description: 'Primary dish of a meal' },
  side_dish: { label: 'Side Dish', icon: '🥗', description: 'Accompaniment to main course' },
  appetizer: { label: 'Appetizer', icon: '🍤', description: 'Starter or small bite' },
  soup: { label: 'Soup', icon: '🍲', description: 'Liquid-based dish' },
  salad: { label: 'Salad', icon: '🥬', description: 'Mixed greens or vegetable dish' },
  dessert: { label: 'Dessert', icon: '🍰', description: 'Sweet finishing course' },
  breakfast: { label: 'Breakfast', icon: '🍳', description: 'Morning meal' },
  beverage: { label: 'Beverage', icon: '🥤', description: 'Drink recipe' },
  snack: { label: 'Snack', icon: '🥨', description: 'Light bite between meals' },
  sauce: { label: 'Sauce', icon: '🫕', description: 'Condiment or topping' },
  bread: { label: 'Bread', icon: '🍞', description: 'Baked bread or roll' },
  base: { label: 'Base Recipe', icon: '🥣', description: 'Foundational recipe (stocks, broths)' },
};

// ============================================
// Difficulty Scoring
// ============================================

export interface DifficultyScore {
  overall: number;     // 1-5
  technique: number;   // 1-5
  timing: number;      // 1-5
  ingredients: number; // 1-5
  equipment: number;   // 1-5
}

export const DifficultyLabels: Record<number, { label: string; color: string; description: string }> = {
  1: { label: 'Beginner', color: '#4CAF50', description: 'Anyone can do this' },
  2: { label: 'Easy', color: '#8BC34A', description: 'Some cooking experience helpful' },
  3: { label: 'Intermediate', color: '#FFC107', description: 'Comfortable home cook' },
  4: { label: 'Advanced', color: '#FF9800', description: 'Experienced cook, focused attention' },
  5: { label: 'Expert', color: '#F44336', description: 'Significant skill required' },
};

// ============================================
// Temperature Types
// ============================================

export interface Temperature {
  value: number;
  unit: '°F' | '°C';
  target?: string;  // e.g., "oven", "oil", "internal"
}

export interface SafeTemp {
  value: number;
  unit: '°F' | '°C';
  location: string;  // e.g., "thickest part of thigh"
}

// ============================================
// Recipe Components
// ============================================

export interface Ingredient {
  item: string;
  amount: string;
  unit: string;
  prep?: string | null;
  optional: boolean;
  substitutes: string[];
}

export interface Step {
  index: number;
  title: string;
  instruction: string;
  time_minutes: number;
  time_display: string;
  type: StepType;
  tip?: string | null;
  visual_prompt: string;
  temperature?: Temperature | null;
  timer_default?: number | null;  // seconds
}

export interface Source {
  type: SourceType;
  title?: string;
  page?: number;
  url?: string;
}

export interface CookHistory {
  date: string;  // ISO timestamp
  completed: boolean;
  notes: string;
  adjustments: string[];
  rating: number;  // 1-5
  probe_results?: ProbeResult[];  // What the ChefIQ probes measured, if used
}

/** One probe's outcome, kept with the cook it belongs to */
export interface ProbeResult {
  food: string;
  spot: string;
  target_c: number;
  peak_c: number;
  minutes: number | null;  // From probe in to target reached; null if it never got there
}

// ============================================
// Main Data Models
// ============================================

export interface Recipe {
  id: string;
  cookbook_id: string;
  name: string;
  description: string;
  total_time: string;
  active_time: string;
  yield: string;
  difficulty: DifficultyScore;
  safe_temp?: SafeTemp | null;
  equipment: string[];
  tags: string[];
  course_type?: CourseType | null;  // Recipe classification (main course, side dish, etc.)
  cuisine?: string | null;  // Cuisine type for pairing suggestions (e.g., "Italian", "Asian")
  source: Source;
  ingredients: Ingredient[];
  steps: Step[];
  notes: string;
  created_at: string;
  modified_at: string;
  cook_history: CookHistory[];
  favorite?: boolean;  // Phase 10 - Favorites/bookmarking
}

export interface Cookbook {
  id: string;
  title: string;
  description: string;
  author: string;
  category: RecipeCategory;
  cover_image?: string;  // URL or base64
  bookshelf_id?: string | null;  // Optional assignment to a bookshelf
  created_at: string;
  modified_at: string;
}

// ============================================
// Bookshelf for Organizing Cookbooks
// ============================================

export interface Bookshelf {
  id: string;
  name: string;
  description: string;
  icon?: string;  // Emoji or icon identifier
  color?: string;  // Theme color for the shelf
  sort_order: number;  // Order in the bookshelf view
  created_at: string;
  modified_at: string;
}

export const DefaultBookshelves: Omit<Bookshelf, 'id' | 'created_at' | 'modified_at'>[] = [
  { name: 'Favorites', description: 'Your most loved cookbooks', icon: '❤️', color: '#ef4444', sort_order: 0 },
  { name: 'Weeknight Dinners', description: 'Quick and easy recipes for busy nights', icon: '🌙', color: '#8b5cf6', sort_order: 1 },
  { name: 'Weekend Projects', description: 'More involved recipes for leisurely cooking', icon: '☀️', color: '#f59e0b', sort_order: 2 },
  { name: 'Holiday & Special', description: 'Special occasion recipes', icon: '🎉', color: '#ec4899', sort_order: 3 },
];

// ============================================
// App State Types
// ============================================

export interface TimerInstance {
  id: string;
  stepIndex: number;
  recipeId: string;
  totalSeconds: number;
  remainingSeconds: number;
  state: TimerState;
  alertType: 'sound' | 'vibrate' | 'both';
}

export interface ShoppingListItem {
  id: string;
  item: string;
  amount: string;              // raw amount string ("1 1/2"), '' for custom items
  unit: string;
  recipe_id: string | null;    // null for custom (user-typed) items
  recipe_name: string | null;
  checked: boolean;
  custom: boolean;
  added_at: string;            // ISO timestamp
}

export interface CookingSession {
  recipeId: string;
  cookbookId: string;
  currentStepIndex: number;
  checkedIngredients: string[];  // ingredient item names
  activeTimers: TimerInstance[];
  startedAt: string;
  notes: string;
  recipe?: Recipe;  // As it was when the cook started (services/currentCook.ts)
}

// ============================================
// Chef Ollama Types
// ============================================

export interface ChefOllamaConfig {
  endpoint: string;
  model: string;
  temperature: number;
  max_tokens: number;
  timeout_ms: number;
}

export interface ChefOllamaMessage {
  role: 'user' | 'assistant' | 'system';
  content: string;
}

export interface ChefOllamaContext {
  system_context: {
    role: string;
    capabilities: string[];
  };
  recipe_context: {
    recipe_name: string;
    total_steps: number;
    current_step: number;
    current_step_title: string;
    current_step_instruction: string;
    ingredients: Ingredient[];
    checked_ingredients: string[];
    safe_temp?: SafeTemp | null;
    probe_readings: string[];
  };
  user_context: {
    times_cooked: number;
    last_cooked?: string;
    previous_adjustments: string[];
    skill_level: string;
  };
}

export type QuickAction =
  | 'substitution'
  | 'i_messed_up'
  | 'what_should_this_look_like'
  | 'adjust_for_equipment'
  | 'scale_recipe';

// ============================================
// Visual Generation Types
// ============================================

export interface VisualGenerationRequest {
  recipe_id: string;
  step_index: number;
  visual_prompt: string;
  style?: 'realistic' | 'illustrated';
}

export interface VisualGenerationResult {
  recipe_id: string;
  step_index: number;
  image_url: string;
  cached: boolean;
  version: number;
}

// ============================================
// User Preferences
// ============================================

export interface UserPreferences {
  ollama_config: ChefOllamaConfig;
  timer_alert_type: 'sound' | 'vibrate' | 'both';
  skill_level: 'beginner' | 'intermediate' | 'advanced' | 'expert';
  dark_mode: boolean;
  theme_mode?: 'light' | 'dark' | 'system';  // Persists the actual theme mode selection
  auto_generate_visuals: boolean;
  temperature_unit: TemperatureUnit;
  probes_owned: number;  // 0-4 ChefIQ probes; 0 hides probe features
}

// ============================================
// ChefIQ Probes
// ============================================
// Temperatures are Celsius throughout, converted only for display.

export type TemperatureUnit = 'F' | 'C';

/** Probe numbers 1-4: ChefIQ sells up to four per Smart Hub */
export type ProbeSlot = 1 | 2 | 3 | 4;

export interface ProbeReading {
  t: number;                    // ms, on the server's clock
  foodC: number | null;         // Food, as ChefIQ works it out from the sensors; null = no reading
  ambientC: number | null;      // Air around the handle (oven, grill)
  tipsC: (number | null)[];     // Individual sensors along the probe
}

/** [time ms, food °C, ambient °C] */
export type ProbeSample = [number, number | null, number | null];

export interface ProbeDevice {
  id: string;
  name: string | null;          // As named in the ChefIQ app
  slot: ProbeSlot | null;
  battery: number | null;       // percent
  rssi: number | null;
  lastSeen: number | null;      // ms, on the server's clock
  reading: ProbeReading | null;
  history: ProbeSample[];
}

/** Something in a recipe that a probe should watch */
export interface ProbeTask {
  id: string;
  food: string;                 // "whole chicken"
  profile: string;              // Key into the food table in probePlanner
  spot: string;                 // Where the probe goes
  targetC: number;
  direction: 'rise' | 'fall';   // 'fall' = waiting for something to cool
  safeC: number | null;         // USDA minimum for this food
  insertStep: number;           // Step index at which the probe goes in
  doneStep: number;             // Step whose end is decided by the target
  restStep: number | null;      // Probe stays in while the food rests here
  ovenC: number | null;         // Oven/grill/smoker setting, checked by the ambient sensor
  /** 'main' decides doneness; extras use spare probes */
  role: 'main' | 'spot' | 'piece' | 'custom';
  group: string;                // Tasks watching the same food
  suggested: boolean;           // Target is our suggestion, not from the recipe
}

/** A task with the user's changes applied and a probe assigned */
export interface PlannedProbe extends ProbeTask {
  slot: ProbeSlot | null;       // null = more to watch than there are probes
  pullC: number;                // When to take it off the heat (≤ targetC when pulling early)
  reusedAfter: string | null;   // Food this probe was in earlier, so wash it first
  busyUntil: number;            // Last step the probe is in this food for
}

/** The user's changes to a recipe's probe plan */
export interface ProbePlanSettings {
  tasks: Record<string, {
    slot?: ProbeSlot;
    targetC?: number;
    pullEarly?: boolean;
    off?: boolean;
  }>;
  custom: ProbeTask[];
}

// ============================================
// Dietary Preferences & Restrictions
// ============================================

export type DietaryRestriction =
  | 'vegetarian'
  | 'vegan'
  | 'pescatarian'
  | 'kosher'
  | 'halal'
  | 'gluten-free'
  | 'dairy-free'
  | 'nut-free'
  | 'egg-free'
  | 'soy-free'
  | 'shellfish-free'
  | 'low-sodium'
  | 'low-sugar'
  | 'low-carb'
  | 'keto'
  | 'paleo'
  | 'whole30'
  | 'fodmap'
  | 'diabetic-friendly';

export type HealthCondition =
  | 'celiac'
  | 'crohns'
  | 'ibs'
  | 'gerd'
  | 'lactose-intolerant'
  | 'diabetes-type1'
  | 'diabetes-type2'
  | 'heart-disease'
  | 'high-cholesterol'
  | 'high-blood-pressure'
  | 'kidney-disease';

export type WeightGoal = 'lose' | 'maintain' | 'gain';

export interface DietaryPreferences {
  enabled: boolean;
  restrictions: DietaryRestriction[];
  healthConditions: HealthCondition[];
  allergies: string[];  // Custom allergies not in standard list
  weightGoal: WeightGoal | null;
  calorieTarget: number | null;  // Daily calorie target
  proteinTarget: number | null;  // Grams per day
  customNotes: string;  // Any other dietary notes
}

export interface AdaptedRecipe extends Recipe {
  originalRecipe: Recipe;
  adaptations: RecipeAdaptation[];
  adaptedFor: DietaryPreferences;
}

export interface RecipeAdaptation {
  type: 'ingredient_swap' | 'ingredient_remove' | 'instruction_change' | 'portion_adjust' | 'warning';
  original: string;
  adapted: string;
  reason: string;
}
