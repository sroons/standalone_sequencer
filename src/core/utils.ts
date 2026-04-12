export const clamp = (value: number, min: number, max: number): number =>
  Math.min(Math.max(value, min), max);

export const clampInt = (value: number, min: number, max: number): number =>
  Math.round(clamp(value, min, max));

export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

export const roundToHalf = (value: number): number => Math.round(value * 2) / 2;

export const deepClone = <T>(value: T): T => {
  if (typeof structuredClone === "function") {
    return structuredClone(value);
  }

  return JSON.parse(JSON.stringify(value)) as T;
};

export const isFiniteNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);

