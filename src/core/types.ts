export const TRACK_COUNT = 6;
export const MAX_STEPS = 64;

export const SCALE_NAMES = [
  "major",
  "minor",
  "pentatonicMajor",
  "pentatonicMinor",
  "ionian",
  "dorian",
  "phrygian",
  "lydian",
  "mixolydian",
  "aeolian",
  "locrian",
  "chromatic",
  "quartertone"
] as const;
export type ScaleName = (typeof SCALE_NAMES)[number];

export const SUBDIVISIONS = [
  "1/1",
  "1/2",
  "1/4",
  "1/8",
  "1/16",
  "1/8T",
  "1/16T"
] as const;
export type Subdivision = (typeof SUBDIVISIONS)[number];

export type Polarity = "unipolar" | "bipolar";

export interface TimeSignature {
  numerator: number;
  denominator: number;
}

export interface TrackOutputCcMap {
  cv?: number;
  gate: number;
  control1: number;
  control2: number;
}

export interface TrackControlPolarity {
  control1: Polarity;
  control2: Polarity;
}

export interface Step {
  active: boolean;
  gateWidth: number;
  gateStrength: number;
  cv: number;
  control1: number;
  control2: number;
  glide: boolean;
  ratchetCount: number;
  probability: number;
  skip: boolean;
}

export interface TrackBase {
  id: number;
  name: string;
  length: number;
  subdivision: Subdivision;
  ratchetPercentage: number;
  ratchetMin: number;
  ratchetMax: number;
  swing: number;
  outputs: TrackOutputCcMap;
  controlPolarities: TrackControlPolarity;
  steps: Step[];
  muted: boolean;
  linkedGroup: string;
  seed: number;
  glideChance: number;
  stepSkipChance: number;
  probabilityFloor: number;
}

export interface MelodicTrack extends TrackBase {
  type: "melodic";
  scale: ScaleName;
  cvRange: {
    min: number;
    max: number;
  };
}

export interface RhythmTrack extends TrackBase {
  type: "rhythm";
  timeSignature: TimeSignature;
  density: number;
}

export type Track = MelodicTrack | RhythmTrack;

export interface GlobalClock {
  bpm: number;
  isRunning: boolean;
  swing: number;
  externalClockIn: boolean;
  externalClockOut: boolean;
}

export interface Snapshot {
  tracks: Track[];
  globalClock: GlobalClock;
}

export interface AppState {
  tracks: Track[];
  globalClock: GlobalClock;
  selectedOutputId: string | null;
  randomSeed: number;
  snapshotA: Snapshot | null;
  snapshotB: Snapshot | null;
  morphAmount: number;
}

export interface MidiPortInfo {
  id: string;
  name: string;
}

export interface SequencerMidiMessage {
  trackId: number;
  atMs: number;
  data: number[];
}

export interface SequencerStepEventValues {
  cvCc?: number;
  cvRaw?: number;
  cvMidi?: number;
  gateCc: number;
  gateStrength: number;
  gateMidi: number;
  control1Cc: number;
  control1Raw: number;
  control1Midi: number;
  control2Cc: number;
  control2Raw: number;
  control2Midi: number;
  gateWidth: number;
  ratchetCount: number;
}

export type SequencerStepEventStatus =
  | "output"
  | "muted"
  | "inactive"
  | "skip"
  | "probability";

export interface SequencerStepEvent {
  trackId: number;
  stepIndex: number;
  atMs: number;
  status: SequencerStepEventStatus;
  values: SequencerStepEventValues;
}
