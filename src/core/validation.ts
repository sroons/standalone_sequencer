import { MAX_STEPS, type Track, type Step, type MelodicTrack } from "./types";
import { clamp, clampInt, isFiniteNumber, roundToHalf } from "./utils";
import { isQuartertoneScale } from "./scales";

const sanitizeStep = (step: Step): Step => ({
  active: Boolean(step.active),
  gateWidth: clamp(step.gateWidth, 0.05, 1),
  gateStrength: clamp(isFiniteNumber(step.gateStrength) ? step.gateStrength : 1, 0, 1),
  cv: clamp(step.cv, 0, 127),
  control1: clamp(step.control1, -1, 1),
  control2: clamp(step.control2, -1, 1),
  glide: Boolean(step.glide),
  ratchetCount: clampInt(step.ratchetCount, 1, 8),
  probability: clamp(step.probability, 0, 1),
  skip: Boolean(step.skip)
});

const enforceNoAdjacentGlide = (steps: Step[], length: number): void => {
  for (let i = 1; i < length; i += 1) {
    if (steps[i].glide && steps[i - 1].glide) {
      steps[i].glide = false;
    }
  }
};

const snapLengthToMeasureBeats = (length: number, beatsPerMeasure: number): number => {
  const safeBeatsPerMeasure = clampInt(beatsPerMeasure, 1, MAX_STEPS);
  const maxMeasures = Math.max(1, Math.floor(MAX_STEPS / safeBeatsPerMeasure));
  const minMeasures = safeBeatsPerMeasure % 2 === 1 ? 2 : 1;
  const snappedMeasures = clampInt(
    Math.round(length / safeBeatsPerMeasure),
    Math.min(minMeasures, maxMeasures),
    maxMeasures
  );
  return snappedMeasures * safeBeatsPerMeasure;
};

const enforceRhythmDownbeats = (steps: Step[], length: number, beatsPerMeasure: number): void => {
  const measureBeats = clampInt(beatsPerMeasure, 1, MAX_STEPS);
  for (let i = 0; i < length; i += measureBeats) {
    steps[i].active = true;
    steps[i].skip = false;
    steps[i].probability = 1;
  }
};

const enforceQuartertoneAdjacency = (track: MelodicTrack): void => {
  if (!isQuartertoneScale(track.scale) || track.length <= 1) {
    return;
  }

  const low = Math.min(track.cvRange.min, track.cvRange.max);
  const high = Math.max(track.cvRange.min, track.cvRange.max);
  let previous = roundToHalf(clamp(track.steps[0].cv, low, high));
  track.steps[0].cv = previous;

  for (let i = 1; i < track.length; i += 1) {
    const bounded = clamp(track.steps[i].cv, previous - 2, previous + 2);
    const rounded = roundToHalf(clamp(bounded, low, high));
    track.steps[i].cv = rounded;
    previous = rounded;
  }
};

export const sanitizeTrack = <T extends Track>(inputTrack: T): T => {
  const track = {
    ...inputTrack,
    length: clampInt(inputTrack.length, 1, MAX_STEPS),
    ratchetPercentage: clamp(inputTrack.ratchetPercentage, 0, 100),
    ratchetMin: clampInt(inputTrack.ratchetMin, 1, 8),
    ratchetMax: clampInt(inputTrack.ratchetMax, 1, 8),
    swing: clamp(inputTrack.swing, 0, 0.49),
    seed: clampInt(inputTrack.seed, 0, 2147483647),
    glideChance: clamp(inputTrack.glideChance, 0, 1),
    stepSkipChance: clamp(inputTrack.stepSkipChance, 0, 1),
    probabilityFloor: clamp(inputTrack.probabilityFloor, 0, 1),
    outputs: {
      gate: clampInt(inputTrack.outputs.gate, 0, 127),
      control1: clampInt(inputTrack.outputs.control1, 0, 127),
      control2: clampInt(inputTrack.outputs.control2, 0, 127),
      ...(inputTrack.type === "melodic"
        ? {
            cv: clampInt(inputTrack.outputs.cv ?? 1, 0, 127)
          }
        : {})
    },
    steps: inputTrack.steps.slice(0, MAX_STEPS).map(sanitizeStep)
  } as T;

  while (track.steps.length < MAX_STEPS) {
    track.steps.push({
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
  }

  if (track.ratchetMin > track.ratchetMax) {
    [track.ratchetMin, track.ratchetMax] = [track.ratchetMax, track.ratchetMin];
  }

  if (track.type === "melodic") {
    track.cvRange = {
      min: clamp(track.cvRange.min, 0, 127),
      max: clamp(track.cvRange.max, 0, 127)
    };

    if (track.cvRange.min > track.cvRange.max) {
      [track.cvRange.min, track.cvRange.max] = [track.cvRange.max, track.cvRange.min];
    }
  } else {
    track.timeSignature = {
      numerator: clampInt(track.timeSignature.numerator, 1, 32),
      denominator: clampInt(track.timeSignature.denominator, 1, 32)
    };
    track.density = clamp(track.density, 0, 1);
    track.length = snapLengthToMeasureBeats(track.length, track.timeSignature.numerator);
    enforceRhythmDownbeats(track.steps, track.length, track.timeSignature.numerator);
  }

  enforceNoAdjacentGlide(track.steps, track.length);
  if (track.type === "melodic") {
    enforceQuartertoneAdjacency(track);
  }

  return track;
};
