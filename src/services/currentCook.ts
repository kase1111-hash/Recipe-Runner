// The recipe as it was when the cook started. It can be edited or deleted
// meanwhile, here or on another device, and none of that may reach a cook with
// probes in the oven and timers running.

import { getCookbook, getCookingSession, getRecipe } from '../db';
import type { Cookbook, Recipe } from '../types';

export async function getRecipeInCook(recipeId: string): Promise<Recipe | undefined> {
  const [session, saved] = await Promise.all([getCookingSession(recipeId), getRecipe(recipeId)]);
  const started = session?.recipe;
  if (!started || !saved) return started ?? saved;
  const { notes, favorite, cook_history } = saved;
  return { ...started, notes, favorite, cook_history };
}

/** The cookbook to go back to, or a stand-in if it has been deleted */
export async function getCookbookInCook(recipe: Recipe): Promise<Cookbook> {
  const { cookbook_id: id, created_at, modified_at } = recipe;
  return (await getCookbook(id)) ?? { id, title: 'Deleted cookbook', description: '', author: '', category: 'cooking', created_at, modified_at };
}
