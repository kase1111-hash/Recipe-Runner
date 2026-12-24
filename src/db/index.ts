// Recipe Runner Database
// IndexedDB with Dexie.js

import Dexie, { type Table, type DexieError } from 'dexie';

// ============================================
// Error Handling Utilities
// ============================================

/**
 * Custom database error class with meaningful messages
 */
export class DatabaseError extends Error {
  public readonly operation: string;
  public readonly originalError?: Error;

  constructor(message: string, operation: string, originalError?: Error) {
    super(message);
    this.name = 'DatabaseError';
    this.operation = operation;
    this.originalError = originalError;
  }
}

/**
 * Wrap database operations with proper error handling
 */
async function withErrorHandling<T>(
  operation: string,
  fn: () => Promise<T>
): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    const dexieError = error as DexieError;

    // Handle specific Dexie error types
    if (dexieError.name === 'ConstraintError') {
      throw new DatabaseError(
        `Duplicate entry: A record with this ID already exists`,
        operation,
        dexieError
      );
    }

    if (dexieError.name === 'NotFoundError') {
      throw new DatabaseError(
        `Record not found`,
        operation,
        dexieError
      );
    }

    if (dexieError.name === 'QuotaExceededError') {
      throw new DatabaseError(
        `Storage quota exceeded. Please clear some data or free up space.`,
        operation,
        dexieError
      );
    }

    if (dexieError.name === 'DatabaseClosedError') {
      throw new DatabaseError(
        `Database connection closed unexpectedly. Please refresh the page.`,
        operation,
        dexieError
      );
    }

    // Generic database error
    throw new DatabaseError(
      `Database operation failed: ${dexieError.message || 'Unknown error'}`,
      operation,
      dexieError
    );
  }
}
import type {
  Cookbook,
  Recipe,
  CookingSession,
  UserPreferences,
  CookHistory,
  Bookshelf,
  CourseType,
  ShoppingListItem,
} from '../types';

/** The tables shared by all devices at home (services/librarySync.ts) */
export const LIBRARY_TABLES = ['cookbooks', 'recipes', 'bookshelves', 'shoppingList'] as const;
export type LibraryTable = (typeof LIBRARY_TABLES)[number];

/** A record as this device last exchanged it with the kitchen server */
export interface SyncBase {
  key: string;   // "recipes/<id>"
  rev: number;   // The server's version of it
  json: string;  // Its content then; "null" if it was deleted
}

export interface SyncState {
  key: 'library';
  epoch: string;
  rev: number;
}

// ============================================
// Database Schema
// ============================================

export class RecipeRunnerDB extends Dexie {
  cookbooks!: Table<Cookbook>;
  recipes!: Table<Recipe>;
  cookingSessions!: Table<CookingSession>;
  cookHistory!: Table<CookHistory & { id: string; recipe_id: string }>;
  imageCache!: Table<{ id: string; recipe_id: string; step_index: number; image_data: string | Blob; version: number; created_at: string }>;
  bookshelves!: Table<Bookshelf>;
  shoppingList!: Table<ShoppingListItem>;
  syncBase!: Table<SyncBase, string>;
  syncState!: Table<SyncState, string>;

