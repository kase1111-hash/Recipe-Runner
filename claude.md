# Recipe Runner

A sequential process executor that treats recipes as "programs for humans." The app enforces linear execution of cooking steps, displaying one instruction at a time with large text, mandatory grocery verification, and time estimates.

## Tech Stack

- **Frontend**: React 19 + TypeScript 5.9 (strict mode)
- **Build**: Vite 7.2
- **Database**: IndexedDB via Dexie.js (local persistence)
- **Kitchen server**: plain Node (`server/`), serves the app on the home network, keeps the shared library and streams ChefIQ probe readings
- **Testing**: Vitest + React Testing Library
- **Optional AI**: Ollama (local LLM), Stable Diffusion (visual generation)

## Quick Commands

```bash
npm install          # Install dependencies
npm start            # Build, then serve the app to the whole home network, with Bluetooth probes
npm run demo         # The same with simulated probes (npm run demo -- --demo=4 for four)
npm run probes       # List the ChefIQ probes this computer can hear
npm run hub          # Sign in to ChefIQ to read them through the Smart Hub (--sign-in again, --sign-out)
npm run dev          # Dev server at http://localhost:5173 (same API; RECIPE_RUNNER_PROBES=demo|off)
npm run build        # TypeScript compile + production build
npm run lint         # ESLint check
npm run test         # Vitest watch mode
npm run test:run     # Single test run (CI)
npm run test:coverage # Coverage report
```

## Project Structure

```
src/
├── App.tsx                    # Main app with useReducer state management
├── components/
│   ├── common/                # Reusable UI (Button, Card, Timer, ErrorBoundary, ShareModal)
│   ├── step/                  # Step execution (StepExecutor)
│   ├── recipe/                # Recipe views (RecipeList, GroceryChecklist, RecipeScaler, RecipeDetail)
│   ├── cookbook/              # Cookbook library + bookshelf management
│   ├── import/                # Recipe import/editor
│   ├── search/                # Global recipe search (GlobalSearch)
│   ├── shopping/              # Multi-recipe shopping list (ShoppingListView)
│   ├── share/                 # Opening /shared#… recipe links (SharedRecipeImport)
│   ├── probes/                # ChefIQ probes: plan, prep, live panel, alarm, settings
│   ├── scale/                 # Kitchen scale: bar, weights per ingredient, pretend controls, settings
│   ├── chef-ollama/           # AI assistant
│   └── settings/              # User preferences
├── services/                  # Business logic
│   ├── probePlanner.ts        # Which probe goes where, for up to 4 (foods in probeFoods.ts)
│   ├── probeAnalysis.ts       # Phase, time left and warnings from live readings
│   ├── weighing.ts            # Follows the scale without taps: bowls, ticks, too much (pure reducer)
│   ├── ingredientWeights.ts   # Cups to grams, and which ingredients are worth weighing
│   ├── scaleFeed.ts           # The scale's weight from the server
│   ├── recipeParser.ts        # AI recipe extraction
│   ├── recipeSchema.ts        # Reads schema.org recipes from web pages, no AI needed
│   ├── ollama.ts              # Ollama address: direct on the PC, via the server elsewhere
│   ├── chefOllama.ts          # Local LLM integration
│   ├── recipeScaling.ts       # Serving adjustments
│   ├── recipeSearch.ts        # Cross-cookbook search + ranking
│   ├── shoppingList.ts        # Ingredient consolidation for shopping list
│   ├── documentParsing.ts     # PDF/image/text extraction
│   ├── sharing.ts / export.ts # Self-contained share links (recipe in URL fragment), export formats
│   ├── ingredientCategories.ts # Whole-word ingredient categorization (grocery + mise en place)
│   ├── substitutions.ts       # Offline ingredient substitutions
│   └── utils/                 # parseAmount, sanitize
├── db/index.ts                # Dexie.js database + CRUD
├── hooks/useRouter.ts         # URL sync (deep links, back button)
├── hooks/useUnsavedChanges.ts # Ask before leaving an editor loses what was typed
├── hooks/useLibraryVersion.ts # Reload a screen's data when the library changes, here or elsewhere
├── contexts/                  # ThemeContext, KeyboardShortcuts, ProbeContext (live feed), CookWatchContext (alarms), ScaleContext
└── types/index.ts             # All TypeScript interfaces

server/
├── index.mjs                  # npm start: static files + API on the home network
├── vitePlugin.mjs             # The same API inside the dev server
├── kitchen.mjs                # API: /api/probes(/stream), /api/scale, /api/library, /api/recipe-page, /api/ollama, /api/health
├── chefiq.mjs                 # Decoder for the probes' Bluetooth broadcasts
├── hub.mjs                    # Probes through the Smart Hub and ChefIQ's cloud (protocol: hubCloud.mjs, set-up: hubSetup.mjs)
├── probeStore.mjs             # Readings, history and probe numbers
├── libraryStore.mjs           # The library shared by all devices (data/library.json)
├── bluetooth.mjs              # Runs bluetoothWorker.mjs in its own process and restarts it
├── scale.mjs                  # The kitchen scale's weight; only a pretend scale so far
└── demoProbes.mjs             # Simulated probes
```

