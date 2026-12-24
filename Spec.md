# Recipe Runner — Technical Specification v1.0

## Product Vision

Recipe Runner is a sequential process executor that treats recipes as programs for humans. It enforces linear execution, provides visual verification of each step, handles runtime errors through an embedded AI assistant, and manages a personal cookbook database.

**Core thesis:** Cooking failures are usually execution errors, not recipe errors. Recipe Runner catches exceptions in real-time and provides contextual recovery options.

---

## System Architecture

```
┌─────────────────────────────────────────────────────────────────────┐
│                         RECIPE RUNNER                               │
├─────────────────────────────────────────────────────────────────────┤
│                                                                     │
│  ┌─────────────┐    ┌─────────────┐    ┌─────────────────────────┐ │
│  │  Cookbook   │    │   Recipe    │    │     Step Executor       │ │
│  │  Database   │───▶│  Selector   │───▶│  ┌─────────────────┐    │ │
│  │             │    │             │    │  │ Current Step    │    │ │
│  └─────────────┘    └─────────────┘    │  │ + Timer         │    │ │
│        │                               │  │ + Visual Prompt │    │ │
│        │                               │  └────────┬────────┘    │ │
│        ▼                               │           │             │ │
│  ┌─────────────┐                       │           ▼             │ │
│  │  Difficulty │                       │  ┌─────────────────┐    │ │
│  │  Ranking    │                       │  │  Chef Ollama    │    │ │
│  │  Engine     │                       │  │  (Error Handler)│    │ │
│  └─────────────┘                       │  └─────────────────┘    │ │
│                                        └─────────────────────────┘ │
│                                                                     │
└─────────────────────────────────────────────────────────────────────┘
```

---

## Feature Specifications

### 1. Cookbook Database

#### 1.1 Data Model

```
COOKBOOK
├── id: string (uuid)
├── title: string
├── description: string
├── author: string
├── category: enum [cooking, baking, herbalism, fermentation, preservation, craft]
├── cover_image: string (url or base64)
├── created_at: timestamp
├── modified_at: timestamp
└── recipes: Recipe[]

RECIPE
├── id: string (uuid)
├── cookbook_id: string (foreign key)
├── name: string
├── description: string
├── total_time: string
├── active_time: string
├── yield: string
├── difficulty: DifficultyScore
├── safe_temp: SafeTemp | null
├── equipment: string[]
├── tags: string[]
├── source: Source
├── ingredients: Ingredient[]
├── steps: Step[]
├── notes: string
├── created_at: timestamp
├── modified_at: timestamp
└── cook_history: CookHistory[]

INGREDIENT
├── item: string
├── amount: string
├── unit: string
├── prep: string | null
├── optional: boolean
└── substitutes: string[]

STEP
├── index: number
├── title: string
├── instruction: string
├── time_minutes: number
├── time_display: string
├── type: enum [active, passive]
├── tip: string | null
├── visual_prompt: string
├── temperature: Temperature | null
└── timer_default: number | null (seconds)

DIFFICULTY_SCORE
├── overall: number (1-5)
├── technique: number (1-5)
├── timing: number (1-5)
├── ingredients: number (1-5)
└── equipment: number (1-5)

COOK_HISTORY
├── date: timestamp
├── completed: boolean
├── notes: string
├── adjustments: string[]
└── rating: number (1-5)
```

#### 1.2 Storage Strategy

| Data Type | Storage | Sync |
|-----------|---------|------|
| Cookbooks, bookshelves | IndexedDB | Kitchen server |
| Recipes | IndexedDB | Kitchen server |
| Cook history | IndexedDB | Kitchen server |
| Shopping list | IndexedDB | Kitchen server |
| Cook in progress | IndexedDB, localStorage | Local only |
| User preferences | localStorage | Local only |
| Cached images | IndexedDB | Local only |

Every device keeps a full copy and works without the server. The kitchen server holds the shared copy (`data/library.json`) and announces changes over the live connection the probes use. Nothing leaves the home network.