  constructor() {
    super('RecipeRunnerDB');

    this.version(1).stores({
      cookbooks: 'id, title, category, created_at, modified_at',
      recipes: 'id, cookbook_id, name, [cookbook_id+name], created_at, modified_at',
      cookingSessions: 'recipeId, cookbookId, startedAt',
      cookHistory: 'id, recipe_id, date',
      imageCache: 'id, [recipe_id+step_index], created_at',
    });

    // Version 2: Add bookshelves, course_type indexing, and optimized indexes for large datasets
    this.version(2).stores({
      cookbooks: 'id, title, category, bookshelf_id, created_at, modified_at',
      recipes: 'id, cookbook_id, name, course_type, cuisine, [cookbook_id+name], [cookbook_id+course_type], [course_type+cuisine], created_at, modified_at, favorite',
      cookingSessions: 'recipeId, cookbookId, startedAt',
      cookHistory: 'id, recipe_id, date',
      imageCache: 'id, [recipe_id+step_index], created_at',
      bookshelves: 'id, name, sort_order, created_at, modified_at',
    });

    // Version 3: Add shopping list (multi-recipe consolidated grocery list)
    this.version(3).stores({
      cookbooks: 'id, title, category, bookshelf_id, created_at, modified_at',
      recipes: 'id, cookbook_id, name, course_type, cuisine, [cookbook_id+name], [cookbook_id+course_type], [course_type+cuisine], created_at, modified_at, favorite',
      cookingSessions: 'recipeId, cookbookId, startedAt',
      cookHistory: 'id, recipe_id, date',
      imageCache: 'id, [recipe_id+step_index], created_at',
      bookshelves: 'id, name, sort_order, created_at, modified_at',
      shoppingList: 'id, recipe_id, added_at',
    });

    // Version 4: What was last exchanged with the kitchen server, for syncing
    this.version(4).stores({
      syncBase: 'key',
      syncState: 'key',
    });
  }
}

export const db = new RecipeRunnerDB();

/** Call `listener` after every change to the library, from any tab or from syncing */
export function onLibraryChange(listener: () => void): () => void {
  const tables = LIBRARY_TABLES.map((table) => `idb://${db.name}/${table}/`);
  const handle = (parts: object) => {
    if (Object.keys(parts).some((part) => tables.some((table) => part.startsWith(table)))) listener();
  };
  Dexie.on('storagemutated', handle);
  return () => Dexie.on.storagemutated.unsubscribe(handle);
}

// ============================================
// Cookbook Operations
// ============================================

export async function createCookbook(cookbook: Cookbook): Promise<string> {
  return withErrorHandling('createCookbook', async () => {
    return await db.cookbooks.add(cookbook);
  });
}

export async function getCookbook(id: string): Promise<Cookbook | undefined> {
  return withErrorHandling('getCookbook', async () => {
    return await db.cookbooks.get(id);
  });
}

export async function getAllCookbooks(): Promise<Cookbook[]> {
  return withErrorHandling('getAllCookbooks', async () => {
    return await db.cookbooks.orderBy('modified_at').reverse().toArray();
  });
}

export async function updateCookbook(id: string, updates: Partial<Cookbook>): Promise<number> {
  return withErrorHandling('updateCookbook', async () => {
    return await db.cookbooks.update(id, {
      ...updates,
      modified_at: new Date().toISOString(),
    });
  });
}

export async function deleteCookbook(id: string): Promise<void> {
  return withErrorHandling('deleteCookbook', async () => {
    await db.transaction('rw', [db.cookbooks, db.recipes, db.cookingSessions], async () => {
      const recipeIds = await db.recipes.where('cookbook_id').equals(id).primaryKeys();
      await db.recipes.bulkDelete(recipeIds);
      await db.cookingSessions.bulkDelete(recipeIds);
      await db.cookbooks.delete(id);
    });
  });
}

export async function getCookbooksByBookshelf(bookshelfId: string): Promise<Cookbook[]> {
  return await db.cookbooks.where('bookshelf_id').equals(bookshelfId).toArray();
}

export async function getUnshelvedCookbooks(): Promise<Cookbook[]> {
  return await db.cookbooks.filter((cb) => !cb.bookshelf_id).toArray();
}

// ============================================
// Bookshelf Operations
// ============================================

export async function createBookshelf(bookshelf: Bookshelf): Promise<string> {
  return await db.bookshelves.add(bookshelf);
}

export async function getBookshelf(id: string): Promise<Bookshelf | undefined> {
  return withErrorHandling('getBookshelf', async () => {
    return await db.bookshelves.get(id);
  });
}

