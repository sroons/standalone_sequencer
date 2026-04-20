import { useEffect, useRef, useState, type ChangeEvent } from "react";
import sequencerLogo from "./assets/toqueranter-logo.svg";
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
  type TimeSignature,
  type Track
} from "./core/types";
import { clamp } from "./core/utils";
import { sanitizeTrack } from "./core/validation";

const TIME_SIGNATURE_OPTIONS = [
  { label: "2/4", numerator: 2, denominator: 4 },
  { label: "3/4", numerator: 3, denominator: 4 },
  { label: "4/4", numerator: 4, denominator: 4 },
  { label: "5/4", numerator: 5, denominator: 4 },
  { label: "7/4", numerator: 7, denominator: 4 },
  { label: "5/8", numerator: 5, denominator: 8 },
  { label: "6/8", numerator: 6, denominator: 8 },
  { label: "7/8", numerator: 7, denominator: 8 },
  { label: "9/8", numerator: 9, denominator: 8 },
  { label: "11/8", numerator: 11, denominator: 8 },
  { label: "12/8", numerator: 12, denominator: 8 },
  { label: "13/8", numerator: 13, denominator: 8 },
  { label: "15/8", numerator: 15, denominator: 8 },
  { label: "17/8", numerator: 17, denominator: 8 }
];
const STEP_PAGE_SIZE = 16;

const parseNumber = (value: string, fallback: number): number => {
  const next = Number(value);
  return Number.isFinite(next) ? next : fallback;
};

const randomGateStrength = (): number => 0.25 + Math.random() * 0.75;

