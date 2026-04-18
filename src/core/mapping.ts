import type { Polarity } from "./types";
import { clamp, roundToHalf } from "./utils";

export const mapControlToMidi = (value: number, polarity: Polarity): number => {
  const normalized =
    polarity === "bipolar"
      ? clamp((value + 1) / 2, 0, 1)
      : clamp(value, 0, 1);
  return Math.round(normalized * 127);
};

export const mapCvToMidi = (value: number): number =>
  Math.round(clamp(roundToHalf(value), 0, 127));

export const mapGateToMidi = (open: boolean, strength = 1): number =>
  open ? Math.round(clamp(strength, 0, 1) * 127) : 0;