export async function getAllBookshelves(): Promise<Bookshelf[]> {
  return withErrorHandling('getAllBookshelves', async () => {
    return await db.bookshelves.orderBy('sort_order').toArray();
  });
}

export async function updateBookshelf(id: string, updates: Partial<Bookshelf>): Promise<number> {
  return withErrorHandling('updateBookshelf', async () => {
    return await db.bookshelves.update(id, {
      ...updates,
      modified_at: new Date().toISOString(),
    });
  });
}

export async function deleteBookshelf(id: string): Promise<void> {
  return withErrorHandling('deleteBookshelf', async () => {
    // Remove bookshelf_id from all associated cookbooks
    await db.transaction('rw', [db.bookshelves, db.cookbooks], async () => {
      const cookbooks = await db.cookbooks.where('bookshelf_id').equals(id).toArray();
      for (const cookbook of cookbooks) {
        await db.cookbooks.update(cookbook.id, { bookshelf_id: null });
      }
      await db.bookshelves.delete(id);
    });
  });
}

export async function reorderBookshelves(orderedIds: string[]): Promise<void> {
  return withErrorHandling('reorderBookshelves', async () => {
    await db.transaction('rw', db.bookshelves, async () => {
      for (let i = 0; i < orderedIds.length; i++) {
        await db.bookshelves.update(orderedIds[i], {
          sort_order: i,
          modified_at: new Date().toISOString(),
        });
      }
    });
  });
}

// ============================================
// Recipe Operations
// ============================================

export async function createRecipe(recipe: Recipe): Promise<string> {
  return withErrorHandling('createRecipe', async () => {
    return await db.recipes.add(recipe);
  });
}

export async function getRecipe(id: string): Promise<Recipe | undefined> {
  return withErrorHandling('getRecipe', async () => {
    return await db.recipes.get(id);
  });
}

export async function getRecipesByCookbook(cookbookId: string): Promise<Recipe[]> {
  return await db.recipes.where('cookbook_id').equals(cookbookId).toArray();
}

export async function updateRecipe(id: string, updates: Partial<Recipe>): Promise<number> {
  return await db.recipes.update(id, {
    ...updates,
    modified_at: new Date().toISOString(),
  });
}

/**
 * Save an edited recipe. `changes` has only the fields that were edited, so
 * whatever another device changed in the meantime is kept. If the recipe or
 * its cookbook was deleted meanwhile, the edit brings it back.
 */
export async function saveRecipeEdit(
  original: Recipe,
  changes: Partial<Recipe>,
  cookbook: Cookbook
): Promise<Recipe> {
  return withErrorHandling('saveRecipeEdit', async () => {
    return await db.transaction('rw', [db.recipes, db.cookbooks], async () => {
      const current = (await db.recipes.get(original.id)) ?? original;
      const edited: Recipe = { ...current, ...changes, modified_at: new Date().toISOString() };
      await db.recipes.put(edited);
      if (!(await db.cookbooks.get(cookbook.id))) await db.cookbooks.put(cookbook);
      return edited;
    });
  });
}

export async function deleteRecipe(id: string): Promise<void> {
  return withErrorHandling('deleteRecipe', async () => {
    await db.transaction('rw', [db.recipes, db.cookingSessions], async () => {
      await db.recipes.delete(id);
      await db.cookingSessions.delete(id);
    });
  });
}

// ============================================
// Course Type & Filtering Operations
// ============================================

export async function getRecipesByCourseType(courseType: CourseType): Promise<Recipe[]> {
  return await db.recipes.where('course_type').equals(courseType).toArray();
}

export async function getRecipesByCookbookAndCourseType(
  cookbookId: string,
  courseType: CourseType
): Promise<Recipe[]> {
  return await db.recipes
    .where('[cookbook_id+course_type]')
    .equals([cookbookId, courseType])
    .toArray();
}

export async function getSideDishRecipes(): Promise<Recipe[]> {
  return await db.recipes.where('course_type').equals('side_dish').toArray();
}

