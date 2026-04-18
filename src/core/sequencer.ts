import { mapControlToMidi, mapCvToMidi, mapGateToMidi } from "./mapping";
import { clamp } from "./utils";
import type {
  AppState,
  SequencerMidiMessage,
  SequencerStepEvent,
  SequencerStepEventStatus,
  Subdivision,
  Track
} from "./types";

const LOOKAHEAD_MS = 120;
const TICK_INTERVAL_MS = 20;
const MELODIC_FALLBACK_NOTE = 60;
const RHYTHM_TRACK_NOTES: Record<number, number> = {
  5: 36,
  6: 38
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

const nowMs = (): number =>
  typeof performance !== "undefined" ? performance.now() : Date.now();

interface RuntimeState {
  stepIndex: number;
  nextAtMs: number;
}

export class SequencerEngine {
  private timer: ReturnType<typeof setInterval> | null = null;

  private runtime = new Map<number, RuntimeState>();

  constructor(
    private readonly getState: () => AppState,
    private readonly onMessage: (message: SequencerMidiMessage) => void,
    private readonly onStep?: (event: SequencerStepEvent) => void
  ) {}

  public start(): void {
    if (this.timer) {
      return;
    }

    const startTime = nowMs() + 100;
    const state = this.getState();
    state.tracks.forEach((track) => {
      this.runtime.set(track.id, { stepIndex: 0, nextAtMs: startTime });
    });
    this.timer = setInterval(() => this.tick(), TICK_INTERVAL_MS);
  }

  public stop(): void {
    if (!this.timer) {
      return;
    }

    clearInterval(this.timer);
    this.timer = null;
  }

  public reset(): void {
    const resetTime = nowMs() + 100;
    this.runtime.forEach((runtimeState) => {
      runtimeState.stepIndex = 0;
      runtimeState.nextAtMs = resetTime;
    });
  }

  private tick(): void {
    const state = this.getState();
    const currentTime = nowMs();

    state.tracks.forEach((track) => {
      if (track.length <= 0) {
        return;
      }

      let runtimeState = this.runtime.get(track.id);
      if (!runtimeState) {
        runtimeState = { stepIndex: 0, nextAtMs: currentTime };
        this.runtime.set(track.id, runtimeState);
      }

      const stepDurationMs = this.getStepDurationMs(state, track);
      while (runtimeState.nextAtMs <= currentTime + LOOKAHEAD_MS) {
        this.scheduleTrackStep(
          state,
          track,
          runtimeState.stepIndex % track.length,
          runtimeState.nextAtMs,
          stepDurationMs
        );
        runtimeState.stepIndex = (runtimeState.stepIndex + 1) % track.length;
        runtimeState.nextAtMs += stepDurationMs;
      }
    });
  }

  private getStepDurationMs(state: AppState, track: Track): number {
    const beatSeconds = 60 / Math.max(20, state.globalClock.bpm);
    return subdivisionToBeats(track.subdivision) * beatSeconds * 1000;
  }

  private scheduleTrackStep(
    state: AppState,
    track: Track,
    stepIndex: number,
    atMs: number,
    stepDurationMs: number
  ): void {
    const step = track.steps[stepIndex];
    if (!step) {
      return;
    }

    const cvMidi =
      track.type === "melodic" && track.outputs.cv !== undefined
        ? mapCvToMidi(step.cv)
        : undefined;
    const control1Midi = mapControlToMidi(
      step.control1,
      track.controlPolarities.control1
    );
    const control2Midi = mapControlToMidi(
      step.control2,
      track.controlPolarities.control2
    );
    const gateOnMidi = mapGateToMidi(true, step.gateStrength);

    let status: SequencerStepEventStatus = "output";
    if (track.muted) {
      status = "muted";
    } else if (!step.active) {
      status = "inactive";
    } else if (step.skip) {
      status = "skip";
    } else if (Math.random() > step.probability) {
      status = "probability";
    }

    this.scheduleStepEvent({
      trackId: track.id,
      stepIndex,
      atMs,
      status,
      values: {
        cvCc: track.type === "melodic" ? track.outputs.cv : undefined,
        cvRaw: track.type === "melodic" ? step.cv : undefined,
        cvMidi,
        gateCc: track.outputs.gate,
        gateStrength: step.gateStrength,
        gateMidi: gateOnMidi,
        control1Cc: track.outputs.control1,
        control1Raw: step.control1,
        control1Midi,
        control2Cc: track.outputs.control2,
        control2Raw: step.control2,
        control2Midi,
        gateWidth: step.gateWidth,
        ratchetCount: Math.max(1, step.ratchetCount)
      }
    });

    if (status !== "output") {
      return;
    }

    const swingAmount = clamp(track.swing + state.globalClock.swing, 0, 0.49);
    const swingOffset = stepIndex % 2 === 1 ? stepDurationMs * swingAmount : 0;
    const ratchetCount = Math.max(1, step.ratchetCount);
    const ratchetSlice = stepDurationMs / ratchetCount;
    const noteNumber =
      track.type === "melodic"
        ? cvMidi ?? MELODIC_FALLBACK_NOTE
        : (RHYTHM_TRACK_NOTES[track.id] ?? RHYTHM_TRACK_NOTES[5]);

    if (track.type === "melodic" && track.outputs.cv !== undefined && cvMidi !== undefined) {
      this.scheduleCcMessage(track.id, track.outputs.cv, cvMidi, atMs);
    }

    this.scheduleCcMessage(
      track.id,
      track.outputs.control1,
      control1Midi,
      atMs
    );
    this.scheduleCcMessage(
      track.id,
      track.outputs.control2,
      control2Midi,
      atMs
    );

    for (let ratchetIndex = 0; ratchetIndex < ratchetCount; ratchetIndex += 1) {
      const gateOnAt = atMs + swingOffset + ratchetIndex * ratchetSlice;
      const gateOffAt = gateOnAt + ratchetSlice * clamp(step.gateWidth, 0.05, 1);

      this.scheduleCcMessage(
        track.id,
        track.outputs.gate,
        gateOnMidi,
        gateOnAt
      );
      this.scheduleCcMessage(
        track.id,
        track.outputs.gate,
        mapGateToMidi(false, step.gateStrength),
        gateOffAt
      );

      this.scheduleNoteMessage(track.id, noteNumber, gateOnMidi, true, gateOnAt);
      this.scheduleNoteMessage(track.id, noteNumber, 0, false, gateOffAt);
    }

    if (state.globalClock.externalClockOut) {
      this.scheduleRealtimeMessage(track.id, 0xf8, atMs);
    }
  }

  private scheduleCcMessage(
    trackId: number,
    ccNumber: number,
    value: number,
    atMs: number
  ): void {
    this.scheduleMessage(trackId, [0xb0, ccNumber, value], atMs);
  }

  private scheduleRealtimeMessage(trackId: number, statusByte: number, atMs: number): void {
    this.scheduleMessage(trackId, [statusByte], atMs);
  }

  private scheduleNoteMessage(
    trackId: number,
    noteNumber: number,
    velocity: number,
    noteOn: boolean,
    atMs: number
  ): void {
    const status = noteOn ? 0x90 : 0x80;
    this.scheduleMessage(trackId, [status, noteNumber, velocity], atMs);
  }

  private scheduleStepEvent(event: SequencerStepEvent): void {
    if (!this.onStep) {
      return;
    }

    const delay = Math.max(0, event.atMs - nowMs());
    setTimeout(() => {
      this.onStep?.(event);
    }, delay);
  }

  private scheduleMessage(trackId: number, data: number[], atMs: number): void {
    const delay = Math.max(0, atMs - nowMs());
    setTimeout(() => {
      this.onMessage({ trackId, atMs, data });
    }, delay);
  }
}
