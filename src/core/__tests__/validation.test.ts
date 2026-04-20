import { describe, expect, it } from "vitest";
import { createDefaultTracks } from "../state";
import { sanitizeTrack } from "../validation";

describe("sanitizeTrack", () => {
  it("enforces max one-step glide runs", () => {
    const track = createDefaultTracks()[0];
    const candidate = {
      ...track,
      steps: track.steps.map((step, index) => ({
        ...step,
        glide: index < 10
      }))
    };
    const sanitized = sanitizeTrack(candidate);

    for (let i = 1; i < sanitized.length; i += 1) {
      expect(sanitized.steps[i].glide && sanitized.steps[i - 1].glide).toBe(false);
    }
  });

  it("clamps out-of-range CC mappings and length", () => {
    const track = createDefaultTracks()[4];
    const candidate = {
      ...track,
      length: 999,
      outputs: {
        ...track.outputs,
        gate: 999,
        control1: -20,
        control2: 300
      },
      steps: track.steps.map((step, index) => ({
        ...step,
        gateStrength: index === 0 ? 99 : step.gateStrength
      }))
    };
    const sanitized = sanitizeTrack(candidate);

    expect(sanitized.length).toBe(64);
    expect(sanitized.outputs.gate).toBe(127);
    expect(sanitized.outputs.control1).toBe(0);
    expect(sanitized.outputs.control2).toBe(127);
    expect(sanitized.steps[0].gateStrength).toBe(1);
  });

  it("keeps rhythm length aligned to measure beats and enforces downbeat gates", () => {
    const track = createDefaultTracks()[5];
    if (track.type !== "rhythm") {
      throw new Error("Expected rhythm track");
    }

    const candidate = {
      ...track,
      length: 18,
      timeSignature: { numerator: 7, denominator: 4 },
      steps: track.steps.map((step) => ({
        ...step,
        active: false,
        skip: true,
        probability: 0.2
      }))
    };
    const sanitized = sanitizeTrack(candidate);

    expect(sanitized.length % 7).toBe(0);
    expect(sanitized.length).toBeGreaterThanOrEqual(14);
    for (let i = 0; i < sanitized.length; i += 7) {
      expect(sanitized.steps[i].active).toBe(true);
      expect(sanitized.steps[i].skip).toBe(false);
      expect(sanitized.steps[i].probability).toBe(1);
    }
  });

  it("enforces at least two measures for odd-meter rhythm lengths", () => {
    const track = createDefaultTracks()[4];
    if (track.type !== "rhythm") {
      throw new Error("Expected rhythm track");
    }

    const sanitized = sanitizeTrack({
      ...track,
      length: 11,
      timeSignature: { numerator: 11, denominator: 4 }
    });

    expect(sanitized.length).toBeGreaterThanOrEqual(22);
    expect(sanitized.length % 11).toBe(0);
  });
});