export async function getAllRecipes(): Promise<Recipe[]> {
  return await db.recipes.toArray();
}

export async function getRecipesByIds(ids: string[]): Promise<Recipe[]> {
  return await db.recipes.where('id').anyOf(ids).toArray();
}

/**
 * Get recipes with pagination for handling large datasets
 */
export async function getRecipesPaginated(
  cookbookId: string,
  options: {
    offset?: number;
    limit?: number;
    courseType?: CourseType | null;
    sortBy?: 'name' | 'difficulty' | 'time' | 'recent';
    sortDirection?: 'asc' | 'desc';
  } = {}
): Promise<{ recipes: Recipe[]; total: number }> {
  const { offset = 0, limit = 50, courseType, sortBy = 'name', sortDirection = 'asc' } = options;

  const collection = courseType
    ? db.recipes.where('[cookbook_id+course_type]').equals([cookbookId, courseType])
    : db.recipes.where('cookbook_id').equals(cookbookId);

  const total = await collection.count();
  const recipes = await collection.toArray();

  // Apply sorting with favorites pinned first, then by the requested sort
  recipes.sort((a, b) => {
    // Favorites always first
    if (a.favorite && !b.favorite) return -1;
    if (!a.favorite && b.favorite) return 1;

    // Then apply the requested sort within each group
    let comparison = 0;
    switch (sortBy) {
      case 'name':
        comparison = a.name.localeCompare(b.name);
        break;
      case 'difficulty':
        comparison = a.difficulty.overall - b.difficulty.overall;
        break;
      case 'time': {
        const parseTime = (t: string) => {
          const hours = t.match(/(\d+)\s*h/)?.[1] || '0';
          const mins = t.match(/(\d+)\s*m/)?.[1] || '0';
          return parseInt(hours) * 60 + parseInt(mins);
        };
        comparison = parseTime(a.total_time) - parseTime(b.total_time);
        break;
      }
      case 'recent':
        comparison = new Date(b.modified_at).getTime() - new Date(a.modified_at).getTime();
        break;
    }
    return sortDirection === 'desc' ? -comparison : comparison;
  });

  // Apply pagination
  return {
    recipes: recipes.slice(offset, offset + limit),
    total,
  };
}

/**
 * Get recipe counts by course type for a cookbook
 */
export async function getRecipeCountsByCourseType(
  cookbookId: string
): Promise<Record<string, number>> {
  const recipes = await db.recipes.where('cookbook_id').equals(cookbookId).toArray();
  const counts: Record<string, number> = { all: recipes.length };

  for (const recipe of recipes) {
    const type = recipe.course_type || 'uncategorized';
    counts[type] = (counts[type] || 0) + 1;
  }

  return counts;
}

/** Returns false if the recipe doesn't exist (any more) */
export async function addCookHistoryEntry(
  recipeId: string,
  entry: CookHistory
): Promise<boolean> {
  // In one transaction, so a cook synced from another device can't get lost in between
  return await db.transaction('rw', db.recipes, async () => {
    const recipe = await db.recipes.get(recipeId);
    if (!recipe) return false;
    await db.recipes.update(recipeId, {
      cook_history: [...recipe.cook_history, entry],
      modified_at: new Date().toISOString(),
    });
    return true;
  });
}

// ============================================
// Favorites Operations
// ============================================

export async function toggleFavorite(recipeId: string): Promise<boolean> {
  const recipe = await db.recipes.get(recipeId);
  if (recipe) {
    const newFavoriteState = !recipe.favorite;
    await db.recipes.update(recipeId, {
      favorite: newFavoriteState,
      modified_at: new Date().toISOString(),
    });
    return newFavoriteState;
  }
  return false;
}

export async function getFavoriteRecipes(): Promise<Recipe[]> {
  return await db.recipes.filter((recipe) => recipe.favorite === true).toArray();
}

