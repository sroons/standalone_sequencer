import {
  MAX_STEPS,
  TRACK_COUNT,
  type AppState,
  type GlobalClock,
  type MelodicTrack,
  type RhythmTrack,
  type Snapshot,
  type Step,
  type Track
} from "./types";
import { clamp, clampInt, deepClone, lerp } from "./utils";
import { randomizeTrack } from "./random";
import { sanitizeTrack } from "./validation";

const createDefaultStep = (): Step => ({
  active: false,
  gateWidth: 0.5,
  gateStrength: 1,
  cv: 60,
  control1: 0,
  control2: 0,
  glide: false,
  ratchetCount: 1,
  probability: 1,
  skip: false
});

const makeDefaultSteps = (): Step[] =>
  Array.from({ length: MAX_STEPS }, createDefaultStep);

const defaultGlobalClock: GlobalClock = {
  bpm: 120,
  isRunning: false,
  swing: 0,
  externalClockIn: false,
  externalClockOut: false
};

const makeMelodicTrack = (id: number): MelodicTrack => ({
  id,
  name: `Track ${id}`,
  type: "melodic",
  length: 16,
  subdivision: "1/16",
  ratchetPercentage: 12,
  ratchetMin: 2,
  ratchetMax: 4,
  swing: 0,
  outputs: {
    cv: 10 + (id - 1) * 4,
    gate: 11 + (id - 1) * 4,
    control1: 12 + (id - 1) * 4,
    control2: 13 + (id - 1) * 4
  },
  controlPolarities: {
    control1: "unipolar",
    control2: "bipolar"
  },
  steps: makeDefaultSteps(),
  muted: false,
  linkedGroup: "",
  seed: id * 101,
  scale: "major",
  cvRange: { min: 36, max: 84 },
  glideChance: 0.15,
  stepSkipChance: 0.05,
  probabilityFloor: 0.65
});

const makeRhythmTrack = (id: number): RhythmTrack => ({
  id,
  name: `Track ${id}`,
  type: "rhythm",
  length: 16,
  subdivision: "1/16",
  ratchetPercentage: 20,
  ratchetMin: 2,
  ratchetMax: 6,
  swing: 0,
  outputs: {
    gate: 11 + (id - 1) * 4,
    control1: 12 + (id - 1) * 4,
    control2: 13 + (id - 1) * 4
  },
  controlPolarities: {
    control1: "unipolar",
    control2: "bipolar"
  },
  steps: makeDefaultSteps(),
  muted: false,
  linkedGroup: "",
  seed: id * 101,
  timeSignature: {
    numerator: id === 5 ? 4 : 7,
    denominator: id === 5 ? 4 : 4
  },
  density: 0.24,
  glideChance: 0.1,
  stepSkipChance: 0.08,
  probabilityFloor: 0.5
});

export const createDefaultTracks = (): Track[] => {
  const tracks: Track[] = [];
  for (let id = 1; id <= TRACK_COUNT; id += 1) {
    if (id <= 4) {
      tracks.push(makeMelodicTrack(id));
    } else {
      tracks.push(makeRhythmTrack(id));
    }
  }

  return tracks;
};

export const createInitialState = (seed = Date.now()): AppState => {
  const tracks = createDefaultTracks().map((track, index) =>
    randomizeTrack(track, seed + index * 37)
  );
  return {
    tracks,
    globalClock: { ...defaultGlobalClock },
    selectedOutputId: null,
    randomSeed: seed,
    snapshotA: null,
    snapshotB: null,
    morphAmount: 0
  };
};

export const captureSnapshot = (state: AppState): Snapshot => ({
  tracks: deepClone(state.tracks),
  globalClock: deepClone(state.globalClock)
});

const morphStep = (a: Step, b: Step, amount: number): Step => ({
  active: amount >= 0.5 ? b.active : a.active,
  gateWidth: lerp(a.gateWidth, b.gateWidth, amount),
  gateStrength: lerp(a.gateStrength, b.gateStrength, amount),
  cv: lerp(a.cv, b.cv, amount),
  control1: lerp(a.control1, b.control1, amount),
  control2: lerp(a.control2, b.control2, amount),
  glide: amount >= 0.5 ? b.glide : a.glide,
  ratchetCount: Math.round(lerp(a.ratchetCount, b.ratchetCount, amount)),
  probability: lerp(a.probability, b.probability, amount),
  skip: amount >= 0.5 ? b.skip : a.skip
});

