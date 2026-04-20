# Copilot Instructions

## Build, test, and lint commands

- Install deps: `npm install`
- Run app in development (Electron + renderer): `npm run dev`
- Typecheck: `npm run typecheck`
- Lint: `npm run lint`
- Tests (full): `npm run test`
- Single test file: `npm run test:single -- src/core/__tests__/randomization.test.ts`
- Production build: `npm run build`
- Packaged distributables: `npm run dist`

## High-level architecture

- **Electron shell** (`electron/main.ts`, `electron/preload.ts`)
  - Main process enables Web MIDI permissions and handles save/load dialogs through IPC.
  - Preload exposes a minimal `window.electronAPI` bridge for file-based project persistence.

- **Renderer app** (`src/App.tsx`)
  - Manages full sequencer state, track editing UI, transport controls, randomization actions, snapshots/morphing, and MIDI output selection.
  - Instantiates `SequencerEngine` and routes scheduled MIDI messages through `MidiRouter`.

- **Shared sequencer core** (`src/core/*`)
  - `types.ts`: canonical domain model for tracks, steps, scales, clock, snapshots.
  - `random.ts`: constrained randomization engine (scale-aware CV generation, quartertone adjacency cap, ratchet density, glide constraints, rhythm placement randomization).
  - `sequencer.ts`: clock-driven scheduler with per-track subdivisions, ratchets, probability/skip, gate width handling, and CC event generation.
  - `mapping.ts`: control/CV/gate mapping into MIDI CC value space.
  - `validation.ts`: hard constraints and sanitization (CC ranges, length limits, no adjacent glide).
  - `state.ts`: defaults, snapshot capture/morph, app-state bootstrap/sanitize.

## Key conventions

- **Tracks 1-4 are melodic, tracks 5-6 are rhythm**. Keep this split intact when adding features.
- **Every output lane is CC-addressable**, including gate (gate uses CC 127/0 on/off behavior).
- **Never allow adjacent glide-enabled steps**; enforce through generation and sanitization.
- **Quartertone mode rule is strict**: adjacent melodic steps must differ by at most 4 quartertones (2 semitones).
- **Always sanitize after structural track edits** (use `sanitizeTrack` / `sanitizeAppState`) so UI edits and file imports cannot bypass constraints.
- **Track linking only propagates edits to same-type tracks** sharing `linkedGroup`.
- **Randomization should be seed-driven** (global `randomSeed` + per-track `seed`) to keep reproducible results.

## System configuration execution rules

- If a task requires **macOS system configuration**, perform the configuration directly instead of only describing steps.
- If a task requires **Raspberry Pi system configuration**, perform it via **SSH** (not RealVNC/manual-only guidance), unless SSH access is unavailable.
- If credentials, confirmations, or elevated approvals are required, ask for them and continue once provided.