- **What to send:** each device remembers every record as last exchanged (`syncBase`). Whatever differs from that was changed on it.
- **No overwriting:** the server refuses a change based on an old version and returns the current record. The device merges the two and tries again.
- **Merging** is field by field: a field changed on one device is kept, the later edit wins if both changed it, and cooks from both are kept. An edited recipe survives a deletion elsewhere, together with its cookbook; a shopping item doesn't.
- **A cook in progress** keeps its own copy of the recipe (in `cookingSessions`), so edits and deletions don't reach it.
- **After every server start** the devices compare everything once. That repairs what a lost file, a restored backup or a new computer left behind.

#### 1.3 Cookbook Operations

| Operation | Description |
|-----------|-------------|
| Create cookbook | New empty cookbook with metadata |
| Import cookbook | Parse PDF/URL/text into structured cookbook |
| Clone cookbook | Duplicate with new ID for modification |
| Export cookbook | JSON or PDF export |
| Archive cookbook | Soft delete, recoverable |
| Edit cookbook | Name, description, category and author |
| Delete cookbook | Hard delete with confirmation, recipes included |

---

### 2. Difficulty Ranking Engine

#### 2.1 Scoring Dimensions

**Technique Score (1-5)**
| Score | Criteria |
|-------|----------|
| 1 | No special techniques. Mix, pour, heat. |
| 2 | Basic techniques: sauté, simmer, fold |
| 3 | Intermediate: tempering, emulsification, reduction |
| 4 | Advanced: lamination, caramelization, spherification |
| 5 | Expert: multi-stage techniques, precise temp control |

**Timing Score (1-5)**
| Score | Criteria |
|-------|----------|
| 1 | Flexible timing, forgiving windows |
| 2 | Some time-sensitive steps |
| 3 | Multiple concurrent timers needed |
| 4 | Critical timing windows, sequence-dependent |
| 5 | Precision timing required, narrow margins |

**Ingredients Score (1-5)**
| Score | Criteria |
|-------|----------|
| 1 | Common pantry staples |
| 2 | Standard grocery items |
| 3 | Some specialty ingredients |
| 4 | Multiple specialty/seasonal items |
| 5 | Rare, hard-to-source, or prep-intensive |

**Equipment Score (1-5)**
| Score | Criteria |
|-------|----------|
| 1 | Basic pots, pans, utensils |
| 2 | Standard kitchen equipment |
| 3 | Some specialized tools (thermometer, scale) |
| 4 | Multiple specialized tools |
| 5 | Professional equipment required |

**Overall Score Calculation:**
```
overall = round(
  (technique × 0.35) + 
  (timing × 0.25) + 
  (ingredients × 0.20) + 
  (equipment × 0.20)
)
```

#### 2.2 Difficulty Labels

| Score | Label | Color | Description |
|-------|-------|-------|-------------|
| 1 | Beginner | #4CAF50 | Anyone can do this |
| 2 | Easy | #8BC34A | Some cooking experience helpful |
| 3 | Intermediate | #FFC107 | Comfortable home cook |
| 4 | Advanced | #FF9800 | Experienced cook, focused attention |
| 5 | Expert | #F44336 | Significant skill required |

#### 2.3 AI-Assisted Scoring

When importing recipes, Chef Ollama analyzes:
- Step instructions for technique keywords
- Time constraints and concurrent operations
- Ingredient list against common pantry database
- Equipment mentions

User can override AI scores after cooking.

---

### 3. Step Timer System

#### 3.1 Timer States

```
TIMER_STATE
├── idle: Timer not started
├── running: Counting down
├── paused: Stopped, time remaining
├── complete: Reached zero
└── overtime: Counting up past zero
```

#### 3.2 Timer Interface

```
┌─────────────────────────────────────────┐
│              STEP TIMER                 │
├─────────────────────────────────────────┤
│                                         │
│            ┌───────────┐                │
│            │   12:34   │  ← Main display│
│            └───────────┘                │
│                                         │
│     [−1m]  [−10s]  [+10s]  [+1m]        │
│                                         │
│         [ ▶ START ]  [ ↺ RESET ]        │
│                                         │
│     ○ Alert: Sound  ○ Vibrate  ○ Both   │
│                                         │
└─────────────────────────────────────────┘
```

#### 3.3 Timer Features

