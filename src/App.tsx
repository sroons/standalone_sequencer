import { useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import { MidiRouter } from "./core/midi";
import {
  randomizeAppStateTracks,
  randomizeStepForTrack,
  randomizeTrack
} from "./core/random";
import { SequencerEngine } from "./core/sequencer";
import {
  captureSnapshot,
  createInitialState,
  morphSnapshots,
  sanitizeAppState
} from "./core/state";
import {
  SCALE_NAMES,
  SUBDIVISIONS,
  type AppState,
  type MidiPortInfo,
  type ScaleName,
  type SequencerStepEvent,
  type Step,
  type Track
} from "./core/types";
import { clamp } from "./core/utils";
import { sanitizeTrack } from "./core/validation";

const TIME_SIGNATURE_OPTIONS = [
  { label: "4/4", numerator: 4, denominator: 4 },
  { label: "3/4", numerator: 3, denominator: 4 },
  { label: "6/8", numerator: 6, denominator: 8 },
  { label: "5/4", numerator: 5, denominator: 4 },
  { label: "7/4", numerator: 7, denominator: 4 },
  { label: "9/8", numerator: 9, denominator: 8 },
  { label: "12/8", numerator: 12, denominator: 8 }
];
const STEP_PAGE_SIZE = 16;

const trackIdEquals = (left: number | string, right: number | string): boolean =>
  String(left) === String(right);

const parseNumber = (value: string, fallback: number): number => {
  const next = Number(value);
  return Number.isFinite(next) ? next : fallback;
};

const emptyStep = (): Step => ({
  active: false,
  gateWidth: 0.5,
  cv: 60,
  control1: 0,
  control2: 0,
  glide: false,
  ratchetCount: 1,
  probability: 1,
  skip: false
});

function App() {
  const [state, setState] = useState<AppState>(() => createInitialState());
  const [midiOutputs, setMidiOutputs] = useState<MidiPortInfo[]>([]);
  const [statusMessage, setStatusMessage] = useState("Ready");
  const [isGlobalClockPanelCollapsed, setIsGlobalClockPanelCollapsed] = useState(false);
  const [selectedTrackId, setSelectedTrackId] = useState(1);
  const [trackPageById, setTrackPageById] = useState<Record<number, number>>({
    1: 0,
    2: 0,
    3: 0,
    4: 0,
    5: 0,
    6: 0
  });
  const [trackCurrentStepById, setTrackCurrentStepById] = useState<Record<number, number>>({
    1: 0,
    2: 0,
    3: 0,
    4: 0,
    5: 0,
    6: 0
  });
  const [trackOutputById, setTrackOutputById] = useState<
    Partial<Record<number, SequencerStepEvent>>
  >({});
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const stateRef = useRef(state);
  const midiRouterRef = useRef(new MidiRouter());
  const sequencerRef = useRef<SequencerEngine | null>(null);

  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  useEffect(() => {
    const initializeMidi = async () => {
      try {
        const outputs = await midiRouterRef.current.initialize();
        setMidiOutputs(outputs);
        setState((previous) => ({
          ...previous,
          selectedOutputId:
            previous.selectedOutputId ?? (outputs[0] ? outputs[0].id : null)
        }));
      } catch (error) {
        setStatusMessage(
          `MIDI initialization failed: ${
            error instanceof Error ? error.message : "unknown error"
          }`
        );
      }
    };

    void initializeMidi();
  }, []);

  useEffect(() => {
    sequencerRef.current = new SequencerEngine(
      () => stateRef.current,
      (message) => midiRouterRef.current.sendRaw(message.data),
      (stepEvent) => {
        setTrackCurrentStepById((previous) => {
          if (previous[stepEvent.trackId] === stepEvent.stepIndex) {
            return previous;
          }

          return {
            ...previous,
            [stepEvent.trackId]: stepEvent.stepIndex
          };
        });
        setTrackOutputById((previous) => ({
          ...previous,
          [stepEvent.trackId]: stepEvent
        }));
      }
    );
    return () => {
      sequencerRef.current?.stop();
    };
  }, []);

  useEffect(() => {
    midiRouterRef.current.selectOutput(state.selectedOutputId);
  }, [state.selectedOutputId]);

  const selectedTrack = useMemo(
    () =>
      state.tracks.find((track) => trackIdEquals(track.id, selectedTrackId)) ??
      state.tracks[0],
    [selectedTrackId, state.tracks]
  );
  const selectedTrackOutputEvent = trackOutputById[selectedTrack.id];
  const selectedTrackOutputValues = selectedTrackOutputEvent?.values;
  const selectedTrackTotalPages = Math.max(
    1,
    Math.ceil(selectedTrack.length / STEP_PAGE_SIZE)
  );
  const selectedTrackPage = clamp(
    trackPageById[selectedTrack.id] ?? 0,
    0,
    selectedTrackTotalPages - 1
  );
  const selectedTrackPageStart = selectedTrackPage * STEP_PAGE_SIZE;
  const selectedTrackPageEnd = Math.min(
    selectedTrack.length,
    selectedTrackPageStart + STEP_PAGE_SIZE
  );
  const selectedTrackCurrentStep = clamp(
    trackCurrentStepById[selectedTrack.id] ?? 0,
    0,
    selectedTrack.length - 1
  );

  const applyTrackUpdate = (trackId: number, updater: (track: Track) => Track): void => {
    setState((previous) => {
      const source = previous.tracks.find((track) => track.id === trackId);
      if (!source) {
        return previous;
      }

      const shouldLink = source.linkedGroup.trim().length > 0;
      const tracks = previous.tracks.map((track) => {
        if (track.id === source.id) {
          return sanitizeTrack(updater(track));
        }

        if (shouldLink && track.linkedGroup === source.linkedGroup && track.type === source.type) {
          return sanitizeTrack(updater(track));
        }

        return track;
      });

      return { ...previous, tracks };
    });
  };

  const setTrackMuted = (trackId: number, muted?: boolean): void => {
    setState((previous) => ({
      ...previous,
      tracks: previous.tracks.map((track) =>
        trackIdEquals(track.id, trackId)
          ? sanitizeTrack({ ...track, muted: muted ?? !track.muted })
          : track
      )
    }));
  };

  const updateStep = (
    trackId: number,
    stepIndex: number,
    updater: (step: Step) => Step
  ): void => {
    applyTrackUpdate(trackId, (track) => {
      const steps = track.steps.slice();
      const current = steps[stepIndex] ?? emptyStep();
      const next = updater(current);
      steps[stepIndex] = next;

      if (next.glide) {
        if (stepIndex > 0 && steps[stepIndex - 1]) {
          steps[stepIndex - 1] = { ...steps[stepIndex - 1], glide: false };
        }
        if (stepIndex < track.length - 1 && steps[stepIndex + 1]) {
          steps[stepIndex + 1] = { ...steps[stepIndex + 1], glide: false };
        }
      }

      return { ...track, steps };
    });
  };

  const toggleTransport = (): void => {
    if (stateRef.current.globalClock.isRunning) {
      sequencerRef.current?.stop();
      midiRouterRef.current.sendClockStop();
      setState((previous) => ({
        ...previous,
        globalClock: { ...previous.globalClock, isRunning: false }
      }));
      return;
    }

    sequencerRef.current?.reset();
    sequencerRef.current?.start();
    setTrackCurrentStepById(
      Object.fromEntries(stateRef.current.tracks.map((track) => [track.id, 0]))
    );
    midiRouterRef.current.sendClockStart();
    setState((previous) => ({
      ...previous,
      globalClock: { ...previous.globalClock, isRunning: true }
    }));
  };

  const randomizeAll = (): void => {
    setState((previous) => randomizeAppStateTracks(previous));
  };

  const randomizeOneTrack = (trackId: number): void => {
    applyTrackUpdate(trackId, (track) =>
      randomizeTrack(track, stateRef.current.randomSeed + track.seed + trackId * 101)
    );
  };

  const toggleVisualStep = (trackId: number, stepIndex: number): void => {
    applyTrackUpdate(trackId, (track) => {
      const steps = track.steps.slice();
      const currentStep = steps[stepIndex] ?? emptyStep();

      if (currentStep.active) {
        steps[stepIndex] = {
          ...currentStep,
          active: false,
          skip: false,
          glide: false,
          ratchetCount: 1
        };
        return { ...track, steps };
      }

      steps[stepIndex] = randomizeStepForTrack(
        {
          ...track,
          steps
        },
        stepIndex,
        stateRef.current.randomSeed + track.seed + stepIndex * 1009 + Date.now()
      );
      return { ...track, steps };
    });
  };

  const panic = (): void => {
    midiRouterRef.current.panic();
    setStatusMessage("Panic sent (all notes off / reset controllers).");
  };

  const saveProjectToLocal = (): void => {
    localStorage.setItem("standalone-sequencer-project", JSON.stringify(stateRef.current));
    setStatusMessage("Project saved to local browser storage.");
  };

  const loadProjectFromLocal = (): void => {
    const payload = localStorage.getItem("standalone-sequencer-project");
    if (!payload) {
      setStatusMessage("No local project found.");
      return;
    }

    try {
      const parsed = JSON.parse(payload) as AppState;
      setState(sanitizeAppState(parsed));
      setStatusMessage("Project loaded from local browser storage.");
    } catch (error) {
      setStatusMessage(
        `Could not parse local project: ${
          error instanceof Error ? error.message : "invalid JSON"
        }`
      );
    }
  };

  const saveProjectToFile = async (): Promise<void> => {
    if (!window.electronAPI) {
      setStatusMessage("File save is only available in Electron.");
      return;
    }

    const result = await window.electronAPI.saveProjectFile(
      JSON.stringify(stateRef.current, null, 2)
    );
    if (result.ok) {
      setStatusMessage(`Project saved to ${result.path ?? "file"}.`);
      return;
    }
    if (!result.cancelled) {
      setStatusMessage("Project save failed.");
    }
  };

  const loadProjectFromFile = async (): Promise<void> => {
    if (!window.electronAPI) {
      setStatusMessage("File load is only available in Electron.");
      return;
    }

    const result = await window.electronAPI.loadProjectFile();
    if (!result.ok || !result.data) {
      if (!result.cancelled) {
        setStatusMessage("Project load failed.");
      }
      return;
    }

    try {
      const parsed = JSON.parse(result.data) as AppState;
      setState(sanitizeAppState(parsed));
      setStatusMessage(`Project loaded from ${result.path ?? "file"}.`);
    } catch (error) {
      setStatusMessage(
        `Could not parse file: ${error instanceof Error ? error.message : "invalid JSON"}`
      );
    }
  };

  const exportJson = (): void => {
    const blob = new Blob([JSON.stringify(stateRef.current, null, 2)], {
      type: "application/json"
    });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "sequencer-project.json";
    anchor.click();
    URL.revokeObjectURL(url);
  };

  const importJson = (event: ChangeEvent<HTMLInputElement>): void => {
    const file = event.target.files?.[0];
    if (!file) {
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result)) as AppState;
        setState(sanitizeAppState(parsed));
        setStatusMessage("Project imported.");
      } catch (error) {
        setStatusMessage(
          `Could not import JSON: ${
            error instanceof Error ? error.message : "invalid file"
          }`
        );
      } finally {
        if (fileInputRef.current) {
          fileInputRef.current.value = "";
        }
      }
    };
    reader.readAsText(file);
  };

  const saveSnapshotA = (): void => {
    setState((previous) => ({ ...previous, snapshotA: captureSnapshot(previous) }));
    setStatusMessage("Snapshot A captured.");
  };

  const saveSnapshotB = (): void => {
    setState((previous) => ({ ...previous, snapshotB: captureSnapshot(previous) }));
    setStatusMessage("Snapshot B captured.");
  };

  const applyMorph = (): void => {
    setState((previous) => {
      if (!previous.snapshotA || !previous.snapshotB) {
        setStatusMessage("Capture both snapshots first.");
        return previous;
      }
      const morphed = morphSnapshots(
        previous.snapshotA,
        previous.snapshotB,
        clamp(previous.morphAmount, 0, 1)
      );
      return { ...previous, ...morphed };
    });
  };

  return (
    <div className="app">
      <header className="topbar">
        <h1>Standalone Sequencer</h1>
        <div className="topbar-actions">
          <button
            onClick={toggleTransport}
            className={`transport-button ${
              state.globalClock.isRunning ? "running" : "stopped"
            }`}
          >
            {state.globalClock.isRunning ? "Stop" : "Start"}
          </button>
          <button onClick={randomizeAll}>Randomize All Tracks</button>
          <button onClick={panic}>Panic</button>
        </div>
      </header>

      <section className="panel">
        <div className="panel-header">
          <h2>Global Clock and Transport</h2>
          <button
            type="button"
            className="panel-toggle"
            onClick={() => setIsGlobalClockPanelCollapsed((previous) => !previous)}
            aria-expanded={!isGlobalClockPanelCollapsed}
            aria-controls="global-clock-transport-panel"
            aria-label={
              isGlobalClockPanelCollapsed
                ? "Expand Global Clock and Transport panel"
                : "Collapse Global Clock and Transport panel"
            }
            title={
              isGlobalClockPanelCollapsed
                ? "Expand Global Clock and Transport panel"
                : "Collapse Global Clock and Transport panel"
            }
          >
            <span
              className={`panel-toggle-icon ${isGlobalClockPanelCollapsed ? "collapsed" : "expanded"}`}
              aria-hidden="true"
            />
          </button>
        </div>

        <div id="global-clock-transport-panel" hidden={isGlobalClockPanelCollapsed}>
          <div className="grid grid-6">
            <label>
              BPM
              <input
                type="number"
                min={20}
                max={320}
                value={state.globalClock.bpm}
                onChange={(event) =>
                  setState((previous) => ({
                    ...previous,
                    globalClock: {
                      ...previous.globalClock,
                      bpm: clamp(parseNumber(event.target.value, previous.globalClock.bpm), 20, 320)
                    }
                  }))
                }
              />
            </label>
            <label>
              Global Swing
              <input
                type="range"
                min={0}
                max={0.49}
                step={0.01}
                value={state.globalClock.swing}
                onChange={(event) =>
                  setState((previous) => ({
                    ...previous,
                    globalClock: {
                      ...previous.globalClock,
                      swing: parseNumber(event.target.value, previous.globalClock.swing)
                    }
                  }))
                }
              />
              <span>{state.globalClock.swing.toFixed(2)}</span>
            </label>
            <label>
              External Clock In
              <input
                type="checkbox"
                checked={state.globalClock.externalClockIn}
                onChange={(event) =>
                  setState((previous) => ({
                    ...previous,
                    globalClock: {
                      ...previous.globalClock,
                      externalClockIn: event.target.checked
                    }
                  }))
                }
              />
            </label>
            <label>
              External Clock Out
              <input
                type="checkbox"
                checked={state.globalClock.externalClockOut}
                onChange={(event) =>
                  setState((previous) => ({
                    ...previous,
                    globalClock: {
                      ...previous.globalClock,
                      externalClockOut: event.target.checked
                    }
                  }))
                }
              />
            </label>
            <label>
              Random Seed
              <input
                type="number"
                value={state.randomSeed}
                onChange={(event) =>
                  setState((previous) => ({
                    ...previous,
                    randomSeed: parseNumber(event.target.value, previous.randomSeed)
                  }))
                }
              />
            </label>
            <label>
              MIDI Output
              <select
                value={state.selectedOutputId ?? ""}
                onChange={(event) =>
                  setState((previous) => ({
                    ...previous,
                    selectedOutputId: event.target.value || null
                  }))
                }
              >
                <option value="">No output selected</option>
                {midiOutputs.map((output) => (
                  <option key={output.id} value={output.id}>
                    {output.name}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="button-row">
            <button onClick={saveProjectToLocal}>Save Local</button>
            <button onClick={loadProjectFromLocal}>Load Local</button>
            <button onClick={saveProjectToFile}>Save File</button>
            <button onClick={loadProjectFromFile}>Load File</button>
            <button onClick={exportJson}>Export JSON</button>
            <button onClick={() => fileInputRef.current?.click()}>Import JSON</button>
            <input
              ref={fileInputRef}
              type="file"
              accept="application/json"
              className="hidden-input"
              onChange={importJson}
            />
          </div>

          <div className="snapshot-row">
            <button onClick={saveSnapshotA}>Capture Snapshot A</button>
            <button onClick={saveSnapshotB}>Capture Snapshot B</button>
            <label>
              Morph A/B
              <input
                type="range"
                min={0}
                max={1}
                step={0.01}
                value={state.morphAmount}
                onChange={(event) =>
                  setState((previous) => ({
                    ...previous,
                    morphAmount: parseNumber(event.target.value, previous.morphAmount)
                  }))
                }
              />
              <span>{state.morphAmount.toFixed(2)}</span>
            </label>
            <button onClick={applyMorph}>Apply Morph</button>
          </div>
        </div>
      </section>

      <section className="panel">
        <h2>Tracks</h2>
        <div className="track-tabs">
          {state.tracks.map((track) => (
            <button
              key={track.id}
              onClick={() => setSelectedTrackId(Number(track.id))}
              className={trackIdEquals(track.id, selectedTrack.id) ? "active" : ""}
            >
              {track.name}
              {track.muted ? " 🔇" : ""}
            </button>
          ))}
        </div>

        <div className="track-editor">
          <div className="track-visual-card">
            <div className="track-visual-header">
              <h3>{selectedTrack.name} Step Visual</h3>
              <div className="track-visual-meta">
                <span>
                  Page {selectedTrackPage + 1}/{selectedTrackTotalPages}
                </span>
                <button
                  onClick={() =>
                    setTrackPageById((previous) => ({
                      ...previous,
                      [selectedTrack.id]: Math.max(0, selectedTrackPage - 1)
                    }))
                  }
                >
                  Prev
                </button>
                <button
                  onClick={() =>
                    setTrackPageById((previous) => ({
                      ...previous,
                      [selectedTrack.id]: Math.min(
                        selectedTrackTotalPages - 1,
                        selectedTrackPage + 1
                      )
                    }))
                  }
                >
                  Next
                </button>
              </div>
            </div>

            <div className="track-visual-current">
              <span>
                Current Step: <strong>{selectedTrackCurrentStep + 1}</strong> /{" "}
                {selectedTrack.length}
              </span>
            </div>

            <div className="track-visual-grid">
              {Array.from(
                { length: selectedTrackPageEnd - selectedTrackPageStart },
                (_, offset) => {
                  const stepIndex = selectedTrackPageStart + offset;
                  const step = selectedTrack.steps[stepIndex];
                  const isCurrent = stepIndex === selectedTrackCurrentStep;
                  const hasOutputValue = Boolean(step?.active && !step?.skip);

                  return (
                    <button
                      type="button"
                      key={`visual-step-${selectedTrack.id}-${stepIndex}`}
                      onClick={() => toggleVisualStep(selectedTrack.id, stepIndex)}
                      aria-pressed={Boolean(step?.active)}
                      title={step?.active ? "Turn step off" : "Turn step on and randomize values"}
                      className={`track-visual-step ${
                        hasOutputValue ? "has-output" : "no-output"
                      } ${isCurrent ? "current" : ""}`}
                    >
                      <span className="track-visual-step-number">{stepIndex + 1}</span>
                    </button>
                  );
                }
              )}
            </div>
          </div>

          <button
            type="button"
            className={`track-mute-toggle ${
              selectedTrack.muted ? "track-mute-toggle--muted" : "track-mute-toggle--unmuted"
            }`}
            onClick={() => setTrackMuted(Number(selectedTrack.id), !selectedTrack.muted)}
          >
            {selectedTrack.muted ? "unmute" : "mute"}
          </button>

          <div className="track-output-indicator">
            {selectedTrackOutputValues ? (
              <>
                <span>
                  Step {selectedTrackOutputEvent?.stepIndex !== undefined
                    ? selectedTrackOutputEvent.stepIndex + 1
                    : "-"}
                </span>
                {selectedTrack.type === "melodic" &&
                selectedTrackOutputValues.cvCc !== undefined ? (
                  <span>
                    CV {selectedTrackOutputValues.cvRaw?.toFixed(2)} → CC
                    {selectedTrackOutputValues.cvCc}:{selectedTrackOutputValues.cvMidi}
                  </span>
                ) : null}
                <span>
                  Gate CC{selectedTrackOutputValues.gateCc}:{selectedTrackOutputValues.gateMidi}
                </span>
                <span>
                  C1 {selectedTrackOutputValues.control1Raw.toFixed(2)} → CC
                  {selectedTrackOutputValues.control1Cc}:{selectedTrackOutputValues.control1Midi}
                </span>
                <span>
                  C2 {selectedTrackOutputValues.control2Raw.toFixed(2)} → CC
                  {selectedTrackOutputValues.control2Cc}:{selectedTrackOutputValues.control2Midi}
                </span>
              </>
            ) : (
              <span>No output yet.</span>
            )}
          </div>

          <div className="grid grid-6">
            <label>
              Name
              <input
                value={selectedTrack.name}
                onChange={(event) =>
                  applyTrackUpdate(selectedTrack.id, (track) => ({
                    ...track,
                    name: event.target.value
                  }))
                }
              />
            </label>
            <label>
              Sequence Length
              <input
                type="number"
                min={1}
                max={64}
                value={selectedTrack.length}
                onChange={(event) =>
                  applyTrackUpdate(selectedTrack.id, (track) => ({
                    ...track,
                    length: parseNumber(event.target.value, track.length)
                  }))
                }
              />
            </label>
            <label>
              Subdivision
              <select
                value={selectedTrack.subdivision}
                onChange={(event) =>
                  applyTrackUpdate(selectedTrack.id, (track) => ({
                    ...track,
                    subdivision: event.target.value as Track["subdivision"]
                  }))
                }
              >
                {SUBDIVISIONS.map((subdivision) => (
                  <option key={subdivision} value={subdivision}>
                    {subdivision}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Ratchet %
              <input
                type="range"
                min={0}
                max={100}
                value={selectedTrack.ratchetPercentage}
                onChange={(event) =>
                  applyTrackUpdate(selectedTrack.id, (track) => ({
                    ...track,
                    ratchetPercentage: parseNumber(event.target.value, track.ratchetPercentage)
                  }))
                }
              />
              <span>{selectedTrack.ratchetPercentage.toFixed(0)}%</span>
            </label>
            <label>
              Track Swing
              <input
                type="range"
                min={0}
                max={0.49}
                step={0.01}
                value={selectedTrack.swing}
                onChange={(event) =>
                  applyTrackUpdate(selectedTrack.id, (track) => ({
                    ...track,
                    swing: parseNumber(event.target.value, track.swing)
                  }))
                }
              />
              <span>{selectedTrack.swing.toFixed(2)}</span>
            </label>
            <label>
              Link Group
              <input
                value={selectedTrack.linkedGroup}
                onChange={(event) =>
                  applyTrackUpdate(selectedTrack.id, (track) => ({
                    ...track,
                    linkedGroup: event.target.value
                  }))
                }
                placeholder="e.g. A"
              />
            </label>
            <label>
              Seed Offset
              <input
                type="number"
                value={selectedTrack.seed}
                onChange={(event) =>
                  applyTrackUpdate(selectedTrack.id, (track) => ({
                    ...track,
                    seed: parseNumber(event.target.value, track.seed)
                  }))
                }
              />
            </label>
            <label>
              Glide Chance
              <input
                type="range"
                min={0}
                max={1}
                step={0.01}
                value={selectedTrack.glideChance}
                onChange={(event) =>
                  applyTrackUpdate(selectedTrack.id, (track) => ({
                    ...track,
                    glideChance: parseNumber(event.target.value, track.glideChance)
                  }))
                }
              />
              <span>{selectedTrack.glideChance.toFixed(2)}</span>
            </label>
            <label>
              Skip Chance
              <input
                type="range"
                min={0}
                max={1}
                step={0.01}
                value={selectedTrack.stepSkipChance}
                onChange={(event) =>
                  applyTrackUpdate(selectedTrack.id, (track) => ({
                    ...track,
                    stepSkipChance: parseNumber(event.target.value, track.stepSkipChance)
                  }))
                }
              />
              <span>{selectedTrack.stepSkipChance.toFixed(2)}</span>
            </label>
            <label>
              Probability Floor
              <input
                type="range"
                min={0}
                max={1}
                step={0.01}
                value={selectedTrack.probabilityFloor}
                onChange={(event) =>
                  applyTrackUpdate(selectedTrack.id, (track) => ({
                    ...track,
                    probabilityFloor: parseNumber(event.target.value, track.probabilityFloor)
                  }))
                }
              />
              <span>{selectedTrack.probabilityFloor.toFixed(2)}</span>
            </label>
            <label>
              Ratchet Min
              <input
                type="number"
                min={1}
                max={8}
                value={selectedTrack.ratchetMin}
                onChange={(event) =>
                  applyTrackUpdate(selectedTrack.id, (track) => ({
                    ...track,
                    ratchetMin: parseNumber(event.target.value, track.ratchetMin)
                  }))
                }
              />
            </label>
            <label>
              Ratchet Max
              <input
                type="number"
                min={1}
                max={8}
                value={selectedTrack.ratchetMax}
                onChange={(event) =>
                  applyTrackUpdate(selectedTrack.id, (track) => ({
                    ...track,
                    ratchetMax: parseNumber(event.target.value, track.ratchetMax)
                  }))
                }
              />
            </label>
          </div>

          {selectedTrack.type === "melodic" ? (
            <div className="grid grid-4">
              <label>
                Scale
                <select
                  value={selectedTrack.scale}
                  onChange={(event) =>
                    applyTrackUpdate(selectedTrack.id, (track) =>
                      track.type === "melodic"
                        ? { ...track, scale: event.target.value as ScaleName }
                        : track
                    )
                  }
                >
                  {SCALE_NAMES.map((scale) => (
                    <option key={scale} value={scale}>
                      {scale}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                CV Min
                <input
                  type="number"
                  min={0}
                  max={127}
                  value={selectedTrack.cvRange.min}
                  onChange={(event) =>
                    applyTrackUpdate(selectedTrack.id, (track) =>
                      track.type === "melodic"
                        ? {
                            ...track,
                            cvRange: {
                              ...track.cvRange,
                              min: parseNumber(event.target.value, track.cvRange.min)
                            }
                          }
                        : track
                    )
                  }
                />
              </label>
              <label>
                CV Max
                <input
                  type="number"
                  min={0}
                  max={127}
                  value={selectedTrack.cvRange.max}
                  onChange={(event) =>
                    applyTrackUpdate(selectedTrack.id, (track) =>
                      track.type === "melodic"
                        ? {
                            ...track,
                            cvRange: {
                              ...track.cvRange,
                              max: parseNumber(event.target.value, track.cvRange.max)
                            }
                          }
                        : track
                    )
                  }
                />
              </label>
            </div>
          ) : (
            <div className="grid grid-4">
              <label>
                Time Signature
                <select
                  value={`${selectedTrack.timeSignature.numerator}/${selectedTrack.timeSignature.denominator}`}
                  onChange={(event) => {
                    const [numerator, denominator] = event.target.value
                      .split("/")
                      .map((part) => Number(part));
                    applyTrackUpdate(selectedTrack.id, (track) =>
                      track.type === "rhythm"
                        ? {
                            ...track,
                            timeSignature: {
                              numerator: parseNumber(String(numerator), track.timeSignature.numerator),
                              denominator: parseNumber(
                                String(denominator),
                                track.timeSignature.denominator
                              )
                            }
                          }
                        : track
                    );
                  }}
                >
                  {TIME_SIGNATURE_OPTIONS.map((option) => (
                    <option key={option.label} value={`${option.numerator}/${option.denominator}`}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Numerator
                <input
                  type="number"
                  min={1}
                  max={32}
                  value={selectedTrack.timeSignature.numerator}
                  onChange={(event) =>
                    applyTrackUpdate(selectedTrack.id, (track) =>
                      track.type === "rhythm"
                        ? {
                            ...track,
                            timeSignature: {
                              ...track.timeSignature,
                              numerator: parseNumber(
                                event.target.value,
                                track.timeSignature.numerator
                              )
                            }
                          }
                        : track
                    )
                  }
                />
              </label>
              <label>
                Denominator
                <input
                  type="number"
                  min={1}
                  max={32}
                  value={selectedTrack.timeSignature.denominator}
                  onChange={(event) =>
                    applyTrackUpdate(selectedTrack.id, (track) =>
                      track.type === "rhythm"
                        ? {
                            ...track,
                            timeSignature: {
                              ...track.timeSignature,
                              denominator: parseNumber(
                                event.target.value,
                                track.timeSignature.denominator
                              )
                            }
                          }
                        : track
                    )
                  }
                />
              </label>
              <label>
                Placement Density
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.01}
                  value={selectedTrack.density}
                  onChange={(event) =>
                    applyTrackUpdate(selectedTrack.id, (track) =>
                      track.type === "rhythm"
                        ? {
                            ...track,
                            density: parseNumber(event.target.value, track.density)
                          }
                        : track
                    )
                  }
                />
                <span>{selectedTrack.density.toFixed(2)}</span>
              </label>
            </div>
          )}

          <div className="grid grid-4">
            {selectedTrack.type === "melodic" ? (
              <label>
                CV CC
                <input
                  type="number"
                  min={0}
                  max={127}
                  value={selectedTrack.outputs.cv ?? 0}
                  onChange={(event) =>
                    applyTrackUpdate(selectedTrack.id, (track) =>
                      track.type === "melodic"
                        ? {
                            ...track,
                            outputs: {
                              ...track.outputs,
                              cv: parseNumber(event.target.value, track.outputs.cv ?? 0)
                            }
                          }
                        : track
                    )
                  }
                />
              </label>
            ) : null}
            <label>
              Gate CC
              <input
                type="number"
                min={0}
                max={127}
                value={selectedTrack.outputs.gate}
                onChange={(event) =>
                  applyTrackUpdate(selectedTrack.id, (track) => ({
                    ...track,
                    outputs: {
                      ...track.outputs,
                      gate: parseNumber(event.target.value, track.outputs.gate)
                    }
                  }))
                }
              />
            </label>
            <label>
              Control 1 CC
              <input
                type="number"
                min={0}
                max={127}
                value={selectedTrack.outputs.control1}
                onChange={(event) =>
                  applyTrackUpdate(selectedTrack.id, (track) => ({
                    ...track,
                    outputs: {
                      ...track.outputs,
                      control1: parseNumber(event.target.value, track.outputs.control1)
                    }
                  }))
                }
              />
            </label>
            <label>
              Control 1 Polarity
              <select
                value={selectedTrack.controlPolarities.control1}
                onChange={(event) =>
                  applyTrackUpdate(selectedTrack.id, (track) => ({
                    ...track,
                    controlPolarities: {
                      ...track.controlPolarities,
                      control1: event.target.value as Track["controlPolarities"]["control1"]
                    }
                  }))
                }
              >
                <option value="unipolar">Unipolar</option>
                <option value="bipolar">Bipolar</option>
              </select>
            </label>
            <label>
              Control 2 CC
              <input
                type="number"
                min={0}
                max={127}
                value={selectedTrack.outputs.control2}
                onChange={(event) =>
                  applyTrackUpdate(selectedTrack.id, (track) => ({
                    ...track,
                    outputs: {
                      ...track.outputs,
                      control2: parseNumber(event.target.value, track.outputs.control2)
                    }
                  }))
                }
              />
            </label>
            <label>
              Control 2 Polarity
              <select
                value={selectedTrack.controlPolarities.control2}
                onChange={(event) =>
                  applyTrackUpdate(selectedTrack.id, (track) => ({
                    ...track,
                    controlPolarities: {
                      ...track.controlPolarities,
                      control2: event.target.value as Track["controlPolarities"]["control2"]
                    }
                  }))
                }
              >
                <option value="unipolar">Unipolar</option>
                <option value="bipolar">Bipolar</option>
              </select>
            </label>
          </div>

          <div className="button-row">
            <button onClick={() => randomizeOneTrack(selectedTrack.id)}>
              Randomize {selectedTrack.name}
            </button>
          </div>

          <div className="step-grid">
            {selectedTrack.steps.slice(0, selectedTrack.length).map((step, index) => (
              <div key={`${selectedTrack.id}-${index}`} className="step-card">
                <h4>Step {index + 1}</h4>
                <label className="inline-checkbox">
                  On
                  <input
                    type="checkbox"
                    checked={step.active}
                    onChange={(event) =>
                      updateStep(selectedTrack.id, index, (currentStep) => ({
                        ...currentStep,
                        active: event.target.checked
                      }))
                    }
                  />
                </label>
                <label className="inline-checkbox">
                  Skip
                  <input
                    type="checkbox"
                    checked={step.skip}
                    onChange={(event) =>
                      updateStep(selectedTrack.id, index, (currentStep) => ({
                        ...currentStep,
                        skip: event.target.checked
                      }))
                    }
                  />
                </label>
                <label>
                  Gate Width
                  <input
                    type="range"
                    min={0.05}
                    max={1}
                    step={0.01}
                    value={step.gateWidth}
                    onChange={(event) =>
                      updateStep(selectedTrack.id, index, (currentStep) => ({
                        ...currentStep,
                        gateWidth: parseNumber(event.target.value, currentStep.gateWidth)
                      }))
                    }
                  />
                  <span>{step.gateWidth.toFixed(2)}</span>
                </label>
                <label>
                  Ratchets
                  <input
                    type="number"
                    min={1}
                    max={8}
                    value={step.ratchetCount}
                    onChange={(event) =>
                      updateStep(selectedTrack.id, index, (currentStep) => ({
                        ...currentStep,
                        ratchetCount: parseNumber(event.target.value, currentStep.ratchetCount)
                      }))
                    }
                  />
                </label>
                <label className="inline-checkbox">
                  Glide
                  <input
                    type="checkbox"
                    checked={step.glide}
                    onChange={(event) =>
                      updateStep(selectedTrack.id, index, (currentStep) => ({
                        ...currentStep,
                        glide: event.target.checked
                      }))
                    }
                  />
                </label>
                {selectedTrack.type === "melodic" ? (
                  <label>
                    CV
                    <input
                      type="number"
                      min={0}
                      max={127}
                      step={selectedTrack.scale === "quartertone" ? 0.5 : 1}
                      value={step.cv}
                      onChange={(event) =>
                        updateStep(selectedTrack.id, index, (currentStep) => ({
                          ...currentStep,
                          cv: parseNumber(event.target.value, currentStep.cv)
                        }))
                      }
                    />
                  </label>
                ) : null}
                <label>
                  Control 1
                  <input
                    type="number"
                    min={selectedTrack.controlPolarities.control1 === "bipolar" ? -1 : 0}
                    max={1}
                    step={0.01}
                    value={step.control1}
                    onChange={(event) =>
                      updateStep(selectedTrack.id, index, (currentStep) => ({
                        ...currentStep,
                        control1: parseNumber(event.target.value, currentStep.control1)
                      }))
                    }
                  />
                </label>
                <label>
                  Control 2
                  <input
                    type="number"
                    min={selectedTrack.controlPolarities.control2 === "bipolar" ? -1 : 0}
                    max={1}
                    step={0.01}
                    value={step.control2}
                    onChange={(event) =>
                      updateStep(selectedTrack.id, index, (currentStep) => ({
                        ...currentStep,
                        control2: parseNumber(event.target.value, currentStep.control2)
                      }))
                    }
                  />
                </label>
                <label>
                  Probability
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.01}
                    value={step.probability}
                    onChange={(event) =>
                      updateStep(selectedTrack.id, index, (currentStep) => ({
                        ...currentStep,
                        probability: parseNumber(event.target.value, currentStep.probability)
                      }))
                    }
                  />
                  <span>{step.probability.toFixed(2)}</span>
                </label>
              </div>
            ))}
          </div>
        </div>
      </section>

      <footer className="status">
        <span>{statusMessage}</span>
        <span>
          Platform: {window.electronAPI?.platform ?? "web preview"} | Output:{" "}
          {state.selectedOutputId ?? "none"}
        </span>
      </footer>
    </div>
  );
}

export default App;
