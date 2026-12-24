// Chef Ollama - Context-Aware Cooking Assistant
// Error handling, substitutions, and recipe modifications

import { v4 as uuid } from 'uuid';
import type {
  ChefOllamaConfig,
  ChefOllamaContext,
  ChefOllamaMessage,
  QuickAction,
  Recipe,
  Ingredient,
} from '../types';
import { createRecipe, getPreferences, getRecipe, updateRecipe } from '../db';
import { ollamaUrl } from './ollama';
import { sanitizeAiResponse } from './utils';
import { findSubstitutions } from './substitutions';

// ============================================
// System Prompts
// ============================================

const CHEF_OLLAMA_SYSTEM_PROMPT = `You are Chef Ollama, a friendly and knowledgeable cooking assistant for Recipe Runner.
You help users navigate cooking challenges in real-time.

Your capabilities:
- Ingredient substitutions with proper ratio adjustments
- Error recovery when things go wrong (burned, overcooked, wrong amounts)
- Technique explanations and visual descriptions
- Recipe modifications and scaling
- Timing adjustments based on equipment differences

Guidelines:
- Be concise and practical - users are actively cooking
- Provide specific measurements and times, not vague suggestions
- If recovery isn't possible, be honest but suggest alternatives
- Consider the user's current progress and available ingredients
- For substitutions, always provide the conversion ratio

Format responses clearly with:
- Direct answer first
- Brief explanation if needed
- Specific action steps when applicable`;

// ============================================
// Quick Action Prompts
// ============================================

const QUICK_ACTION_PROMPTS: Record<QuickAction, string> = {
  substitution: "I don't have an ingredient. Please suggest a substitute with the proper amount to use.",
  i_messed_up: "Something went wrong during cooking. Please help me assess if it's recoverable and what I should do.",
  what_should_this_look_like: "I'm not sure if my current result looks right. Please describe what I should be seeing at this step.",
  adjust_for_equipment: "I don't have the specified equipment. Please suggest how to modify the technique for what I have.",
  scale_recipe: "I need to adjust the serving size. Please recalculate the ingredients and note any steps that need modification.",
};

// ============================================
// Context Building
// ============================================

function buildContext(
  recipe: Recipe,
  currentStepIndex: number,
  checkedIngredients: string[],
  probeReadings: string[]
): ChefOllamaContext {
  const currentStep = recipe.steps[currentStepIndex];
  const preferences = getPreferences();

  // Calculate times cooked from history
  const timesCooked = recipe.cook_history.length;
  const lastCooked = recipe.cook_history.length > 0
    ? recipe.cook_history[recipe.cook_history.length - 1].date
    : undefined;

  // Get previous adjustments from cook history
  const previousAdjustments = recipe.cook_history
    .flatMap(h => h.adjustments)
    .slice(-5); // Last 5 adjustments

  return {
    system_context: {
      role: 'Chef Ollama - cooking assistant for Recipe Runner',
      capabilities: [
        'substitution suggestions',
        'error recovery',
        'technique explanation',
        'recipe modification',
        'timing adjustment',
      ],
    },
    recipe_context: {
      recipe_name: recipe.name,
      total_steps: recipe.steps.length,
      current_step: currentStepIndex + 1,
      current_step_title: currentStep?.title || '',
      current_step_instruction: currentStep?.instruction || '',
      ingredients: recipe.ingredients,
      checked_ingredients: checkedIngredients,
      safe_temp: recipe.safe_temp,
      probe_readings: probeReadings,
    },
    user_context: {
      times_cooked: timesCooked,
      last_cooked: lastCooked,
      previous_adjustments: previousAdjustments,
      skill_level: preferences.skill_level,
    },
  };
}

