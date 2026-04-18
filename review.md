# Performance Review: standalone_sequencer

## Summary

The codebase is well-structured and clean. The core sequencer logic is
sound, but there are several performance issues — ranging from critical
(timing accuracy) to moderate (UI responsiveness) — that can be fixed
without giving up any control.

---

## Critical: MIDI Timing — Replace `setTimeout` with Web MIDI Timestamps

**Files:** `src/core/sequencer.ts` (`scheduleMessage`, `scheduleStepEvent`)

**Problem:**  
Every scheduled MIDI event spawns a `setTimeout`. At 120 BPM with 6
tracks, 1/16 subdivision, and up to 8 ratchets each, a single tick can
fire 50+ timers. JavaScript timers are coarse (browser throttles them)
and have jitter of ±5–20 ms — well above musical tolerance.

**Fix:**  
Use the Web MIDI API's built-in timestamp argument:
`output.send(data, audioContextTimestamp)`. This hands timing to the
browser's audio thread, achieving sub-millisecond accuracy. Keep the
`setInterval` tick for the lookahead scheduling loop, but replace the
inner `setTimeout` dispatches with timestamped sends.

```ts
// Instead of:
setTimeout(() => this.onMessage({ trackId, atMs, data }), delay);

// Pass atMs as a DOMHighResTimeStamp to MidiRouter.sendRaw:
output.send(data, atMs);  // atMs already in ms; matches performance.now() epoch
```

The `onStep` visual callback can still use `setTimeout` since it only
drives UI. The MIDI path is where timing precision matters.

---

## Critical: External Clock Out Fires Per Track, Not Globally

**File:** `src/core/sequencer.ts` (line 234–236 in `scheduleTrackStep`)

**Problem:**  
`scheduleRealtimeMessage(track.id, 0xf8, atMs)` is called once per
track per step. With 6 tracks all running at 1/16, you send 6 MIDI
clock ticks per musical step instead of 1. Downstream gear will receive
multiply-clocked tempo and run at 6× the intended rate (or
error/ignore).

MIDI clock (`0xf8`) is a global realtime message and should be sent
once per clock tick by the engine, not duplicated per track.

**Fix:**  
Remove the per-track clock dispatch from `scheduleTrackStep`. Handle
clock-out at the engine level — compute 24 PPQN from BPM and schedule
those globally alongside the track ticks.

---

## High: React Re-renders on Every Sequencer Step

**File:** `src/App.tsx` (lines 116–131)

**Problem:**  
`setTrackCurrentStepById` and `setTrackOutputById` are called from the
`onStep` callback on every sequencer step. Since the whole app lives in
a single monolithic `App` component with no memoization, each step
event triggers a full re-render of every track, every step control, and
every label — at up to 12+ renders/second per track.

**Fix (two-part):**

1. **Split into child components and memoize them.** Extract `TrackVisual`,
   `TrackControls`, and `StepGrid` into separate components wrapped with
   `React.memo`. Step-level indicator updates will then only re-render
   the specific track visual, not the full app.

2. **Batch the step-event state.** Use a single `useRef` to hold the
   current-step map and only call `setState` at a lower rate (e.g., via
   `requestAnimationFrame`) for the visual playhead. MIDI accuracy is
   already handled on the engine side; visual lag of ~16 ms is
   imperceptible.

```tsx
// Replace the frequent setTrackCurrentStepById calls with a ref:
const pendingStepRef = useRef<Record<number, number>>({});

// In onStep callback (no setState):
pendingStepRef.current[stepEvent.trackId] = stepEvent.stepIndex;

// Drain into state via rAF:
useEffect(() => {
  let frameId: number;
  const loop = () => {
    setTrackCurrentStepById((prev) => ({ ...prev, ...pendingStepRef.current }));
    frameId = requestAnimationFrame(loop);
  };
  frameId = requestAnimationFrame(loop);
  return () => cancelAnimationFrame(frameId);
}, []);
```

---

## High: `sanitizeTrack` Called on Every UI Interaction