export async function getAllRecipesWithFavorites(): Promise<Recipe[]> {
  const recipes = await db.recipes.toArray();
  // Sort favorites first, then by modified date
  return recipes.sort((a, b) => {
    if (a.favorite && !b.favorite) return -1;
    if (!a.favorite && b.favorite) return 1;
    return new Date(b.modified_at).getTime() - new Date(a.modified_at).getTime();
  });
}

// ============================================
// Shopping List Operations
// ============================================

export async function addShoppingListItems(items: ShoppingListItem[]): Promise<void> {
  return withErrorHandling('addShoppingListItems', async () => {
    await db.shoppingList.bulkPut(items);
  });
}

export async function getShoppingListItems(): Promise<ShoppingListItem[]> {
  return withErrorHandling('getShoppingListItems', async () => {
    return await db.shoppingList.orderBy('added_at').toArray();
  });
}

export async function updateShoppingListItem(
  id: string,
  updates: Partial<ShoppingListItem>
): Promise<number> {
  return withErrorHandling('updateShoppingListItem', async () => {
    return await db.shoppingList.update(id, updates);
  });
}

export async function deleteShoppingListItems(ids: string[]): Promise<void> {
  return withErrorHandling('deleteShoppingListItems', async () => {
    await db.shoppingList.bulkDelete(ids);
  });
}

export async function clearShoppingList(): Promise<void> {
  return withErrorHandling('clearShoppingList', async () => {
    await db.shoppingList.clear();
  });
}

export async function getShoppingListCount(): Promise<number> {
  return withErrorHandling('getShoppingListCount', async () => {
    return await db.shoppingList.count();
  });
}

// ============================================
// Cooking Session Operations
// ============================================

export async function saveCookingSession(session: CookingSession): Promise<string> {
  return await db.cookingSessions.put(session);
}

export async function getCookingSession(recipeId: string): Promise<CookingSession | undefined> {
  return await db.cookingSessions.get(recipeId);
}

export async function deleteCookingSession(recipeId: string): Promise<void> {
  await db.cookingSessions.delete(recipeId);
}

export async function getActiveCookingSession(): Promise<CookingSession | undefined> {
  return await db.cookingSessions.orderBy('startedAt').reverse().first();
}

// ============================================
// Image Cache Operations
// ============================================

/**
 * Convert base64 data URI to Blob for efficient storage
 * SVG data URIs are kept as-is since they're already efficient text
 */
function dataUriToBlob(dataUri: string): Blob | string {
  // Keep SVG data URIs as strings (they're efficient text)
  if (dataUri.startsWith('data:image/svg+xml')) {
    return dataUri;
  }

  // Convert base64 PNG/JPEG to Blob for efficient storage
  try {
    const [header, base64Data] = dataUri.split(',');
    const mimeMatch = header.match(/data:([^;]+)/);
    const mimeType = mimeMatch ? mimeMatch[1] : 'image/png';

    const byteString = atob(base64Data);
    const arrayBuffer = new ArrayBuffer(byteString.length);
    const uint8Array = new Uint8Array(arrayBuffer);

    for (let i = 0; i < byteString.length; i++) {
      uint8Array[i] = byteString.charCodeAt(i);
    }

    return new Blob([arrayBuffer], { type: mimeType });
  } catch {
    // If conversion fails, store as string
    return dataUri;
  }
}

/**
 * Convert Blob back to data URI for display
 */