const emptyStep = (): Step => ({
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

function App() {
  const [state, setState] = useState<AppState>(() => createInitialState());
  const [midiOutputs, setMidiOutputs] = useState<MidiPortInfo[]>([]);
  const [statusMessage, setStatusMessage] = useState("Ready");
  const [isGlobalClockPanelCollapsed, setIsGlobalClockPanelCollapsed] = useState(false);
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
        track.id === trackId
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

  const resetTrackStepPositions = (): void => {
    setTrackCurrentStepById(
      Object.fromEntries(stateRef.current.tracks.map((track) => [track.id, 0]))
    );
    setTrackOutputById({});
  };

  const resetTransport = (): void => {
    sequencerRef.current?.reset();
    resetTrackStepPositions();
    setStatusMessage("Tracks reset to step 1.");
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
    resetTrackStepPositions();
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
      randomizeTrack(track, stateRef.current.randomSeed + track.seed + track.id * 101)
    );
  };

  const updateRhythmTimeSignature = (
    trackId: number,
    updater: (timeSignature: TimeSignature) => TimeSignature
  ): void => {
    applyTrackUpdate(trackId, (nextTrack) => {
      if (nextTrack.type !== "rhythm") {
        return nextTrack;
      }

      const updatedTrack: Track = {
        ...nextTrack,
        timeSignature: updater(nextTrack.timeSignature)
      };

      return randomizeTrack(
        updatedTrack,
        stateRef.current.randomSeed + updatedTrack.seed + updatedTrack.id * 101
      );
    });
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
        <h1 className="brand-title">
          <span className="brand-blue">Toqu</span>
          <span className="brand-orange">eRa</span>
          <span className="brand-blue">nter</span>
        </h1>
        <div className="topbar-logo-slot" aria-hidden="true">
          <img src={sequencerLogo} alt="" className="topbar-logo" />
        </div>
        <div className="topbar-actions">
          <button
            onClick={toggleTransport}
            className={`transport-button ${
              state.globalClock.isRunning ? "running" : "stopped"
            }`}
          >
            {state.globalClock.isRunning ? "Stop" : "Start"}
          </button>
          <button onClick={resetTransport}>Reset</button>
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
        <h2>Track Visuals</h2>
        <div className="track-visual-stack">
          {state.tracks.map((track) => {
            const totalPages = Math.max(1, Math.ceil(track.length / STEP_PAGE_SIZE));
            const page = clamp(trackPageById[track.id] ?? 0, 0, totalPages - 1);
            const pageStart = page * STEP_PAGE_SIZE;
            const pageEnd = Math.min(track.length, pageStart + STEP_PAGE_SIZE);
            const currentStep = clamp(trackCurrentStepById[track.id] ?? 0, 0, track.length - 1);

            return (
              <details key={`visual-${track.id}`} className="track-collapsible" open>
                <summary className="track-collapsible-summary">
                  {track.name} Visual {track.muted ? "🔇" : ""}
                </summary>
                <div className="track-collapsible-content">
                  <div className="track-visual-header">
                    <button
                      type="button"
                      className={`track-mute-toggle ${
                        track.muted ? "track-mute-toggle--muted" : "track-mute-toggle--unmuted"
                      }`}
                      onClick={() => setTrackMuted(track.id, !track.muted)}
                    >
                      {track.muted ? "unmute" : "mute"}
                    </button>
                    <div className="track-visual-meta">
                      <span>
                        Page {page + 1}/{totalPages}
                      </span>
                      <button
                        onClick={() =>
                          setTrackPageById((previous) => ({
                            ...previous,
                            [track.id]: Math.max(0, page - 1)
                          }))
                        }
                      >
                        Prev
                      </button>
                      <button
                        onClick={() =>
                          setTrackPageById((previous) => ({
                            ...previous,
                            [track.id]: Math.min(totalPages - 1, page + 1)
                          }))
                        }
                      >
                        Next
                      </button>
                    </div>
                  </div>

                  <div className="track-visual-current">
                    <span>
                      Current Step: <strong>{currentStep + 1}</strong> / {track.length}
                    </span>
                  </div>

                  <div className="track-visual-grid">
                    {Array.from({ length: pageEnd - pageStart }, (_, offset) => {
                      const stepIndex = pageStart + offset;
                      const step = track.steps[stepIndex];
                      const isCurrent = stepIndex === currentStep;
                      const hasOutputValue = Boolean(step?.active && !step?.skip);

                      return (
                        <button
                          type="button"
                          key={`visual-step-${track.id}-${stepIndex}`}
                          onClick={() => toggleVisualStep(track.id, stepIndex)}
                          aria-pressed={Boolean(step?.active)}
                          title={step?.active ? "Turn step off" : "Turn step on and randomize values"}
                          className={`track-visual-step ${
                            hasOutputValue ? "has-output" : "no-output"
                          } ${isCurrent ? "current" : ""}`}
                        >
                          <span className="track-visual-step-number">{stepIndex + 1}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </details>
            );
          })}
        </div>
      </section>

      <section className="panel">
        <h2>Track Controls</h2>
        <div className="track-controls-list">
          {state.tracks.map((track) => {
            const trackOutputEvent = trackOutputById[track.id];
            const trackOutputValues = trackOutputEvent?.values;
            return (
              <details key={`controls-${track.id}`} className="track-controls-collapsible">
                <summary className="track-collapsible-summary">
                  {track.name} Controls
                </summary>
                <div className="track-collapsible-content">
                  <div className="track-output-indicator">
                    {trackOutputValues ? (
                      <>
                        <span>
                          Step {trackOutputEvent?.stepIndex !== undefined
                            ? trackOutputEvent.stepIndex + 1
                            : "-"}
                        </span>
                        {track.type === "melodic" && trackOutputValues.cvCc !== undefined ? (
                          <span>
                            CV {trackOutputValues.cvRaw?.toFixed(2)} → CC
                            {trackOutputValues.cvCc}:{trackOutputValues.cvMidi}
                          </span>
                        ) : null}
                        <span>
                          Gate {trackOutputValues.gateStrength.toFixed(2)} → CC
                          {trackOutputValues.gateCc}:{trackOutputValues.gateMidi}
                        </span>
                        <span>
                          C1 {trackOutputValues.control1Raw.toFixed(2)} → CC
                          {trackOutputValues.control1Cc}:{trackOutputValues.control1Midi}
                        </span>
                        <span>
                          C2 {trackOutputValues.control2Raw.toFixed(2)} → CC
                          {trackOutputValues.control2Cc}:{trackOutputValues.control2Midi}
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
                        value={track.name}
                        onChange={(event) =>
                          applyTrackUpdate(track.id, (nextTrack) => ({
                            ...nextTrack,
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
                        value={track.length}
                        onChange={(event) =>
                          applyTrackUpdate(track.id, (nextTrack) => ({
                            ...nextTrack,
                            length: parseNumber(event.target.value, nextTrack.length)
                          }))
                        }
                      />
                    </label>
                    <label>
                      Subdivision
                      <select
                        value={track.subdivision}
                        onChange={(event) =>
                          applyTrackUpdate(track.id, (nextTrack) => ({
                            ...nextTrack,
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
                        value={track.ratchetPercentage}
                        onChange={(event) =>
                          applyTrackUpdate(track.id, (nextTrack) => ({
                            ...nextTrack,
                            ratchetPercentage: parseNumber(
                              event.target.value,
                              nextTrack.ratchetPercentage
                            )
                          }))
                        }
                      />
                      <span>{track.ratchetPercentage.toFixed(0)}%</span>
                    </label>
                    <label>
                      Track Swing
                      <input
                        type="range"
                        min={0}
                        max={0.49}
                        step={0.01}
                        value={track.swing}
                        onChange={(event) =>
                          applyTrackUpdate(track.id, (nextTrack) => ({
                            ...nextTrack,
                            swing: parseNumber(event.target.value, nextTrack.swing)
                          }))
                        }
                      />
                      <span>{track.swing.toFixed(2)}</span>
                    </label>
                    <label>
                      Link Group
                      <input
                        value={track.linkedGroup}
                        onChange={(event) =>
                          applyTrackUpdate(track.id, (nextTrack) => ({
                            ...nextTrack,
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
                        value={track.seed}
                        onChange={(event) =>
                          applyTrackUpdate(track.id, (nextTrack) => ({
                            ...nextTrack,
                            seed: parseNumber(event.target.value, nextTrack.seed)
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
                        value={track.glideChance}
                        onChange={(event) =>
                          applyTrackUpdate(track.id, (nextTrack) => ({
                            ...nextTrack,
                            glideChance: parseNumber(event.target.value, nextTrack.glideChance)
                          }))
                        }
                      />
                      <span>{track.glideChance.toFixed(2)}</span>
                    </label>
                    <label>
                      Skip Chance
                      <input
                        type="range"
                        min={0}
                        max={1}
                        step={0.01}
                        value={track.stepSkipChance}
                        onChange={(event) =>
                          applyTrackUpdate(track.id, (nextTrack) => ({
                            ...nextTrack,
                            stepSkipChance: parseNumber(
                              event.target.value,
                              nextTrack.stepSkipChance
                            )
                          }))
                        }
                      />
                      <span>{track.stepSkipChance.toFixed(2)}</span>
                    </label>
                    <label>
                      Probability Floor
                      <input
                        type="range"
                        min={0}
                        max={1}
                        step={0.01}
                        value={track.probabilityFloor}
                        onChange={(event) =>
                          applyTrackUpdate(track.id, (nextTrack) => ({
                            ...nextTrack,
                            probabilityFloor: parseNumber(
                              event.target.value,
                              nextTrack.probabilityFloor
                            )
                          }))
                        }
                      />
                      <span>{track.probabilityFloor.toFixed(2)}</span>
                    </label>
                    <label>
                      Ratchet Min
                      <input
                        type="number"
                        min={1}
                        max={8}
                        value={track.ratchetMin}
                        onChange={(event) =>
                          applyTrackUpdate(track.id, (nextTrack) => ({
                            ...nextTrack,
                            ratchetMin: parseNumber(event.target.value, nextTrack.ratchetMin)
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
                        value={track.ratchetMax}
                        onChange={(event) =>
                          applyTrackUpdate(track.id, (nextTrack) => ({
                            ...nextTrack,
                            ratchetMax: parseNumber(event.target.value, nextTrack.ratchetMax)
                          }))
                        }
                      />
                    </label>
                  </div>

                  {track.type === "melodic" ? (
                    <div className="grid grid-4">
                      <label>
                        Scale
                        <select
                          value={track.scale}
                          onChange={(event) =>
                            applyTrackUpdate(track.id, (nextTrack) =>
                              nextTrack.type === "melodic"
                                ? { ...nextTrack, scale: event.target.value as ScaleName }
                                : nextTrack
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
                          value={track.cvRange.min}
                          onChange={(event) =>
                            applyTrackUpdate(track.id, (nextTrack) =>
                              nextTrack.type === "melodic"
                                ? {
                                    ...nextTrack,
                                    cvRange: {
                                      ...nextTrack.cvRange,
                                      min: parseNumber(event.target.value, nextTrack.cvRange.min)
                                    }
                                  }
                                : nextTrack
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
                          value={track.cvRange.max}
                          onChange={(event) =>
                            applyTrackUpdate(track.id, (nextTrack) =>
                              nextTrack.type === "melodic"
                                ? {
                                    ...nextTrack,
                                    cvRange: {
                                      ...nextTrack.cvRange,
                                      max: parseNumber(event.target.value, nextTrack.cvRange.max)
                                    }
                                  }
                                : nextTrack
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
                          value={`${track.timeSignature.numerator}/${track.timeSignature.denominator}`}
                          onChange={(event) => {
                            const [numerator, denominator] = event.target.value
                              .split("/")
                              .map((part) => Number(part));
                            updateRhythmTimeSignature(track.id, (timeSignature) => ({
                              numerator: parseNumber(
                                String(numerator),
                                timeSignature.numerator
                              ),
                              denominator: parseNumber(
                                String(denominator),
                                timeSignature.denominator
                              )
                            }));
                          }}
                        >
                          {TIME_SIGNATURE_OPTIONS.map((option) => (
                            <option
                              key={option.label}
                              value={`${option.numerator}/${option.denominator}`}
                            >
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
                          value={track.timeSignature.numerator}
                          onChange={(event) =>
                            updateRhythmTimeSignature(track.id, (timeSignature) => ({
                              ...timeSignature,
                              numerator: parseNumber(
                                event.target.value,
                                timeSignature.numerator
                              )
                            }))
                          }
                        />
                      </label>
                      <label>
                        Denominator
                        <input
                          type="number"
                          min={1}
                          max={32}
                          value={track.timeSignature.denominator}
                          onChange={(event) =>
                            updateRhythmTimeSignature(track.id, (timeSignature) => ({
                              ...timeSignature,
                              denominator: parseNumber(
                                event.target.value,
                                timeSignature.denominator
                              )
                            }))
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
                          value={track.density}
                          onChange={(event) =>
                            applyTrackUpdate(track.id, (nextTrack) =>
                              nextTrack.type === "rhythm"
                                ? {
                                    ...nextTrack,
                                    density: parseNumber(event.target.value, nextTrack.density)
                                  }
                                : nextTrack
                            )
                          }
                        />
                        <span>{track.density.toFixed(2)}</span>
                      </label>
                    </div>
                  )}

                  <div className="grid grid-4">
                    {track.type === "melodic" ? (
                      <label>
                        CV CC
                        <input
                          type="number"
                          min={0}
                          max={127}
                          value={track.outputs.cv ?? 0}
                          onChange={(event) =>
                            applyTrackUpdate(track.id, (nextTrack) =>
                              nextTrack.type === "melodic"
                                ? {
                                    ...nextTrack,
                                    outputs: {
                                      ...nextTrack.outputs,
                                      cv: parseNumber(
                                        event.target.value,
                                        nextTrack.outputs.cv ?? 0
                                      )
                                    }
                                  }
                                : nextTrack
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
                        value={track.outputs.gate}
                        onChange={(event) =>
                          applyTrackUpdate(track.id, (nextTrack) => ({
                            ...nextTrack,
                            outputs: {
                              ...nextTrack.outputs,
                              gate: parseNumber(event.target.value, nextTrack.outputs.gate)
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
                        value={track.outputs.control1}
                        onChange={(event) =>
                          applyTrackUpdate(track.id, (nextTrack) => ({
                            ...nextTrack,
                            outputs: {
                              ...nextTrack.outputs,
                              control1: parseNumber(
                                event.target.value,
                                nextTrack.outputs.control1
                              )
                            }
                          }))
                        }
                      />
                    </label>
                    <label>
                      Control 1 Polarity
                      <select
                        value={track.controlPolarities.control1}
                        onChange={(event) =>
                          applyTrackUpdate(track.id, (nextTrack) => ({
                            ...nextTrack,
                            controlPolarities: {
                              ...nextTrack.controlPolarities,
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
                        value={track.outputs.control2}
                        onChange={(event) =>
                          applyTrackUpdate(track.id, (nextTrack) => ({
                            ...nextTrack,
                            outputs: {
                              ...nextTrack.outputs,
                              control2: parseNumber(
                                event.target.value,
                                nextTrack.outputs.control2
                              )
                            }
                          }))
                        }
                      />
                    </label>
                    <label>
                      Control 2 Polarity
                      <select
                        value={track.controlPolarities.control2}
                        onChange={(event) =>
                          applyTrackUpdate(track.id, (nextTrack) => ({
                            ...nextTrack,
                            controlPolarities: {
                              ...nextTrack.controlPolarities,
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
                    <button onClick={() => randomizeOneTrack(track.id)}>
                      Randomize {track.name}
                    </button>
                  </div>

                  <div className="step-grid">
                    {track.steps.slice(0, track.length).map((step, index) => (
                      <details key={`${track.id}-${index}`} className="step-card step-detail">
                        <summary className="step-summary">
                          Step {index + 1} {step.active ? "• on" : "• off"}
                        </summary>
                        <div className="step-detail-content">
                          <label className="inline-checkbox">
                            On
                            <input
                              type="checkbox"
                              checked={step.active}
                              onChange={(event) =>
                                updateStep(track.id, index, (currentStep) => ({
                                  ...currentStep,
                                  active: event.target.checked,
                                  gateStrength:
                                    event.target.checked && !currentStep.active
                                      ? randomGateStrength()
                                      : currentStep.gateStrength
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
                                updateStep(track.id, index, (currentStep) => ({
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
                                updateStep(track.id, index, (currentStep) => ({
                                  ...currentStep,
                                  gateWidth: parseNumber(event.target.value, currentStep.gateWidth)
                                }))
                              }
                            />
                            <span>{step.gateWidth.toFixed(2)}</span>
                          </label>
                          <label>
                            Gate Strength
                            <input
                              type="range"
                              min={0}
                              max={1}
                              step={0.01}
                              value={step.gateStrength}
                              onChange={(event) =>
                                updateStep(track.id, index, (currentStep) => ({
                                  ...currentStep,
                                  gateStrength: parseNumber(
                                    event.target.value,
                                    currentStep.gateStrength
                                  )
                                }))
                              }
                            />
                            <span>{step.gateStrength.toFixed(2)}</span>
                          </label>
                          <label>
                            Ratchets
                            <input
                              type="number"
                              min={1}
                              max={8}
                              value={step.ratchetCount}
                              onChange={(event) =>
                                updateStep(track.id, index, (currentStep) => ({
                                  ...currentStep,
                                  ratchetCount: parseNumber(
                                    event.target.value,
                                    currentStep.ratchetCount
                                  )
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
                                updateStep(track.id, index, (currentStep) => ({
                                  ...currentStep,
                                  glide: event.target.checked
                                }))
                              }
                            />
                          </label>
                          {track.type === "melodic" ? (
                            <label>
                              CV
                              <input
                                type="number"
                                min={0}
                                max={127}
                                step={track.scale === "quartertone" ? 0.5 : 1}
                                value={step.cv}
                                onChange={(event) =>
                                  updateStep(track.id, index, (currentStep) => ({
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
                              min={track.controlPolarities.control1 === "bipolar" ? -1 : 0}
                              max={1}
                              step={0.01}
                              value={step.control1}
                              onChange={(event) =>
                                updateStep(track.id, index, (currentStep) => ({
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
                              min={track.controlPolarities.control2 === "bipolar" ? -1 : 0}
                              max={1}
                              step={0.01}
                              value={step.control2}
                              onChange={(event) =>
                                updateStep(track.id, index, (currentStep) => ({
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
                                updateStep(track.id, index, (currentStep) => ({
                                  ...currentStep,
                                  probability: parseNumber(
                                    event.target.value,
                                    currentStep.probability
                                  )
                                }))
                              }
                            />
                            <span>{step.probability.toFixed(2)}</span>
                          </label>
                        </div>
                      </details>
                    ))}
                  </div>
                </div>
              </details>
            );
          })}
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
