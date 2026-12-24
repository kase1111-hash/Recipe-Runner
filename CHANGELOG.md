# Changelog

All notable changes to Recipe Runner will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added
- ChefIQ probes (up to four): a plan for each recipe, live temperatures and time left while cooking, alarms, and results in the cook history
- ChefIQ probes that the computer can't hear over Bluetooth can be read through the Smart Hub, with a ChefIQ account (`npm run hub`)
- A pretend kitchen scale, to find out whether a real one is worth having (Settings → Probes & Scale): the weight stays in view while prepping and cooking, and it only asks for the ingredients that would spoil the dish
- 13 more recipes in the Classic American Cooking cookbook, from prime rib and glazed ham to pancakes and apple pie. They are added once to libraries that still have this cookbook
- One library on every device at home: recipes, cook history, bookshelves and the shopping list sync by themselves
- Edit and delete saved recipes and cookbooks. Editing changes only what you touched, also when another device changed the same recipe
- Kitchen server (`npm start`, used by `run.bat` and `run.sh`): opens the app on any phone, tablet or PC at home, with a QR code
- Layouts for phones, tablets and PCs, 44px touch targets, home screen icon, and a screen that stays on while cooking
- Temperatures, difficulty and optional ingredients can be changed in the recipe editor
- Chef Ollama can add its advice to a recipe's notes or save it as a new version
- A recipe's notes are shown on its page
- Import from a recipe's web address, without AI for most sites
- Chef Ollama works from phones and knows the live probe temperatures
- A reload during a cook returns to the same step with its timers
- Step timers and probe alarms ring on every screen, with a bar that leads back to the cooking screen
- Recipe labels and cookbook organization features
- Meal planning functionality
- Inventory management system
- Side dish suggestions
- Recipe scaling capabilities
- Dietary adaptation services
- Cost estimation features
- Nutrition tracking
- Export and sharing functionality

### Fixed
- The recipe editor's Ingredients and Steps tabs ran off the screen on phones
- A scaled recipe stays scaled when the page is reloaded during a cook
- The sample recipes no longer come back after they were deleted
- Share links and QR codes made on the computer now open on other devices
- Each step and screen starts at its top
- Fractions in cooking times ("1 1/2 hours") are read correctly
- The "vibrate" alert also sounds on computers and tablets, which have nothing to vibrate
- Image generation now uses placeholder mode as default
- TypeScript compilation errors causing blank page resolved

## [0.1.0] - 2026-01-XX

### Added
- Initial release of Recipe Runner
- Single-step recipe execution interface
- Grocery checklist with completion gate
- Recipe selection with metadata display
- Step-by-step cooking mode with:
  - One step per screen display
  - Time estimates with active/passive indicators
  - Optional tips display
  - Temperature cards for food safety
  - Linear navigation (previous/next)
  - Progress indicator
- Dark mode support
- Keyboard shortcuts for navigation
- Multi-cookbook architecture (Cookbooks, Bookshelves)
- IndexedDB persistence with Dexie.js
- Sample cookbook with example recipes
- PDF import capability
- OCR support via Tesseract.js
- Chef Ollama AI assistant integration (requires local Ollama)
- AI-powered recipe parsing
- Visual generation service for step images (requires Stable Diffusion)

### Technical
- React 19 with functional components and hooks
- TypeScript for type safety
- Vite for fast development and builds
- Comprehensive type system for recipes, cookbooks, and sessions