async function blobToDataUri(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

const IMAGE_CACHE_MAX_SIZE = 100 * 1024 * 1024; // 100 MB
const IMAGE_CACHE_MAX_AGE_DAYS = 30;

export async function cacheStepImage(
  recipeId: string,
  stepIndex: number,
  imageData: string,
  version: number = 1
): Promise<void> {
  // Check cache size before adding new images
  const stats = await getImageCacheStats();
  if (stats.totalSize > IMAGE_CACHE_MAX_SIZE * 0.8) {
    await cleanupOldImages();
  }

  const id = `${recipeId}_${stepIndex}_v${version}`;
  const storedData = dataUriToBlob(imageData);

  await db.imageCache.put({
    id,
    recipe_id: recipeId,
    step_index: stepIndex,
    image_data: storedData as string, // Type assertion for Dexie compatibility
    version,
    created_at: new Date().toISOString(),
  });
}

export async function getCachedStepImage(
  recipeId: string,
  stepIndex: number
): Promise<string | null> {
  // Multiple versions can exist per step (regeneration) — return the latest,
  // not whichever the index yields first
  const versions = await db.imageCache
    .where('[recipe_id+step_index]')
    .equals([recipeId, stepIndex])
    .toArray();
  const cached = versions.sort((a, b) => b.version - a.version)[0];

  if (!cached) return null;

  // Handle both Blob and string storage
  if (cached.image_data instanceof Blob) {
    return await blobToDataUri(cached.image_data);
  }
  return cached.image_data;
}

export async function clearImageCache(recipeId?: string): Promise<void> {
  if (recipeId) {
    await db.imageCache.where('recipe_id').equals(recipeId).delete();
  } else {
    await db.imageCache.clear();
  }
}

export async function getStepImageVersions(
  recipeId: string,
  stepIndex: number
): Promise<Array<{ version: number; image_data: string; created_at: string }>> {
  const versions = await db.imageCache
    .where('[recipe_id+step_index]')
    .equals([recipeId, stepIndex])
    .toArray();

  const results: Array<{ version: number; image_data: string; created_at: string }> = [];

  for (const v of versions) {
    let imageData: string;
    if (v.image_data instanceof Blob) {
      imageData = await blobToDataUri(v.image_data);
    } else {
      imageData = v.image_data;
    }
    results.push({ version: v.version, image_data: imageData, created_at: v.created_at });
  }

  return results.sort((a, b) => b.version - a.version);
}

export async function getCachedStepImageByVersion(
  recipeId: string,
  stepIndex: number,
  version: number
): Promise<string | null> {
  const id = `${recipeId}_${stepIndex}_v${version}`;
  const cached = await db.imageCache.get(id);

  if (!cached) return null;

  if (cached.image_data instanceof Blob) {
    return await blobToDataUri(cached.image_data);
  }
  return cached.image_data;
}

export async function getNextImageVersion(
  recipeId: string,
  stepIndex: number
): Promise<number> {
  const versions = await db.imageCache
    .where('[recipe_id+step_index]')
    .equals([recipeId, stepIndex])
    .toArray();
  if (versions.length === 0) return 1;
  return Math.max(...versions.map(v => v.version)) + 1;
}

export async function getImageCacheStats(): Promise<{
  totalImages: number;
  totalSize: number;
  byRecipe: Record<string, number>;
}> {
  const all = await db.imageCache.toArray();
  const byRecipe: Record<string, number> = {};
  let totalSize = 0;

  for (const item of all) {
    byRecipe[item.recipe_id] = (byRecipe[item.recipe_id] || 0) + 1;
    // Calculate size for both Blob and string storage
    if (item.image_data instanceof Blob) {
      totalSize += item.image_data.size;
    } else {
      totalSize += item.image_data.length;
    }
  }

  return {
    totalImages: all.length,
    totalSize,
    byRecipe,
  };
}

// ============================================
// User Preferences (localStorage)
// ============================================

const PREFERENCES_KEY = 'recipe_runner_preferences';

export const defaultPreferences: UserPreferences = {
  ollama_config: {
    endpoint: 'http://localhost:11434',
    model: 'llama3.1:8b',
    temperature: 0.7,
    max_tokens: 500,
    timeout_ms: 30000,
  },
  timer_alert_type: 'both',
  skill_level: 'intermediate',
  dark_mode: false,
  auto_generate_visuals: true,
  temperature_unit: 'F',
  probes_owned: 2,
};

function validateStoredPreferences(parsed: unknown): parsed is Partial<UserPreferences> {
  if (!parsed || typeof parsed !== 'object') return false;
  const obj = parsed as Record<string, unknown>;

  // Validate skill_level if present
  if (obj.skill_level !== undefined) {
    const validSkills = ['beginner', 'intermediate', 'advanced', 'expert'];
    if (typeof obj.skill_level !== 'string' || !validSkills.includes(obj.skill_level)) return false;
  }

  // Validate timer_alert_type if present
  if (obj.timer_alert_type !== undefined) {
    const validAlerts = ['sound', 'vibrate', 'both'];
    if (typeof obj.timer_alert_type !== 'string' || !validAlerts.includes(obj.timer_alert_type)) return false;
  }

  // Validate probe settings if present
  if (obj.temperature_unit !== undefined && obj.temperature_unit !== 'F' && obj.temperature_unit !== 'C') return false;
  if (obj.probes_owned !== undefined && ![0, 1, 2, 3, 4].includes(obj.probes_owned as number)) return false;

  // Validate ollama_config if present
  if (obj.ollama_config !== undefined) {
    if (typeof obj.ollama_config !== 'object' || obj.ollama_config === null) return false;
    const config = obj.ollama_config as Record<string, unknown>;
    if (config.endpoint !== undefined && typeof config.endpoint !== 'string') return false;
    if (config.model !== undefined && typeof config.model !== 'string') return false;
    if (config.temperature !== undefined && (typeof config.temperature !== 'number' || config.temperature < 0 || config.temperature > 2)) return false;
    if (config.timeout_ms !== undefined && (typeof config.timeout_ms !== 'number' || config.timeout_ms < 1000)) return false;
  }

  return true;
}

export function getPreferences(): UserPreferences {
  try {
    const stored = localStorage.getItem(PREFERENCES_KEY);
    if (stored) {
      const parsed = JSON.parse(stored);

      if (!validateStoredPreferences(parsed)) {
        console.warn('Stored preferences failed validation, using defaults');
        return defaultPreferences;
      }

      return {
        ...defaultPreferences,
        ...parsed,
        // Deep-merge nested objects to avoid losing fields on partial saves
        ollama_config: {
          ...defaultPreferences.ollama_config,
          ...(parsed.ollama_config || {}),
        },
      };
    }
  } catch {
    // Ignore parse errors
  }
  return defaultPreferences;
}

export function savePreferences(preferences: Partial<UserPreferences>): void {
  const current = getPreferences();
  const merged: UserPreferences = {
    ...current,
    ...preferences,
    // Deep-merge nested objects
    ollama_config: {
      ...current.ollama_config,
      ...(preferences.ollama_config || {}),
    },
  };
  localStorage.setItem(PREFERENCES_KEY, JSON.stringify(merged));
}

// ============================================
// Image Cache Cleanup
// ============================================

async function cleanupOldImages(maxAgeDays: number = IMAGE_CACHE_MAX_AGE_DAYS): Promise<number> {
  const cutoffDate = new Date();
  cutoffDate.setDate(cutoffDate.getDate() - maxAgeDays);
  const cutoffISO = cutoffDate.toISOString();

  const all = await db.imageCache.toArray();
  const toDelete = all.filter(item => item.created_at < cutoffISO);

  if (toDelete.length > 0) {
    await db.imageCache.bulkDelete(toDelete.map(item => item.id));
  }

  return toDelete.length;
}

export async function cleanupImageCache(): Promise<number> {
  return cleanupOldImages();
}

// ============================================
// Database Initialization
// ============================================

export async function initializeDatabase(): Promise<void> {
  await db.open();

  // Cleanup old cached images on startup
  try {
    const cleaned = await cleanupOldImages();
    if (cleaned > 0) {
      console.info(`Cleaned up ${cleaned} old cached images on startup`);
    }
  } catch (error) {
    console.warn('Failed to cleanup image cache on startup:', error);
  }
}