**Files:** `src/App.tsx` (`applyTrackUpdate`, `setTrackMuted`),  
`src/core/state.ts` (`morphTrack`), `src/core/random.ts` (`randomizeTrack`, `randomizeStepForTrack`)

**Problem:**  
`sanitizeTrack` maps and clamps all 64 steps (`MAX_STEPS`) on every
call. It is invoked for every single control change — moving a slider,
typing in a name field, toggling a checkbox — making it O(64) on what
should be O(1) interactions. It is also called inside `randomizeTrack`
both at the start (on `inputTrack`) and at the end (on the result),
doubling the work.

**Fix:**

- In `applyTrackUpdate`, only call `sanitizeTrack` when structural
  fields (length, cvRange, scale, timeSignature) change, not for every
  update.
- For single-step changes (`updateStep`), sanitize just the one step
  using `sanitizeStep` (make it exported) rather than the entire track.
- Remove the redundant opening `sanitizeTrack(inputTrack)` call in
  `randomizeTrack` — the function already produces valid output and
  sanitizes the result before returning.

---

## High: `generateScaleValues` Called Per Step During Randomization

**File:** `src/core/random.ts` (`randomMelodicCvForStep`, `randomizeTrack`)

**Problem:**  
`randomMelodicCvForStep` calls `generateScaleValues(rangeMin, rangeMax, track.scale)`
on every step index during single-step randomization. In `randomizeTrack`
this is avoided for the bulk path, but `randomMelodicCvForStep` is
exposed publicly and will re-generate the scale values every call if
used in a loop.

`generateScaleValues` itself iterates over multiple octaves and uses a
`Set` + sort — not expensive in isolation, but called 64 times it adds
up.

**Fix:**  
Accept an optional pre-computed `scaleValues` parameter, or memoize
with a simple keyed cache:

```ts
const scaleCache = new Map<string, number[]>();

export const generateScaleValues = (min: number, max: number, scale: ScaleName): number[] => {
  const key = `${scale}:${min}:${max}`;
  if (scaleCache.has(key)) return scaleCache.get(key)!;
  const result = computeScaleValues(min, max, scale);
  scaleCache.set(key, result);
  return result;
};
```

Since `min`, `max`, and `scale` are all bounded/finite values, the
cache stays small.

---

## Medium: `applyRatchets` Sorts `activeIndices` Inside a Loop

**File:** `src/core/random.ts` (`applyRatchets`, lines 122–132)

**Problem:**  
For each of the `targetCount` ratchet slots, a full `.slice().sort()`
is performed on `activeIndices`. This is O(n log n × targetCount). With
a 64-step track at high ratchet percentage this is avoidable.

**Fix:**  
Use a greedy nearest-neighbor approach with a sorted array and binary
search to find the closest available index in O(log n), or pre-sort
once and walk linearly:

```ts
// Sort once outside the loop:
const sortedActive = activeIndices.slice().sort((a, b) => a - b);

// Inside loop: binary search for nearest unused index
```

Alternatively, shuffle `activeIndices` once and pick sequentially —
simpler and O(n).

---

## Medium: `deepClone` Used for Shallow Objects in `morphTrack`

**File:** `src/core/state.ts` (`morphTrack`, lines 166–170, 195–199)

**Problem:**  
`deepClone(b.outputs)` and `deepClone(b.controlPolarities)` are called
in `morphTrack`. These objects are one level deep (plain key→primitive
maps). `structuredClone` (used inside `deepClone`) is more expensive
than a spread for shallow objects.

**Fix:**  
Use object spread for flat objects:

```ts
outputs: amount >= 0.5 ? { ...b.outputs } : { ...a.outputs },
controlPolarities: amount >= 0.5 ? { ...b.controlPolarities } : { ...a.controlPolarities },
timeSignature: amount >= 0.5 ? { ...b.timeSignature } : { ...a.timeSignature },
```

---

## Medium: `subdivisionToBeats` Is Duplicated

**Files:** `src/core/sequencer.ts` (line 20), `src/core/random.ts` (line 140)

**Problem:**  
The exact same `subdivisionToBeats` switch statement exists in two
files. This is a maintenance risk (a fix in one won't apply to the
other) and forces both modules to do the same lookup work
independently.