| Feature | Description |
|---------|-------------|
| Default time | Pre-populated from step `timer_default` |
| Adjustable | ±10 sec, ±1 min buttons |
| Manual entry | Tap display to enter custom time |
| Persistent | Continues when navigating away from step |
| Multi-timer | Support concurrent timers for complex recipes |
| Alerts | Sound, vibration, or both |
| Overtime tracking | Counts up after zero, shows +XX:XX in red |
| History | Log actual time vs estimated for future reference |

#### 3.4 Timer Behavior

| Event | Behavior |
|-------|----------|
| Step has `timer_default` | Timer pre-populated, not auto-started |
| User starts timer | Countdown begins, persists across navigation |
| Timer reaches zero | Alert fires, switches to overtime mode |
| User navigates away | Timer continues, indicator shown in header |
| Recipe completed | All timers cleared |
| App backgrounded | Timer continues, notification on complete |

---

### 4. Chef Ollama — Error Handling Assistant

#### 4.1 Overview

Chef Ollama is a context-aware AI assistant embedded in the cooking interface. It has full awareness of:
- Current recipe and all steps
- Current step being executed
- Ingredient list and checked items
- User's cook history with this recipe
- Common cooking errors and recoveries

#### 4.2 Interface

```
┌─────────────────────────────────────────┐
│  👨‍🍳 Chef Ollama                    [×] │
├─────────────────────────────────────────┤
│                                         │
│  ┌─────────────────────────────────┐    │
│  │ Chef: I see you're on step 3,  │    │
│  │ seasoning the chicken. What's  │    │
│  │ going on?                      │    │
│  └─────────────────────────────────┘    │
│                                         │
│  ┌─────────────────────────────────┐    │
│  │ You: I only have dried thyme,  │    │
│  │ not fresh. How much do I use?  │    │
│  └─────────────────────────────────┘    │
│                                         │
│  ┌─────────────────────────────────┐    │
│  │ Chef: For dried thyme, use 1/3 │    │
│  │ the amount — so about 2 tsp    │    │
│  │ instead of 2 tbsp fresh.       │    │
│  │                                │    │
│  │ [Just This Time] [Add to Notes]│    │
│  └─────────────────────────────────┘    │
│                                         │
│  ┌─────────────────────────────────┐    │
│  │ Quick actions:                 │    │
│  │ [Substitution] [I messed up]   │    │
│  │ [What should this look like?]  │    │
│  └─────────────────────────────────┘    │
│                                         │
│  ┌─────────────────────────────────────┐│
│  │ Type a message...            [Send]││
│  └─────────────────────────────────────┘│
└─────────────────────────────────────────┘
```

#### 4.3 Context Injection

Every Chef Ollama request includes:

```json
{
  "system_context": {
    "role": "Chef Ollama - cooking assistant for Recipe Runner",
    "capabilities": [
      "substitution suggestions",
      "error recovery",
      "technique explanation", 
      "recipe modification",
      "timing adjustment"
    ]
  },
  "recipe_context": {
    "recipe_name": "Classic Roast Chicken",
    "total_steps": 7,
    "current_step": 3,
    "current_step_title": "Season the Bird",
    "current_step_instruction": "...",
    "ingredients": [...],
    "checked_ingredients": [...],
    "safe_temp": { "value": 165, "unit": "°F" }
  },
  "user_context": {
    "times_cooked": 2,
    "last_cooked": "2025-01-10",
    "previous_adjustments": ["used olive oil instead of butter"],
    "skill_level": "intermediate"
  },
  "user_message": "I only have dried thyme, not fresh. How much do I use?"
}
```

#### 4.4 Quick Actions

| Action | Trigger | Behavior |
|--------|---------|----------|
| Substitution | "I don't have X" | Suggest alternatives with ratio adjustments |
| I messed up | "I burned/overcooked/forgot X" | Triage: recoverable? Restart step? Adapt? |
| What should this look like? | Visual uncertainty | Generate/describe expected appearance |
| Adjust for equipment | "I don't have a X" | Modify technique for available tools |
| Scale recipe | "I need to make X servings" | Recalculate ingredients, flag non-linear items |

#### 4.5 Recipe Modification Flow

When Chef Ollama suggests a change, user can:

