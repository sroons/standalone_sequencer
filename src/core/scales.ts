import type { ScaleName } from "./types";
import { clamp, roundToHalf } from "./utils";

const SCALE_INTERVALS: Record<Exclude<ScaleName, "quartertone">, number[]> = {
  major: [0, 2, 4, 5, 7, 9, 11],
  minor: [0, 2, 3, 5, 7, 8, 10],
  pentatonicMajor: [0, 2, 4, 7, 9],
  pentatonicMinor: [0, 3, 5, 7, 10],
  ionian: [0, 2, 4, 5, 7, 9, 11],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  phrygian: [0, 1, 3, 5, 7, 8, 10],
  lydian: [0, 2, 4, 6, 7, 9, 11],
  mixolydian: [0, 2, 4, 5, 7, 9, 10],
  aeolian: [0, 2, 3, 5, 7, 8, 10],
  locrian: [0, 1, 3, 5, 6, 8, 10],
  chromatic: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]
};

export const generateScaleValues = (
  min: number,
  max: number,
  scale: ScaleName
): number[] => {
  const low = clamp(min, 0, 127);
  const high = clamp(max, low, 127);

  if (scale === "quartertone") {
    const values: number[] = [];
    for (let value = roundToHalf(low); value <= high + 0.0001; value += 0.5) {
      values.push(roundToHalf(value));
    }
    return values;
  }

  const intervals = SCALE_INTERVALS[scale];
  const result = new Set<number>();
  const lowOctave = Math.floor(low / 12) - 1;
  const highOctave = Math.ceil(high / 12) + 1;

  for (let octave = lowOctave; octave <= highOctave; octave += 1) {
    const root = octave * 12;
    intervals.forEach((interval) => {
      const note = root + interval;
      if (note >= low && note <= high) {
        result.add(note);
      }
    });
  }

  return [...result].sort((a, b) => a - b);
};

export const quantizeToScale = (
  value: number,
  scale: ScaleName,
  min: number,
  max: number
): number => {
  const values = generateScaleValues(min, max, scale);
  if (values.length === 0) {
    return clamp(value, min, max);
  }

  let nearest = values[0];
  let nearestDistance = Math.abs(value - nearest);
  values.forEach((candidate) => {
    const distance = Math.abs(candidate - value);
    if (distance < nearestDistance) {
      nearest = candidate;
      nearestDistance = distance;
    }
  });

  return nearest;
};

export const isQuartertoneScale = (scale: ScaleName): boolean => scale === "quartertone";