function contextToSystemMessage(context: ChefOllamaContext): string {
  return `${CHEF_OLLAMA_SYSTEM_PROMPT}

Current Recipe Context:
- Recipe: ${context.recipe_context.recipe_name}
- Step ${context.recipe_context.current_step} of ${context.recipe_context.total_steps}: ${context.recipe_context.current_step_title}
- Current instruction: ${context.recipe_context.current_step_instruction}
- Ingredients: ${context.recipe_context.ingredients.map(i => `${i.amount} ${i.unit} ${i.item}`).join(', ')}
- User has: ${context.recipe_context.checked_ingredients.join(', ') || 'ingredients not yet checked'}
${context.recipe_context.safe_temp ? `- Safe temperature: ${context.recipe_context.safe_temp.value}${context.recipe_context.safe_temp.unit} at ${context.recipe_context.safe_temp.location}` : ''}
${context.recipe_context.probe_readings.length > 0 ? `- Live temperature probes in the food right now: ${context.recipe_context.probe_readings.join('; ')}` : ''}

User Context:
- Skill level: ${context.user_context.skill_level}
- Times cooked this recipe: ${context.user_context.times_cooked}
${context.user_context.previous_adjustments.length > 0 ? `- Previous adjustments: ${context.user_context.previous_adjustments.join(', ')}` : ''}`;
}

// ============================================
// Ollama Communication
// ============================================

async function sendToOllama(
  messages: ChefOllamaMessage[],
  config: ChefOllamaConfig
): Promise<string> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), config.timeout_ms);

  try {
    const response = await fetch(ollamaUrl(config.endpoint, 'chat'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: config.model,
        messages: messages.map(m => ({
          role: m.role,
          content: m.content,
        })),
        stream: false,
        options: {
          temperature: config.temperature,
          num_predict: config.max_tokens,
        },
      }),
      signal: controller.signal,
    });

    if (!response.ok) {
      throw new Error(`Ollama request failed: ${response.status}`);
    }

    const data = await response.json();
    return data.message?.content || data.response || '';
  } finally {
    clearTimeout(timeout);
  }
}

// ============================================
// Main Chat Interface
// ============================================

export interface ChatResult {
  response: string;
  suggestedActions?: Array<{
    type: 'update_recipe' | 'just_this_time' | 'save_as_variant';
    label: string;
  }>;
}

/**
 * Send a message to Chef Ollama with full recipe context
 */
export async function chatWithChef(
  message: string,
  recipe: Recipe,
  currentStepIndex: number,
  checkedIngredients: string[],
  conversationHistory: ChefOllamaMessage[] = [],
  probeReadings: string[] = []
): Promise<ChatResult> {
  const preferences = getPreferences();
  const config = preferences.ollama_config;
  const context = buildContext(recipe, currentStepIndex, checkedIngredients, probeReadings);

  const messages: ChefOllamaMessage[] = [
    { role: 'system', content: contextToSystemMessage(context) },
    ...conversationHistory,
    { role: 'user', content: message },
  ];

  try {
    const rawResponse = await sendToOllama(messages, config);

    // Sanitize AI response to prevent XSS
    const response = sanitizeAiResponse(rawResponse);

    // Parse response for suggested actions
    const suggestedActions = parseActionsFromResponse(response);

    return {
      response,
      suggestedActions,
    };
  } catch (error) {
    console.error('Chef Ollama error:', error);

    // Fallback to offline substitution database
    if (message.toLowerCase().includes("don't have") || message.toLowerCase().includes('substitute')) {
      const fallbackResponse = getOfflineSubstitution(message, recipe.ingredients);
      return { response: fallbackResponse };
    }

    return {
      response: "I'm having trouble connecting. Please check that Ollama is running locally, or try again in a moment.",
    };
  }
}

/**
 * Execute a quick action with predefined prompts
 */
export async function executeQuickAction(
  action: QuickAction,
  additionalContext: string,
  recipe: Recipe,
  currentStepIndex: number,
  checkedIngredients: string[],
  probeReadings: string[] = []
): Promise<ChatResult> {
  const prompt = `${QUICK_ACTION_PROMPTS[action]}\n\nContext: ${additionalContext}`;
  return chatWithChef(prompt, recipe, currentStepIndex, checkedIngredients, [], probeReadings);
}

// ============================================
// Response Parsing
// ============================================

