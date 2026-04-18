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
});
