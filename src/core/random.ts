import {
  MAX_STEPS,
  type AppState,
  type Polarity,
  type Step,
  type Subdivision,
  type Track
} from "./types";
import { generateScaleValues, isQuartertoneScale } from "./scales";
import { clamp, clampInt, roundToHalf } from "./utils";
import { sanitizeTrack } from "./validation";

const DEFAULT_MELODIC_ACTIVITY = 0.3;
const RHYTHM_BEAT1_BOOST = 2.6;
const RHYTHM_BEAT3_BOOST = 1.9;

const mulberry32 = (seed: number) => {
  let state = seed >>> 0;
  return () => {
    state += 0x6d2b79f5;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

const normalizeSeed = (seed: number): number => {
  if (!Number.isFinite(seed)) {
    return 0;
  }

  return Math.floor(Math.abs(seed)) % 2147483647;
};

const randomControlValue = (rand: () => number, polarity: Polarity): number =>
  polarity === "bipolar" ? rand() * 2 - 1 : rand();

const randomProbability = (
  rand: () => number,
  floor: number
): number => clamp(floor + rand() * (1 - floor), 0, 1);

const randomGateStrength = (rand: () => number): number =>
  clamp(0.25 + rand() * 0.75, 0, 1);

const makeDefaultStep = (): Step => ({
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

const generateQuartertoneWalk = (
  length: number,
  min: number,
  max: number,
  rand: () => number
): number[] => {
  const values: number[] = [];
  const start = roundToHalf(min + rand() * (max - min));
  values.push(clamp(start, min, max));

  while (values.length < length) {
    const previous = values[values.length - 1];
    const deltaQuartertones = Math.floor(rand() * 9) - 4;
    const next = roundToHalf(
      clamp(previous + deltaQuartertones * 0.5, min, max)
    );
    values.push(next);
  }

  return values;
};

const applyGlideConstraint = (
  steps: Step[],
  length: number,
  glideChance: number,
  rand: () => number
): void => {
  for (let i = 0; i < length; i += 1) {
    if (i > 0 && steps[i - 1].glide) {
      steps[i].glide = false;
      continue;
    }
    steps[i].glide = rand() < glideChance;
  }
};

const applyRatchets = (
  steps: Step[],
  length: number,
  percentage: number,
  min: number,
  max: number,
  rand: () => number
): void => {
  const activeIndices: number[] = [];
  for (let i = 0; i < length; i += 1) {
    if (steps[i].active && !steps[i].skip) {
      activeIndices.push(i);
    }
  }

  if (activeIndices.length === 0) {
    return;
  }

  const targetCount = clampInt(
    (activeIndices.length * percentage) / 100,
    0,
    activeIndices.length
  );
  if (targetCount === 0) {
    return;
  }

  const spacing = length / targetCount;
  const indices = new Set<number>();

  for (let i = 0; i < targetCount; i += 1) {
    const center = (i + 0.5) * spacing;
    const jitter = (rand() - 0.5) * Math.max(1, spacing * 0.8);
    const desired = ((Math.round(center + jitter) % length) + length) % length;
    const sortedCandidates = activeIndices
      .slice()
      .sort((a, b) => Math.abs(a - desired) - Math.abs(b - desired));
    const unusedCandidate = sortedCandidates.find((candidate) => !indices.has(candidate));
    indices.add(unusedCandidate ?? sortedCandidates[0]);
  }

  indices.forEach((index) => {
    const count = min + Math.floor(rand() * (max - min + 1));
    steps[index].ratchetCount = Math.max(2, count);
  });
};

const subdivisionToBeats = (subdivision: Subdivision): number => {
  switch (subdivision) {
    case "1/1":
      return 4;
    case "1/2":
      return 2;
    case "1/4":
      return 1;
    case "1/8":
      return 0.5;
    case "1/16":
      return 0.25;
    case "1/8T":
      return 1 / 3;
    case "1/16T":
      return 1 / 6;
    default:
      return 0.25;
  }
};

const rhythmStepActivationChance = (track: Extract<Track, { type: "rhythm" }>, stepIndex: number): number => {
  const baseChance = clamp(track.density, 0, 1);
  const beatsPerStep = subdivisionToBeats(track.subdivision);
  if (beatsPerStep <= 0) {
    return baseChance;
  }

  const stepsPerBeat = 1 / beatsPerStep;
  const stepsPerMeasure = track.timeSignature.numerator * stepsPerBeat;
  if (!Number.isFinite(stepsPerMeasure) || stepsPerMeasure <= 0) {
    return baseChance;
  }

  const stepInMeasure = stepIndex % stepsPerMeasure;
  const beatFloat = stepInMeasure / stepsPerBeat;
  const nearestBeat = Math.round(beatFloat);
  const isBeatOnset = Math.abs(beatFloat - nearestBeat) < 1e-6;
  if (!isBeatOnset) {
    return baseChance;
  }

  const beatNumber = nearestBeat + 1;
  if (beatNumber === 1) {
    return clamp(baseChance * RHYTHM_BEAT1_BOOST, 0, 0.98);
  }

  if (beatNumber === 3 && track.timeSignature.numerator >= 3) {
    return clamp(baseChance * RHYTHM_BEAT3_BOOST, 0, 0.98);
  }

  return baseChance;
};

const applyTrack5OddMeterDefault = (
  steps: Step[],
  length: number,
  beatsPerMeasure: number
): void => {
  const measureBeats = clampInt(beatsPerMeasure, 1, MAX_STEPS);
  if (measureBeats <= 0) {
    return;
  }

  for (let i = 0; i < length; i += 1) {
    const beatIndex = i % measureBeats;
    const isActive =
      measureBeats <= 2 ? beatIndex === 0 : beatIndex < measureBeats - 2 && beatIndex % 2 === 0;
    steps[i].active = isActive;
    steps[i].skip = false;
    if (isActive) {
      steps[i].probability = 1;
    }
  }
};

const randomRatchetCount = (track: Track, rand: () => number): number => {
  const shouldRatchet = rand() < clamp(track.ratchetPercentage / 100, 0, 1);
  if (!shouldRatchet) {
    return 1;
  }

  const minRatchet = Math.max(2, Math.min(track.ratchetMin, track.ratchetMax));
  const maxRatchet = Math.max(minRatchet, Math.max(track.ratchetMin, track.ratchetMax));
  return minRatchet + Math.floor(rand() * (maxRatchet - minRatchet + 1));
};

const randomMelodicCvForStep = (
  track: Extract<Track, { type: "melodic" }>,
  stepIndex: number,
  rand: () => number
): number => {
  const rangeMin = track.cvRange.min;
  const rangeMax = track.cvRange.max;
  const scaleValues = generateScaleValues(rangeMin, rangeMax, track.scale);
  if (scaleValues.length === 0) {
    return 60;
  }

  if (!isQuartertoneScale(track.scale)) {
    return scaleValues[Math.floor(rand() * scaleValues.length)];
  }

  let candidates = scaleValues;
  const previous = track.steps[stepIndex - 1];
  const next = track.steps[stepIndex + 1];

  if (previous) {
    candidates = candidates.filter((value) => Math.abs(value - previous.cv) <= 2);
  }

  if (next) {
    candidates = candidates.filter((value) => Math.abs(value - next.cv) <= 2);
  }

  if (candidates.length === 0) {
    if (previous) {
      const low = clamp(roundToHalf(previous.cv - 2), rangeMin, rangeMax);
      const high = clamp(roundToHalf(previous.cv + 2), rangeMin, rangeMax);
      let fallback = generateScaleValues(low, high, "quartertone");
      if (next) {
        fallback = fallback.filter((value) => Math.abs(value - next.cv) <= 2);
      }
      if (fallback.length > 0) {
        return fallback[Math.floor(rand() * fallback.length)];
      }
    }

    return scaleValues[Math.floor(rand() * scaleValues.length)];
  }

  return candidates[Math.floor(rand() * candidates.length)];
};

export const randomizeStepForTrack = (
  inputTrack: Track,
  stepIndex: number,
  seed: number
): Step => {
  const track = sanitizeTrack(inputTrack);
  const rand = mulberry32(normalizeSeed(seed));
  const index = clampInt(stepIndex, 0, Math.max(0, track.length - 1));
  const previous = track.steps[index - 1];
  const next = track.steps[index + 1];
  const glide =
    !previous?.glide && !next?.glide && rand() < clamp(track.glideChance, 0, 1);

  const step: Step = {
    active: true,
    gateWidth:
      track.type === "melodic"
        ? clamp(0.25 + rand() * 0.7, 0.05, 1)
        : clamp(0.08 + rand() * 0.9, 0.05, 1),
    gateStrength: randomGateStrength(rand),
    cv: track.type === "melodic" ? randomMelodicCvForStep(track, index, rand) : 0,
    control1: randomControlValue(rand, track.controlPolarities.control1),
    control2: randomControlValue(rand, track.controlPolarities.control2),
    glide,
    ratchetCount: randomRatchetCount(track, rand),
    probability: randomProbability(rand, track.probabilityFloor),
    skip: false
  };

  return step;
};

export const randomizeTrack = (inputTrack: Track, seed: number): Track => {
  const track = sanitizeTrack(inputTrack);
  const rand = mulberry32(normalizeSeed(seed));
  const steps = Array.from({ length: MAX_STEPS }, makeDefaultStep);

  if (track.type === "melodic") {
    const rangeMin = track.cvRange.min;
    const rangeMax = track.cvRange.max;
    const scaleValues = generateScaleValues(rangeMin, rangeMax, track.scale);
    const quartertoneValues = isQuartertoneScale(track.scale)
      ? generateQuartertoneWalk(track.length, rangeMin, rangeMax, rand)
      : [];

    for (let i = 0; i < track.length; i += 1) {
      const cv = isQuartertoneScale(track.scale)
        ? quartertoneValues[i]
        : scaleValues[Math.floor(rand() * Math.max(1, scaleValues.length))] ?? 60;
      const active = rand() < DEFAULT_MELODIC_ACTIVITY;

      steps[i] = {
        active,
        gateWidth: clamp(0.25 + rand() * 0.7, 0.05, 1),
        gateStrength: active ? randomGateStrength(rand) : 1,
        cv,
        control1: randomControlValue(rand, track.controlPolarities.control1),
        control2: randomControlValue(rand, track.controlPolarities.control2),
        glide: false,
        ratchetCount: 1,
        probability: randomProbability(rand, track.probabilityFloor),
        skip: rand() < track.stepSkipChance
      };
    }

    if (!steps.slice(0, track.length).some((step) => step.active)) {
      steps[0].active = true;
    }
  } else {
    for (let i = 0; i < track.length; i += 1) {
      const active = rand() < rhythmStepActivationChance(track, i);
      steps[i] = {
        active,
        gateWidth: clamp(0.08 + rand() * 0.9, 0.05, 1),
        gateStrength: active ? randomGateStrength(rand) : 1,
        cv: 0,
        control1: randomControlValue(rand, track.controlPolarities.control1),
        control2: randomControlValue(rand, track.controlPolarities.control2),
        glide: false,
        ratchetCount: 1,
        probability: randomProbability(rand, track.probabilityFloor),
        skip: rand() < track.stepSkipChance
      };
    }

    if (track.id === 5 && track.timeSignature.numerator % 2 === 1) {
      applyTrack5OddMeterDefault(steps, track.length, track.timeSignature.numerator);
    }
  }

  applyGlideConstraint(steps, track.length, track.glideChance, rand);
  applyRatchets(
    steps,
    track.length,
    track.ratchetPercentage,
    track.ratchetMin,
    track.ratchetMax,
    rand
  );

  return sanitizeTrack({
    ...track,
    steps
  });
};

export const randomizeAppStateTracks = (state: AppState): AppState => ({
  ...state,
  tracks: state.tracks.map((track, index) =>
    randomizeTrack(track, state.randomSeed + index * 97 + track.seed)
  )
});