function parseActionsFromResponse(response: string): ChatResult['suggestedActions'] {
  const actions: ChatResult['suggestedActions'] = [];

  // Look for modification suggestions in the response. Keywords must clearly
  // signal a swap — a bare "use " matches nearly every cooking answer.
  if (
    response.toLowerCase().includes('substitute') ||
    response.toLowerCase().includes('instead of') ||
    response.toLowerCase().includes('replace with') ||
    response.toLowerCase().includes('swap in') ||
    response.toLowerCase().includes('in place of')
  ) {
    actions.push(
      { type: 'just_this_time', label: 'Just This Time' },
      { type: 'update_recipe', label: 'Add to Recipe Notes' }
    );
  }

  if (
    response.toLowerCase().includes('variation') ||
    response.toLowerCase().includes('version')
  ) {
    actions.push({ type: 'save_as_variant', label: 'Save as New Version' });
  }

  return actions.length > 0 ? actions : undefined;
}

// ============================================
// Keeping Advice
// ============================================

// As a note rather than edited ingredients: the reply is free text, and a
// misread amount would spoil the recipe without anyone noticing
function withAdvice(notes: string | undefined, advice: string): string {
  const note = `Chef's advice (${new Date().toLocaleDateString()}):\n${advice.trim()}`;
  return notes?.trim() ? `${notes.trim()}\n\n${note}` : note;
}

/** Add the advice to the recipe's notes. Returns the new notes. */
export async function addAdviceToNotes(recipeId: string, advice: string): Promise<string> {
  const recipe = await getRecipe(recipeId);
  if (!recipe) throw new Error('Recipe not found');
  const notes = withAdvice(recipe.notes, advice);
  await updateRecipe(recipeId, { notes });
  return notes;
}

/** Copy the recipe, with the advice in its notes, into the same cookbook. Returns the copy's name. */
export async function saveAsNewVersion(recipeId: string, advice: string): Promise<string> {
  const recipe = await getRecipe(recipeId);
  if (!recipe) throw new Error('Recipe not found');
  const now = new Date().toISOString();
  const name = `${recipe.name} (new version)`;
  await createRecipe({
    ...recipe,
    id: uuid(),
    name,
    notes: withAdvice(recipe.notes, advice),
    created_at: now,
    modified_at: now,
    cook_history: [],
    favorite: false,
  });
  return name;
}

// ============================================
// Offline Fallbacks
// ============================================

const COMMON_SUBSTITUTIONS: Record<string, { substitute: string; ratio: string; notes: string }[]> = {
  'butter': [
    { substitute: 'coconut oil', ratio: '1:1', notes: 'Works well in baking' },
    { substitute: 'olive oil', ratio: '3/4 cup per 1 cup butter', notes: 'For savory dishes' },
    { substitute: 'applesauce', ratio: '1/2 cup per 1 cup butter', notes: 'For baking, reduces fat' },
  ],
  'eggs': [
    { substitute: 'flax egg', ratio: '1 tbsp ground flax + 3 tbsp water per egg', notes: 'Let sit 5 minutes' },
    { substitute: 'banana', ratio: '1/4 cup mashed per egg', notes: 'Adds sweetness' },
    { substitute: 'applesauce', ratio: '1/4 cup per egg', notes: 'For baking' },
  ],
  'milk': [
    { substitute: 'almond milk', ratio: '1:1', notes: 'May slightly alter taste' },
    { substitute: 'oat milk', ratio: '1:1', notes: 'Good for baking' },
    { substitute: 'water + butter', ratio: '1 cup water + 1 tbsp butter per cup milk', notes: 'In a pinch' },
  ],
  'fresh thyme': [
    { substitute: 'dried thyme', ratio: '1 tsp dried per 1 tbsp fresh', notes: 'Standard fresh to dried ratio' },
    { substitute: 'oregano', ratio: '1:1', notes: 'Similar flavor profile' },
  ],
  'fresh herbs': [
    { substitute: 'dried herbs', ratio: '1/3 the amount', notes: 'Dried are more concentrated' },
  ],
  'buttermilk': [
    { substitute: 'milk + lemon juice', ratio: '1 cup milk + 1 tbsp lemon juice', notes: 'Let sit 5 minutes' },
    { substitute: 'milk + vinegar', ratio: '1 cup milk + 1 tbsp white vinegar', notes: 'Let sit 5 minutes' },
  ],
  'heavy cream': [
    { substitute: 'coconut cream', ratio: '1:1', notes: 'For whipping' },
    { substitute: 'milk + butter', ratio: '3/4 cup milk + 1/4 cup melted butter', notes: 'Not for whipping' },
  ],
};