**Fix:**  
Move `subdivisionToBeats` to `src/core/utils.ts` and import it in both
places.

---

## Low: `mapGateToMidi` Called With Constant Arguments in a Ratchet Loop

**File:** `src/core/sequencer.ts` (lines 217–228)

**Problem:**  
`mapGateToMidi(true)` and `mapGateToMidi(false)` return `127` and `0`
respectively — constants. They are called on every ratchet iteration
inside the hot scheduling loop.

**Fix:**  
Inline the constants or hoist them:

```ts
const GATE_ON_MIDI = 127;   // mapGateToMidi(true)
const GATE_OFF_MIDI = 0;    // mapGateToMidi(false)
```

This is micro-optimization but removes function call overhead from the
most-executed code path.

---

## Low: `quantizeToScale` Linear Scan Instead of Binary Search

**File:** `src/core/scales.ts` (`quantizeToScale`)

**Problem:**  
Finding the nearest note iterates through all values with `forEach`.
Since `generateScaleValues` returns a sorted array, a binary search
would be O(log n) instead of O(n).

**Fix:**

```ts
export const quantizeToScale = (value: number, scale: ScaleName, min: number, max: number): number => {
  const values = generateScaleValues(min, max, scale);
  if (values.length === 0) return clamp(value, min, max);
  let lo = 0, hi = values.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (values[mid] < value) lo = mid + 1; else hi = mid;
  }
  const candidates = [values[lo - 1], values[lo]].filter(Boolean) as number[];
  return candidates.reduce((best, v) =>
    Math.abs(v - value) < Math.abs(best - value) ? v : best
  );
};
```

---

## Low: Step Grid Renders All Steps Without Virtualization

**File:** `src/App.tsx` (lines 1231–1383)

**Problem:**  
`track.steps.slice(0, track.length).map(...)` renders every step as a
`<details>` element with 6–8 form controls each. With 6 tracks × up to
64 steps = potentially 384 expanded step cards, the initial DOM is
large. Most are collapsed, but the elements still exist in the DOM.

**Fix:**  
Add lazy rendering: only render step detail content when the `<details>`
element is open. Use the `<details>` `onToggle` event to track open
state per step and conditionally render the interior form:

```tsx
const [openSteps, setOpenSteps] = useState<Set<string>>(new Set());

<details
  onToggle={(e) => {
    const key = `${track.id}-${index}`;
    setOpenSteps((prev) => {
      const next = new Set(prev);
      (e.currentTarget as HTMLDetailsElement).open ? next.add(key) : next.delete(key);
      return next;
    });
  }}
>
  <summary>Step {index + 1}</summary>
  {openSteps.has(`${track.id}-${index}`) && <StepDetailContent ... />}
</details>
```

---

## Summary Table

| Issue | File(s) | Severity | Impact |
|---|---|---|---|
| `setTimeout` for MIDI — use Web MIDI timestamps | `sequencer.ts` | **Critical** | Timing accuracy |
| External clock out fires per track | `sequencer.ts` | **Critical** | MIDI correctness |
| Full App re-render on every step event | `App.tsx` | **High** | UI jank / CPU |
| `sanitizeTrack` called on every interaction | `App.tsx`, `state.ts`, `random.ts` | **High** | UI responsiveness |
| `generateScaleValues` called per step | `random.ts`, `scales.ts` | **High** | Randomization cost |
| `applyRatchets` sorts inside loop | `random.ts` | **Medium** | Randomization cost |
| `deepClone` on shallow objects in morph | `state.ts` | **Medium** | Snapshot/morph cost |
| `subdivisionToBeats` duplicated | `sequencer.ts`, `random.ts` | **Medium** | Maintenance risk |
| `mapGateToMidi` called with constants in hot loop | `sequencer.ts` | **Low** | Minor CPU |
| `quantizeToScale` linear scan | `scales.ts` | **Low** | Minor CPU |
| Step grid renders all steps in DOM | `App.tsx` | **Low** | DOM size / memory |
