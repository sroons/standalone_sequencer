# Standalone Sequencer

Cross-platform Electron sequencer with 6 tracks:

- Tracks 1-4: CV, Gate, Control 1, Control 2
- Tracks 5-6: Gate, Control 1, Control 2

## Requirements

- Node.js 20+
- npm

## Commands

- `npm install` - install dependencies
- `npm run dev` - run Electron app in development
- `npm run typecheck` - run TypeScript checks
- `npm run lint` - run ESLint
- `npm run test` - run unit tests
- `npm run test:single -- src/core/__tests__/randomization.test.ts` - run one test file
- `npm run build` - production build (renderer + Electron main/preload)
- `npm run dist` - package distributables with electron-builder

## Implemented features

- 6-track sequencer model with per-track length up to 64 steps
- Per-output MIDI CC mapping (including gate)
- Control signal polarity (unipolar / bipolar) per control lane
- Melodic scales:
  - major, minor, pentatonic major, pentatonic minor
  - ionian, dorian, phrygian, lydian, mixolydian, aeolian, locrian
  - chromatic, quartertone
- Quartertone adjacency constraint: max 4 quartertones between adjacent steps
- Rhythm track randomization:
  - random step placement
  - random gate width
  - random control values
  - per-track time signatures
- Global clock + per-track subdivisions
- Glide rule enforcement (no adjacent glide steps)
- Ratcheting with per-track percentage target
- Per-step probability and skip
- Per-track swing
- Random seed control
- Panic button (all notes off / controller reset)
- Snapshot A/B capture and morphing
- Track link groups for synchronized edits across matching tracks
- Local storage save/load plus file-based save/load in Electron