const morphTrack = (a: Track, b: Track, amount: number): Track => {
  const maxStepCount = Math.max(a.steps.length, b.steps.length, MAX_STEPS);
  const steps = Array.from({ length: maxStepCount }, (_, index) =>
    morphStep(
      a.steps[index] ?? createDefaultStep(),
      b.steps[index] ?? createDefaultStep(),
      amount
    )
  );
  if (a.type === "melodic" && b.type === "melodic") {
    return sanitizeTrack({
      ...a,
      length: Math.round(lerp(a.length, b.length, amount)),
      subdivision: amount >= 0.5 ? b.subdivision : a.subdivision,
      ratchetPercentage: lerp(a.ratchetPercentage, b.ratchetPercentage, amount),
      ratchetMin: Math.round(lerp(a.ratchetMin, b.ratchetMin, amount)),
      ratchetMax: Math.round(lerp(a.ratchetMax, b.ratchetMax, amount)),
      swing: lerp(a.swing, b.swing, amount),
      outputs: amount >= 0.5 ? deepClone(b.outputs) : deepClone(a.outputs),
      controlPolarities:
        amount >= 0.5
          ? deepClone(b.controlPolarities)
          : deepClone(a.controlPolarities),
      steps,
      muted: amount >= 0.5 ? b.muted : a.muted,
      linkedGroup: amount >= 0.5 ? b.linkedGroup : a.linkedGroup,
      seed: Math.round(lerp(a.seed, b.seed, amount)),
      glideChance: lerp(a.glideChance, b.glideChance, amount),
      stepSkipChance: lerp(a.stepSkipChance, b.stepSkipChance, amount),
      probabilityFloor: lerp(a.probabilityFloor, b.probabilityFloor, amount),
      scale: amount >= 0.5 ? b.scale : a.scale,
      cvRange: {
        min: lerp(a.cvRange.min, b.cvRange.min, amount),
        max: lerp(a.cvRange.max, b.cvRange.max, amount)
      }
    });
  }

  if (a.type === "rhythm" && b.type === "rhythm") {
    return sanitizeTrack({
      ...a,
      length: Math.round(lerp(a.length, b.length, amount)),
      subdivision: amount >= 0.5 ? b.subdivision : a.subdivision,
      ratchetPercentage: lerp(a.ratchetPercentage, b.ratchetPercentage, amount),
      ratchetMin: Math.round(lerp(a.ratchetMin, b.ratchetMin, amount)),
      ratchetMax: Math.round(lerp(a.ratchetMax, b.ratchetMax, amount)),
      swing: lerp(a.swing, b.swing, amount),
      outputs: amount >= 0.5 ? deepClone(b.outputs) : deepClone(a.outputs),
      controlPolarities:
        amount >= 0.5
          ? deepClone(b.controlPolarities)
          : deepClone(a.controlPolarities),
      steps,
      muted: amount >= 0.5 ? b.muted : a.muted,
      linkedGroup: amount >= 0.5 ? b.linkedGroup : a.linkedGroup,
      seed: Math.round(lerp(a.seed, b.seed, amount)),
      glideChance: lerp(a.glideChance, b.glideChance, amount),
      stepSkipChance: lerp(a.stepSkipChance, b.stepSkipChance, amount),
      probabilityFloor: lerp(a.probabilityFloor, b.probabilityFloor, amount),
      timeSignature:
        amount >= 0.5 ? deepClone(b.timeSignature) : deepClone(a.timeSignature),
      density: lerp(a.density, b.density, amount)
    });
  }

  return sanitizeTrack({
    ...a,
    steps
  });
};

export const morphSnapshots = (
  snapshotA: Snapshot,
  snapshotB: Snapshot,
  amount: number
): Pick<AppState, "tracks" | "globalClock"> => {
  const tracks = snapshotA.tracks.map((trackA, index) =>
    morphTrack(trackA, snapshotB.tracks[index] ?? trackA, amount)
  );
  const globalClock = {
    bpm: lerp(snapshotA.globalClock.bpm, snapshotB.globalClock.bpm, amount),
    isRunning: false,
    swing: lerp(snapshotA.globalClock.swing, snapshotB.globalClock.swing, amount),
    externalClockIn:
      amount >= 0.5
        ? snapshotB.globalClock.externalClockIn
        : snapshotA.globalClock.externalClockIn,
    externalClockOut:
      amount >= 0.5
        ? snapshotB.globalClock.externalClockOut
        : snapshotA.globalClock.externalClockOut
  };

  return { tracks, globalClock };
};

export const sanitizeAppState = (input: AppState): AppState => {
  const fallback = createInitialState();
  return {
    ...fallback,
    ...input,
    randomSeed: clampInt(input.randomSeed ?? fallback.randomSeed, 0, 2147483647),
    selectedOutputId: input.selectedOutputId ?? null,
    globalClock: {
      bpm: clamp(input.globalClock?.bpm ?? fallback.globalClock.bpm, 20, 320),
      isRunning: false,
      swing: clamp(input.globalClock?.swing ?? fallback.globalClock.swing, 0, 0.49),
      externalClockIn: Boolean(
        input.globalClock?.externalClockIn ?? fallback.globalClock.externalClockIn
      ),
      externalClockOut: Boolean(
        input.globalClock?.externalClockOut ?? fallback.globalClock.externalClockOut
      )
    },
    tracks: (input.tracks ?? fallback.tracks).map((track) => sanitizeTrack(track)),
    snapshotA: input.snapshotA
      ? {
          globalClock: {
            ...input.snapshotA.globalClock,
            isRunning: false
          },
          tracks: input.snapshotA.tracks.map((track) => sanitizeTrack(track))
        }
      : null,
    snapshotB: input.snapshotB
      ? {
          globalClock: {
            ...input.snapshotB.globalClock,
            isRunning: false
          },
          tracks: input.snapshotB.tracks.map((track) => sanitizeTrack(track))
        }
      : null,
    morphAmount: clamp(input.morphAmount ?? 0, 0, 1)
  };
};
