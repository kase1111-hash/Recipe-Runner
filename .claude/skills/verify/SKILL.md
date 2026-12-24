---
name: verify
description: Build, launch, and drive Recipe Runner to verify changes end-to-end in a real browser.
---

# Verifying Recipe Runner

React 19 + Vite SPA, IndexedDB (Dexie) persistence, plus a small Node server (`server/`) for the home network and ChefIQ probes. The surface is the browser at http://localhost:5173.

## Launch

```bash
npm install
RECIPE_RUNNER_DATA=<scratch folder> RECIPE_RUNNER_PROBES=demo npm run dev &   # Vite dev server on :5173 with 2 simulated probes, ready in ~2s
```

**Always set `RECIPE_RUNNER_DATA`** to a scratch folder: otherwise test recipes end up in the user's real library (`data/library.json`) and on all their devices.

Without `RECIPE_RUNNER_PROBES` it looks for real probes over Bluetooth; `demo=4` gives four, `off` none.
Check the server people actually run too: `npm run build && RECIPE_RUNNER_DATA=<scratch folder> node server/index.mjs --demo`.

`npm run build` runs eslint + tsc + vite build in one script — a lint error fails the build.

## Drive (headless Chromium + Playwright)

Playwright is not a project dependency — install it in the scratchpad, not the repo.
The pre-installed browser lives at `/opt/pw-browsers/chromium-1194/chrome-linux/chrome`
(the bare `/opt/pw-browsers/chromium` path is a directory of marker files, not the binary):

```js
const browser = await chromium.launch({
  executablePath: '/opt/pw-browsers/chromium-1194/chrome-linux/chrome',
});
```

## Flows worth driving

- **Library** (`/`): seeded "Classic American Cooking" cookbook appears after first load (IndexedDB seed).
- **Global search**: `input[aria-label="Search all recipes"]` on the library; results are buttons in a dropdown.
- **Cooking flow**: recipe detail → "Start Cooking" → grocery checklist (`/groceries`) — check every ingredient (`getByRole('checkbox')`, labelled with amount + item; optional ingredients don't block) → "Start Cooking →" → mise en place (`/prep`) → "✓ Start Cooking!" or "Skip to Cooking" → step executor (`/cooking`). ArrowLeft/ArrowRight navigate steps.
- **Timers**: a started timer keeps running as a compact "Step N · Title" row after moving to another step and still rings. Use `page.clock.install()` + `page.clock.runFor(ms)` to fast-forward; the countdown is deadline-based, so the fake clock drives it. The alarm is `/timer-alert.wav` (must be served as `audio/wav`).
- **Probes**: "Probe plan" on the recipe page → "Get your probes ready" in prep → step 6 of the roast chicken asks for each probe ("Probe 1 is in") → live cards, then an `alertdialog` rings per probe → results on the completion screen. The simulated cook restarts at the first "is in" tap and takes about 6 minutes.
- **Probes through the hub**: `server/hub.test.mjs` covers it with a fake cloud. Never sign in to a real ChefIQ account to test, and never commit the key from ChefIQ's app.
- **Kitchen scale**: demo mode has a pretend one, otherwise Settings → Probes & Scale. In prep or cooking of a baking recipe: "Bowl on" → hold "Hold to pour" (`mouse.down`/`up`) → at the right weight it ticks by itself after about 2 s and asks for the next ingredient. Pour too much and press "Keep": a warning above the start button. Two contexts show the same weight.
- **Leaving mid-cook**: Exit with a probe in → a "Cooking now" bar shows on every screen, survives a reload there, and alarms and timers still ring. "Start Cooking" and "Stop cooking" ask first (`window.confirm`, so handle Playwright's `dialog` event).
- **Syncing**: use separate browser contexts as devices. A change on one shows on the others' open screens within a second. Stop the server, change something, start it again: the devices catch up by themselves (Settings → General shows the status).
- **Screen sizes**: check 320, 390, 820 and 1440 px wide, with `hasTouch`/`isMobile` for the first three. Nothing may be wider than the screen. Include every tab of the recipe editor.
- **Reload mid-cook**: `/cooking` comes back at the same step with timers and probes. Opened cold without a session it goes to the recipe page.
- **Resume**: Exit (or browser Back) from cooking and re-entering through groceries → prep resumes at the same step with grocery checks kept.
- **New cookbook**: "+ New Cookbook" on the library opens a dialog (Name/Description/Category/Author) and opens the created cookbook.
- **Manual recipe**: cookbook → "+ Import Recipe" → "✍️ Enter Manually" opens the editor without Ollama.
- **Edit and delete**: ✏️ Edit and 🗑️ Delete at the top of a recipe and of a cookbook. Delete asks first (`window.confirm`), and so does leaving the editor with changes (Cancel, browser Back). Another device that has the deleted page open goes back with a notice; one that is cooking the recipe carries on, also after a reload.
- **Share links**: Share → Copy Link gives `/shared#<payload>` (recipe packed into the fragment). Open it in a fresh browser context to verify the recipient side ("Save to my cookbook").
- **Shopping list**: "Add to Shopping List" on recipe detail; "🛒 Shopping" button on library header; view at `/shopping`.
- **Dark mode**: theme toggle in library header; assert computed colors, not just classes — the bug class here is hardcoded hex slipping past CSS variables.

## Gotchas

- IndexedDB persists per browser context, and a fresh one fills itself from the server. For a clean slate use a fresh context and an empty `RECIPE_RUNNER_DATA` folder.
- Escape: closes the shortcut help / topmost dialog first, only blurs a focused text field, and is inert mid-cook and in the editor.
- Chef Ollama isn't running in the sandbox: expect `ERR_CONNECTION_REFUSED` console errors when Chef opens; its offline substitution fallback should still answer.
- Worktrees under `.claude/worktrees/` are picked up by `eslint .` (and so `npm run build`) — lint `src` while they exist.
- Deep links (`/cookbook/<id>/<recipeId>`) must survive reload; cold deep links into `/cooking` without a saved session from the last 24 hours intentionally downgrade to the recipe detail (grocery gate).
