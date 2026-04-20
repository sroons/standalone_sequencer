import { describe, expect, it } from "vitest";
import { createDefaultTracks } from "../state";
import { randomizeStepForTrack, randomizeTrack } from "../random";
import { generateScaleValues } from "../scales";
import { sanitizeTrack } from "../validation";

describe("randomizeTrack", () => {
  it("keeps quartertone melodic steps within 4 quartertones of previous step", () => {
    const baseTrack = createDefaultTracks()[0];
    if (baseTrack.type !== "melodic") {
      throw new Error("Expected melodic track");
    }

    const randomized = randomizeTrack(
      {
        ...baseTrack,
        scale: "quartertone",
        length: 64,
        cvRange: { min: 20, max: 90 }
      },
      12345
    );

    for (let i = 1; i < randomized.length; i += 1) {
      const delta = Math.abs(randomized.steps[i].cv - randomized.steps[i - 1].cv);
      expect(delta).toBeLessThanOrEqual(2);
    }
  });

  it("never generates adjacent glide steps", () => {
    const baseTrack = createDefaultTracks()[1];
    const randomized = randomizeTrack({ ...baseTrack, length: 64 }, 98765);

    for (let i = 1; i < randomized.length; i += 1) {
      expect(randomized.steps[i].glide && randomized.steps[i - 1].glide).toBe(false);
    }
  });

  it("applies ratchets close to configured percentage", () => {
    const baseTrack = createDefaultTracks()[4];
    if (baseTrack.type !== "rhythm") {
      throw new Error("Expected rhythm track");
    }
    const randomized = randomizeTrack(
      { ...baseTrack, length: 64, density: 0.8, ratchetPercentage: 25 },
      45678
    );

    const activeCount = randomized.steps
      .slice(0, randomized.length)
      .filter((step) => step.active && !step.skip).length;
    const ratchetedActiveCount = randomized.steps
      .slice(0, randomized.length)
      .filter((step) => step.active && !step.skip && step.ratchetCount > 1).length;
    const ratchetedInactiveCount = randomized.steps
      .slice(0, randomized.length)
      .filter((step) => (!step.active || step.skip) && step.ratchetCount > 1).length;

    expect(activeCount).toBeGreaterThan(20);
    expect(ratchetedActiveCount).toBeGreaterThanOrEqual(8);
    expect(ratchetedActiveCount).toBeLessThanOrEqual(20);
    expect(ratchetedInactiveCount).toBe(0);
  });

  it("reduces default melodic active step count", () => {
    const baseTrack = createDefaultTracks()[0];
    const randomized = randomizeTrack({ ...baseTrack, length: 16 }, 13579);
    const activeCount = randomized.steps
      .slice(0, randomized.length)
      .filter((step) => step.active).length;

    expect(activeCount).toBeLessThanOrEqual(8);
  });

  it("always activates rhythm downbeats and aligns rhythm length to the time signature numerator", () => {
    const baseTrack = createDefaultTracks()[4];
    if (baseTrack.type !== "rhythm") {
      throw new Error("Expected rhythm track");
    }

    const randomized = randomizeTrack(
      {
        ...baseTrack,
        length: 64,
        subdivision: "1/16",
        timeSignature: { numerator: 5, denominator: 4 },
        density: 0.24
      },
      123456
    );

    expect(randomized.length % 5).toBe(0);
    for (let stepIndex = 0; stepIndex < randomized.length; stepIndex += 5) {
      expect(randomized.steps[stepIndex].active).toBe(true);
      expect(randomized.steps[stepIndex].skip).toBe(false);
      expect(randomized.steps[stepIndex].probability).toBe(1);
    }
  });

  it("uses the odd-meter default gate pattern on track 5", () => {
    const baseTrack = createDefaultTracks()[4];
    if (baseTrack.type !== "rhythm") {
      throw new Error("Expected rhythm track");
    }

    const randomizedFiveFour = randomizeTrack(
      {
        ...baseTrack,
        length: 10,
        timeSignature: { numerator: 5, denominator: 4 },
        density: 0.9
      },
      2468
    );
    expect(
      randomizedFiveFour.steps.slice(0, 10).map((step) => step.active)
    ).toEqual([true, false, true, false, false, true, false, true, false, false]);

    const randomizedSevenFour = randomizeTrack(
      {
        ...baseTrack,
        length: 7,
        timeSignature: { numerator: 7, denominator: 4 },
        density: 0.9
      },
      97531
    );
    expect(
      randomizedSevenFour.steps.slice(0, 7).map((step) => step.active)
    ).toEqual([true, false, true, false, true, false, false]);
  });

  it("randomizes gate strength for active steps", () => {
    const baseTrack = createDefaultTracks()[4];
    if (baseTrack.type !== "rhythm") {
      throw new Error("Expected rhythm track");
    }

    const randomized = randomizeTrack(
      {
        ...baseTrack,
        length: 64,
        density: 0.85
      },
      334455
    );

    const activeGateStrengths = randomized.steps
      .slice(0, randomized.length)
      .filter((step) => step.active)
      .map((step) => step.gateStrength);
    const uniqueRoundedGateStrengths = new Set(
      activeGateStrengths.map((value) => value.toFixed(2))
    );

    expect(activeGateStrengths.length).toBeGreaterThan(10);
    expect(activeGateStrengths.every((value) => value >= 0 && value <= 1)).toBe(true);
    expect(uniqueRoundedGateStrengths.size).toBeGreaterThan(1);
  });

  it("randomized enabled step conforms to melodic scale/range and ratchet settings", () => {
    const baseTrack = createDefaultTracks()[0];
    if (baseTrack.type !== "melodic") {
      throw new Error("Expected melodic track");
    }

    const step = randomizeStepForTrack(
      {
        ...baseTrack,
        scale: "dorian",
        cvRange: { min: 42, max: 78 },
        ratchetPercentage: 100,
        ratchetMin: 3,
        ratchetMax: 5
      },
      5,
      112233
    );
    const allowedValues = generateScaleValues(42, 78, "dorian");

    expect(step.active).toBe(true);
    expect(step.cv).toBeGreaterThanOrEqual(42);
    expect(step.cv).toBeLessThanOrEqual(78);
    expect(allowedValues).toContain(step.cv);
    expect(step.ratchetCount).toBeGreaterThanOrEqual(3);
    expect(step.ratchetCount).toBeLessThanOrEqual(5);
  });

  it("randomized quartertone step stays within 4 quartertones of neighboring steps", () => {
    const baseTrack = createDefaultTracks()[0];
    if (baseTrack.type !== "melodic") {
      throw new Error("Expected melodic track");
    }

    const candidate = {
      ...baseTrack,
      scale: "quartertone" as const,
      cvRange: { min: 20, max: 90 },
      steps: baseTrack.steps.map((step) => ({ ...step }))
    };
    candidate.steps[4].cv = 50;
    candidate.steps[6].cv = 51.5;

    const sanitizedCandidate = sanitizeTrack(candidate);
    const step = randomizeStepForTrack(candidate, 5, 778899);
    expect(Math.abs(step.cv - sanitizedCandidate.steps[4].cv)).toBeLessThanOrEqual(2);
    expect(Math.abs(step.cv - sanitizedCandidate.steps[6].cv)).toBeLessThanOrEqual(2);
  });
});