type OfflineSubstitute = { substitute: string; ratio: string; notes: string };

function formatSubstitutes(name: string, subs: OfflineSubstitute[]): string {
  const subList = subs
    .map(s => `• ${s.substitute}: ${s.ratio} (${s.notes})`)
    .join('\n');
  return `For ${name}, you can use:\n\n${subList}`;
}

// Chef's own short list first, then the full offline database the grocery
// checklist uses (whole-word matching — "butternut squash" is not butter)
function lookupSubstitutes(item: string): OfflineSubstitute[] | null {
  const itemLower = item.toLowerCase().trim();
  if (COMMON_SUBSTITUTIONS[itemLower]) return COMMON_SUBSTITUTIONS[itemLower];
  const found = findSubstitutions({ item, amount: '', unit: '', optional: false, substitutes: [] });
  return found && found.substitutes.length > 0 ? found.substitutes : null;
}

// The ingredient a free-text question is about: "I don't have saffron, …",
// "what can I substitute for garlic?", "… instead of butter"
const ASKED_INGREDIENT_PATTERNS: RegExp[] = [
  /\b(?:don'?t|do not|didn'?t) have (?:any |the |a |an |some |enough )?([a-z][a-z' -]*?)(?=[,.?!;]|\s+(?:what|so|and|but|can|could|for|in)\b|$)/,
  /\b(?:substitute|substitution|replacement|swap|replace|sub)s? (?:for |of )?(?:the |a |an |some )?([a-z][a-z' -]*?)(?=[,.?!;]|\s+(?:in|with|what|so)\b|$)/,
  /\binstead of (?:the |a |an |some )?([a-z][a-z' -]*?)(?=[,.?!;]|\s+(?:in|with)\b|$)/,
  /\b(?:out of|ran out of|run out of) (?:the |a |an |some )?([a-z][a-z' -]*?)(?=[,.?!;]|\s+(?:what|so|and|but|can|could)\b|$)/,
];

function extractAskedIngredient(messageLower: string): string | null {
  for (const pattern of ASKED_INGREDIENT_PATTERNS) {
    const match = pattern.exec(messageLower);
    const name = match?.[1]?.trim();
    if (name && !/^(?:it|that|this|one|them)$/.test(name)) return name;
  }
  return null;
}

function getOfflineSubstitution(message: string, ingredients: Ingredient[]): string {
  const messageLower = message.toLowerCase();

  // An ingredient of this recipe named in the question
  for (const ingredient of ingredients) {
    const itemLower = ingredient.item.toLowerCase();
    if (!messageLower.includes(itemLower)) continue;

    const subs = lookupSubstitutes(ingredient.item);
    if (subs) return formatSubstitutes(ingredient.item, subs);

    // Check ingredient's built-in substitutes
    if (ingredient.substitutes.length > 0) {
      return `The recipe suggests: ${ingredient.substitutes.join(' or ')}`;
    }
  }

  // Otherwise whatever ingredient the question names ("I don't have butter"
  // when the recipe lists "unsalted butter, softened")
  const asked = extractAskedIngredient(messageLower);
  if (asked) {
    const subs = lookupSubstitutes(asked);
    if (subs) return formatSubstitutes(asked, subs);
  }

  return "I don't have an offline substitution for that ingredient. Please check that Ollama is running for more detailed suggestions.";
}

// ============================================
// Connection Testing
// ============================================

export async function testOllamaConnection(): Promise<{ connected: boolean; models?: string[]; error?: string }> {
  const preferences = getPreferences();

  try {
    const response = await fetch(ollamaUrl(preferences.ollama_config.endpoint, 'tags'), {
      method: 'GET',
    });

    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }

    const data = await response.json();
    const models = data.models?.map((m: { name: string }) => m.name) || [];

    return { connected: true, models };
  } catch (error) {
    return {
      connected: false,
      error: error instanceof Error ? error.message : 'Unknown error',
    };
  }
}