1. **Just this time** — Apply temporarily, don't save
2. **Add to recipe notes** — Keep the advice in the recipe's notes, shown on its page. Ingredients and steps are not rewritten: a misread amount would spoil the recipe unnoticed.
3. **Save as new version** — Copy the recipe into the same cookbook, with the advice in its notes

```
┌─────────────────────────────────────────┐
│  Save Modification                      │
├─────────────────────────────────────────┤
│                                         │
│  Change: "Use 2 tsp dried thyme         │
│          instead of 2 tbsp fresh"       │
│                                         │
│  ○ Just this time                       │
│  ○ Update "Classic Roast Chicken"       │
│  ○ Save as "Roast Chicken (dried herbs)"│
│                                         │
│  [ Cancel ]              [ Save ]       │
│                                         │
└─────────────────────────────────────────┘
```

#### 4.6 Error Recovery Patterns

| Error Type | Detection | Recovery |
|------------|-----------|----------|
| Burned component | User reports | Assess severity, suggest restart or workaround |
| Missing ingredient | Checklist gap | Substitution or recipe modification |
| Wrong amount added | User reports | Dilution, compensation, or restart |
| Overcooked | User reports + timer overtime | Sauce/moisture recovery options |
| Undercooked | User reports | Continue cooking with new time estimate |
| Temperature wrong | User reports | Adjust time, suggest technique modification |
| Equipment failure | User reports | Alternative method or abort with save state |

#### 4.7 Ollama Integration

**Local deployment (default):**
```
Ollama running locally → localhost:11434
Model: llama3.1:8b or mistral:7b (configurable)
Context window: 8k tokens
```

**API configuration:**
```json
{
  "ollama": {
    "endpoint": "http://localhost:11434",
    "model": "llama3.1:8b",
    "temperature": 0.7,
    "max_tokens": 500,
    "timeout_ms": 30000
  }
}
```

**Fallback options:**
1. Local Ollama (preferred)
2. Remote Ollama server (user-configured)
3. OpenAI-compatible API (user-configured)
4. Offline mode (pre-cached common substitutions)

---

### 5. Grocery Checklist

#### 5.1 Features

| Feature | Description |
|---------|-------------|
| Ingredient list | All ingredients with amounts/units |
| Check-off | Tap to mark as acquired |
| Progress gate | Cannot proceed to cooking until 100% |
| Missing item flow | "I don't have this" → Chef Ollama substitution |
| Shopping list export | Share/copy unchecked items |
| Pantry memory | Remember commonly-stocked items |

#### 5.2 Missing Ingredient Flow

```
User unchecks "fresh thyme"
         │
         ▼
┌─────────────────────────────┐
│  Missing: fresh thyme       │
├─────────────────────────────┤
│                             │
│  [ ] I'll get it later      │
│  [ ] Find a substitute      │
│  [ ] Skip this ingredient   │
│                             │
└─────────────────────────────┘
         │
         ▼ (if "Find a substitute")
         │
    Chef Ollama opens with context:
    "I need a substitute for fresh thyme 
     in Classic Roast Chicken"
```

---

### 6. Step Executor

#### 6.1 Step Display

```
┌─────────────────────────────────────────────────────────────────┐
│  [← Prev]     Step 3 of 7     [👨‍🍳 Help]     [Next →]           │
├─────────────────────────────────────────────────────────────────┤
│                                                                 │
│  ┌─────────────────────────────────────────────────────────┐   │
│  │                                                         │   │
│  │                   SEASON THE BIRD                       │   │
│  │                                                         │   │
│  │              ⏱ 5 min  •  Active                        │   │
│  │                                                         │   │
│  └─────────────────────────────────────────────────────────┘   │
│                                                                 │
│  ┌─────────────────────────────────────────────────────────┐   │
│  │                                                         │   │
│  │  Gently loosen the skin over the breast meat with      │   │
│  │  your fingers. Spread half the herb butter under the   │   │
│  │  skin directly on the meat. Rub remaining butter all   │   │
│  │  over the outside of the chicken.                      │   │
│  │                                                         │   │
│  └─────────────────────────────────────────────────────────┘   │
│                                                                 │
│  ┌─────────────────────────────────────────────────────────┐   │
│  │  💡 Be gentle - you don't want to tear the skin.       │   │
│  └─────────────────────────────────────────────────────────┘   │
│                                                                 │
│  ┌─────────────────────────────────────────────────────────┐   │
│  │                     TIMER                               │   │
│  │                                                         │   │
│  │                     05:00                               │   │
│  │                                                         │   │
│  │        [−1m]  [−10s]    [+10s]  [+1m]                   │   │
│  │                                                         │   │
│  │              [ ▶ START TIMER ]                          │   │
│  └─────────────────────────────────────────────────────────┘   │
│                                                                 │
│  ┌─────────────────────────────────────────────────────────┐   │
│  │  🌡️ Final temp: 165°F at thickest part of thigh        │   │
│  └─────────────────────────────────────────────────────────┘   │
│                                                                 │
└─────────────────────────────────────────────────────────────────┘
```