## Key Types

```typescript
interface Recipe {
  id: string;
  cookbook_id: string;
  name: string;
  ingredients: Ingredient[];    // {item, amount, unit, prep, optional, substitutes}
  steps: Step[];                // {title, instruction, time_minutes, type, tip, visual_prompt}
  difficulty: DifficultyScore;
  safe_temp?: SafeTemp;
  // ... more fields
}

interface Step {
  index: number;
  title: string;
  instruction: string;
  time_minutes: number;
  type: 'active' | 'passive';
  tip?: string;
  visual_prompt: string;
}
```

## App State & Views

The app uses `useReducer` with these views:
- `library` - Browse bookshelves
- `bookshelf` - Browse cookbooks in a shelf
- `cookbook` - Browse recipes in a cookbook
- `detail` - Recipe metadata view
- `groceries` - Ingredient checklist (mandatory gate)
- `miseenplace` - Pre-cook prep checklist
- `cooking` - Step-by-step execution
- `complete` - Post-cook summary
- `shopping` - Consolidated multi-recipe shopping list
- `import` / `edit` - Recipe creation
- `editrecipe` - Editing a saved recipe (same `RecipeEditor`)

## Development Guidelines

1. **Components**: Use functional components with hooks, inline styles (CSS-in-JS)
2. **Types**: All interfaces in `src/types/index.ts`, strict TypeScript enabled
3. **Services**: Business logic separated from components
4. **Database**: Dexie.js async CRUD with try/catch error handling
5. **Security**: DOMPurify for HTML sanitization, no raw innerHTML
6. **Screens**: Must work from 320px phones to PCs. Pad pages with `var(--page-pad)`, wrap rows, use `dvh`. Touch sizes come from `@media (pointer: coarse)` in `index.css`
7. **Temperatures**: °C internally, shown through `services/temperature.ts` in the user's unit
8. **Port**: Stay on 5173. Browsers store recipes per address
9. **Testing**: Tests colocated with source (`.test.ts` / `.test.tsx`)

## Testing

```bash
npm run test:run    # Run all tests once
```

Tests use:
- `fake-indexeddb` for IndexedDB mocking
- `@testing-library/react` for component tests
- `jsdom` environment

Key test files:
- `src/services/utils/parseAmount.test.ts`
- `src/services/utils/sanitize.test.ts`
- `src/components/common/ErrorBoundary.test.tsx`
- `src/db/index.test.ts`

## Core Flow

1. User selects a recipe from cookbook
2. **Grocery Checklist** - Must verify 100% of ingredients before proceeding
3. **Mise en Place** - Optional prep checklist
4. **Step Executor** - One step at a time, with timer support
5. **Completion** - Summary and notes

## Key Services

| Service | Purpose |
|---------|---------|
| `recipeParser` | Parse recipes from PDF/URL/text using AI |
| `recipeSchema` | Read recipes from web pages without AI |
| `currentCook` | The recipe as it was when the cook started, whatever happens to it meanwhile |
| `librarySync` | Keep the library the same on every device; `libraryMerge` settles double edits |
| `probePlanner` | Assign up to 4 probes to a recipe's foods and steps |
| `probeAnalysis` | Turn probe readings into phase, time left and warnings |
| `chefOllama` | Local LLM for cooking questions |
| `recipeScaling` | Adjust quantities for different servings |
| `recipeSearch` | Search all recipes across cookbooks (name/ingredient/tag) |
| `shoppingList` | Consolidate ingredients from multiple recipes |
| `substitutions` | Offline ingredient substitution suggestions |

## Documentation

- `README.md` - Project overview
- `Spec.md` - Detailed feature specifications
- `PHASES.md` - 10-phase development roadmap
- `CONTRIBUTING.md` - Contributing guidelines
- `SECURITY.md` - Security practices