#### 6.2 Step Navigation Rules

| Rule | Behavior |
|------|----------|
| Linear progression | Next step only after current viewed |
| Back navigation | Always allowed |
| Skip prevention | No "jump to step X" |
| Timer warning | Alert if navigating with active timer |
| Completion | Final step shows "Done" action |

---

### 7. AI Visual Generation

#### 7.1 Visual Prompt Structure

Each step contains a `visual_prompt` field:

```json
{
  "title": "Cream Butter and Sugar",
  "instruction": "Beat softened butter with sugars until light and fluffy, about 3 minutes.",
  "visual_prompt": "A stand mixer bowl viewed from above containing pale yellow, fluffy butter-sugar mixture. Texture is light and airy with visible air pockets throughout. Volume has increased noticeably from starting ingredients. No visible sugar granules. Mixture holds soft peaks on the paddle attachment. Bowl sides are clean. Kitchen lighting, realistic photo style."
}
```

#### 7.2 Generation Trigger

| Trigger | Behavior |
|---------|----------|
| Step load | Check cache for existing image |
| Cache miss | Generate on-demand |
| User request | "Show me what this looks like" via Chef Ollama |
| Regenerate | User can request new image if first doesn't match their setup |

#### 7.3 Image Caching

```
/cache
  /images
    /{recipe_id}
      /{step_index}_v{version}.webp
```

---

### 8. ChefIQ Probes

Up to four ChefIQ wireless probes, read over Bluetooth by the kitchen server (`server/`) on the user's computer. The probes broadcast their readings openly.

Where that doesn't reach, the server can read them through the Smart Hub instead (`hub.mjs`), by way of ChefIQ's cloud and the user's ChefIQ account. `npm run hub` signs in, in the terminal on that computer: the password never passes through the app or the home network, and is not saved. A probe heard directly takes precedence. The hub is asked every 5 seconds while the app is open somewhere, less often otherwise. The hub goes on repeating the last reading of a probe it can't hear, so a reading only counts if its time is new, and not if the values have stayed exactly the same for 2 minutes. This interface is unofficial.

#### 8.1 Plan

`probePlanner.ts` finds the foods, targets and steps in a recipe and hands out the probes by priority: each main food first, then second spots, and extra pieces. An unused probe is preferred, and a probe still in unfinished food is never given another job. The probes stop at 212°F (100°C), so frying oil and sugar work only get a note. Targets come from the recipe, or from a food table when the recipe names none. The plan warns when a target is below the USDA minimum for the food. The user can change every assignment per recipe.

#### 8.2 Watching

`probeAnalysis.ts` turns the readings into a phase (waiting, working, close, ready, over, resting), a time estimate, and warnings: lost contact, low battery, probe not in the food, oven too hot or cool, stall, fell short while resting. Reaching a target takes two readings in a row. If the food then drops well below it while still in the heat (a moved probe, the next batch), the watch starts over and the alarm can ring again.

#### 8.3 Alarms

`CookWatchContext.tsx` sits above the screens, so alarms ring wherever the user is in the app. Each alarm rings until stopped. Progress is kept in local storage and survives a reload on any screen. `CookingBar.tsx` does the same for step timers, and shows the way back to the cooking screen. Starting another recipe asks first while something is still cooking.

---

### 9. Kitchen Scale

There is no support for a real scale yet, only a pretend one to find out whether a scale helps or gets in the way. The kitchen server holds one weight (`scale.mjs`) and streams it to every device; a real scale would call `update(grams)`.

#### 9.1 What is asked for

`ingredientWeights.ts` converts cups and spoons to grams with standard values, and leaves out what a kitchen scale is no help with: under 15 g, over 5 kg, counted items, ranges. Only ingredients that would spoil the dish are asked for: flour, sugar and cocoa in baking, and the liquid in yeast dough. This is judged by their share of the recipe, so scaling doesn't change it. Any other weight can be checked by tapping it.

#### 9.2 Following along without taps

`weighing.ts` is a pure reducer over the readings. A weight that lands at once on an empty scale is a bowl, a slowly rising one is food. An ingredient is ticked when its weight has been steady within 2% for 1.2 seconds, or within 5% for 5 seconds, and the next one counts from there. Taking the bowl off keeps what was poured: the same bowl coming back goes on where it was, an emptied or new one adds to it. Too much is never ticked by itself. It is recorded only if the cook moves on, and then warned about before cooking starts.

---

## User Interface Specifications

### Navigation Flow

```
[App Launch]
     │
     ▼
[Cookbook Library] ──────────────────────────────────┐
     │                                               │
     ▼                                               │
[Cookbook View] ─── [Add Recipe] ─── [Import]        │
     │                                               │
     ▼                                               │
[Recipe Detail] ─── [Edit Recipe]                    │
     │                                               │
     ▼                                               │
[Grocery Checklist] ─── [Missing Item] ─── [Chef Ollama]
     │                                               │
     ▼ (100% checked)                                │
     │                                               │
[Step Executor] ◀───────────────────────────────────┘
     │
     ├─── [Timer]
     │
     ├─── [Chef Ollama] ─── [Substitution]
     │                  ─── [Error Recovery]
     │                  ─── [Recipe Modification]
     │
     ▼
[Completion] ─── [Rate & Note] ─── [Cookbook Library]
```

### Responsive Breakpoints

| Breakpoint | Target | Layout |
|------------|--------|--------|
| < 900px | Phone, tablet portrait | Single column: instruction, probes, timers, tips |
| ≥ 900px | Tablet landscape, PC | Two columns: instruction and tips beside probes and timers |

Any touch screen gets controls of at least 44px and 16px input text, whatever its width.

---

## Technical Requirements

### Dependencies

| Package | Purpose |
|---------|---------|
| React 18+ | UI framework |
| IndexedDB (Dexie.js) | Local database |
| Ollama.js | LLM communication |
| Howler.js | Timer audio alerts |
| date-fns | Time formatting |
| uuid | ID generation |

### API Endpoints (if using remote Ollama)

| Endpoint | Method | Purpose |
|----------|--------|---------|
| `/api/v1/chat` | POST | Chef Ollama conversation |
| `/api/v1/generate-image` | POST | Step visualization |
| `/api/v1/parse-recipe` | POST | Import recipe from text/URL |

### Performance Targets

| Metric | Target |
|--------|--------|
| Initial load | < 2s |
| Step navigation | < 100ms |
| Chef Ollama response | < 5s (local), < 10s (remote) |
| Image generation | < 15s |
| Offline support | Full functionality except AI features |

---

## Data Privacy

| Data Type | Storage | Transmission |
|-----------|---------|--------------|
| Recipes | Local only (default) | Optional sync |
| Cook history | Local only | Never transmitted |
| Chat logs | Local only | Sent to Ollama only |
| Images | Cached locally | Generated locally or user-configured endpoint |

---

## Future Considerations

### Phase 2+

- Voice control ("Hey Chef, what's next?")
- Smart display integration (show current step on kitchen screen)
- Meal planning (weekly cookbook scheduling)
- Inventory tracking (automatic grocery list based on pantry state)
- Social sharing (share cookbook with family)
- Nutritional calculation
- Cost estimation

---

## Revision History

| Version | Date | Changes |
|---------|------|---------|
| 1.0 | 2025-01-14 | Initial specification |

---

*Spec authored for Recipe Runner — Process execution for humans who read recipes bottom-to-top.*
