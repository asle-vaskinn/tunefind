import { meterFraction, rms, toDb } from "./level";
import {
  NOTE_NAMES,
  a4FromCents,
  centsFromVector,
  hzToMidi,
  midiToName,
  PC_MIDI_HI,
  PC_MIDI_LO,
  levelTops,
  probabilityFromTops,
  semitoneLevels,
  semitoneTops,
  tuningVector,
  yin,
} from "./pitch";
import { RAMP_GRADIENT, WindowView, type Frame } from "./heatmap";
import { chroma } from "./key";
import { MAX_SCORE, SCALE_TYPES, rankScales, type ScaleFit } from "./scale";
import { Roll } from "./roll";
import { findPeaks, magnitudeSpectrum } from "./spectrum";
import { Sustain } from "./sustain";
import { NoteWindow, PCS, SLOT_MS, SLOTS } from "./window";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const fill = $<HTMLDivElement>("fill");
const peak = $<HTMLDivElement>("peak");
const dbText = $<HTMLSpanElement>("db");
const a4Text = $<HTMLElement>("a4");
const lowNote = $<HTMLDivElement>("lowNote");
const lowCents = $<HTMLSpanElement>("lowCents");
const lowHz = $<HTMLSpanElement>("lowHz");
const button = $<HTMLButtonElement>("toggle");
const status = $<HTMLParagraphElement>("status");
const roll = new Roll($<HTMLCanvasElement>("roll"), $<HTMLCanvasElement>("lanes"), 28, 88); // E1..E6
const scalesEl = $<HTMLDivElement>("scales");
const noteWindow = new NoteWindow(SLOTS, SLOT_MS);
/** Only what lasts 200 ms counts as a note, so noise bursts and random noise peaks drop out. */
const pcSustain = new Sustain(PC_MIDI_HI - PC_MIDI_LO + 1);
const levelSustain = new Sustain(PC_MIDI_HI - PC_MIDI_LO + 1);
const rollSustain = new Sustain(roll.rows);
const heat = new WindowView($<HTMLCanvasElement>("heat"), SLOTS, SLOT_MS / 1000);
const heatTip = $<HTMLDivElement>("heatTip");
const freezeBtn = $<HTMLButtonElement>("freeze");
const saveBtn = $<HTMLButtonElement>("save");
$("ramp").style.background = RAMP_GRADIENT;

/** A still copy of the window, shown and saved while frozen. */
interface Snapshot extends Frame {
  a4: number;
  at: Date;
}
let frozen: Snapshot | null = null;
let liveA4 = 440;

const pcBars = NOTE_NAMES.map((name) => {
  const pc = document.createElement("div");
  pc.className = "pc";
  pc.innerHTML = `<div class="bar"><div></div></div><span>${name}</span>`;
  $("pcs").append(pc);
  return pc.querySelector(".bar div") as HTMLDivElement;
});

const SCALES_EVERY_MS = 1000;
/** Fit relative to the best is raised to this power, so the top few cells light up and the rest fade. */
const GRID_CONTRAST = 8;
/** Scales ranked over the window, the one tapped to keep (null: follow the best), and when they were ranked. */
let scales: ScaleFit[] = [];
let pinned: string | null = null;
let scalesAt = -Infinity;

/** The grid is built once: rows are tonics, columns scale types. Only numbers and colours change. */
const cells = new Map<string, HTMLButtonElement>();
scalesEl.append(document.createElement("span"));
for (const t of SCALE_TYPES) {
  const col = document.createElement("span");
  col.className = "col";
  col.textContent = t.short;
  col.title = t.name;
  scalesEl.append(col);
}
NOTE_NAMES.forEach((tonic) => {
  const row = document.createElement("span");
  row.className = "row";
  row.textContent = tonic;
  scalesEl.append(row);
  for (const t of SCALE_TYPES) {
    const name = `${tonic} ${t.name}`;
    const b = document.createElement("button");
    b.type = "button";
    b.className = "cell";
    b.setAttribute("aria-label", name);
    b.title = name;
    b.textContent = "–";
    b.addEventListener("click", () => {
      pinned = pinned === name ? null : name;
      renderScales();
    });
    cells.set(name, b);
    scalesEl.append(b);
  }
});

function updateScales(matrix: Float32Array) {
  scales = rankScales(chroma(matrix));
  renderScales();
}

function renderScales() {
  const best = scales[0];
  const selected = scales.find((s) => s.name === pinned) ?? best ?? null;
  for (const [name, b] of cells) {
    b.setAttribute("aria-pressed", String(name === pinned));
    if (!best) {
      b.textContent = "–";
      b.style.setProperty("--a", "0");
      b.classList.remove("lit", "warm");
      b.classList.remove("selected");
    }
  }
  for (const s of scales) {
    const b = cells.get(s.name)!;
    b.textContent = String(Math.round((100 * Math.max(0, s.score)) / MAX_SCORE));
    const rel = best.score > 0 ? Math.max(0, s.score) / best.score : 0;
    const glow = rel ** GRID_CONTRAST;
    b.style.setProperty("--a", glow.toFixed(3));
    b.classList.toggle("lit", glow >= 0.6);
    b.classList.toggle("warm", glow >= 0.15 && glow < 0.6);
    b.classList.toggle("selected", s === selected);
  }
  roll.setScale(selected && { pcs: selected.pcs, tonic: selected.tonic });
}

const PEAK_HOLD_MS = 1000;
const PEAK_FALL_PER_FRAME = 0.01;
const METER_WINDOW = 2048;
const SPECTRUM_SIZE = 8192;
/** Below this level nothing is analysed (room noise). */
const GATE_DB = -55;
/** Low band: lowpass, then decimate to about 12 kHz for YIN. */
const LOW_CUTOFF_HZ = 320;
const LOW_MIN_CLARITY = 0.8;
const LOW_STABLE_FRAMES = 3;
const LOW_HOLD_MS = 300;
/** Per-frame decay of the running tuning estimate (≈ 5–10 s memory at 60 fps). */
const TUNING_DECAY = 0.997;
const PCS_SMOOTHING = 0.6;

let ctx: AudioContext | null = null;
let stream: MediaStream | null = null;
let frame = 0;

function setStatus(text: string, isError = false) {
  status.textContent = text;
  status.classList.toggle("error", isError);
}

function resetReadouts() {
  fill.style.height = "0%";
  peak.style.bottom = "0%";
  dbText.textContent = "–∞";
  a4Text.textContent = "440.0";
  lowNote.textContent = "–";
  lowCents.innerHTML = "&nbsp;";
  lowHz.textContent = "– Hz";
  pcBars.forEach((b) => (b.style.height = "0%"));
  roll.clear();
  pinned = null;
  scalesAt = -Infinity;
  updateScales(new Float32Array(SLOTS * PCS));
}

function snapshot(): Snapshot {
  return { matrix: noteWindow.matrix(), current: null, progress: 0, a4: liveA4, at: new Date() };
}

function setFrozen(on: boolean) {
  frozen = on ? snapshot() : null;
  freezeBtn.setAttribute("aria-pressed", String(on));
  freezeBtn.textContent = on ? "Live" : "Freeze";
  if (frozen) {
    heat.draw(frozen);
    updateScales(frozen.matrix);
  }
}

/** Download the window (frozen copy, or the live one) as JSON: 120 slots × 12 probabilities. */
function save() {
  const snap = frozen ?? snapshot();
  const probabilities: number[][] = [];
  for (let j = 0; j < SLOTS; j++) {
    probabilities.push(Array.from(snap.matrix.subarray(j * PCS, j * PCS + PCS), (v) => Math.round(v * 1000) / 1000));
  }
  const data = {
    format: "tunefind-window/1",
    capturedAt: snap.at.toISOString(),
    slotSeconds: SLOT_MS / 1000,
    slots: SLOTS,
    a4: Math.round(snap.a4 * 10) / 10,
    pitchClasses: NOTE_NAMES,
    order: "probabilities[slot][pitchClass], slot 0 = oldest (30 s ago), last = newest",
    probabilities,
  };
  const url = URL.createObjectURL(new Blob([JSON.stringify(data)], { type: "application/json" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = `tunefind-${snap.at.toISOString().replace(/[:.]/g, "-")}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function start() {
  if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
    setStatus("Microphone needs HTTPS. Open the tunnel URL, not the LAN IP.", true);
    return;
  }
  try {
    // Turn off voice processing so we see the raw sound.
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    });
  } catch (err) {
    const name = (err as DOMException).name;
    setStatus(
      name === "NotAllowedError"
        ? "Microphone access denied. Allow it in Settings › Safari › Microphone."
        : `Could not open microphone: ${name}`,
      true,
    );
    return;
  }

  noteWindow.clear();
  pcSustain.clear();
  levelSustain.clear();
  rollSustain.clear();
  setFrozen(false);
  heat.clear();
  freezeBtn.disabled = false;
  saveBtn.disabled = false;

  ctx = new AudioContext();
  await ctx.resume();
  const sr = ctx.sampleRate;
  const source = ctx.createMediaStreamSource(stream);

  const analyser = ctx.createAnalyser();
  analyser.fftSize = SPECTRUM_SIZE;
  source.connect(analyser);
  const buf = new Float32Array(SPECTRUM_SIZE);

  const lowpass = ctx.createBiquadFilter();
  lowpass.type = "lowpass";
  lowpass.frequency.value = LOW_CUTOFF_HZ;
  const lowAnalyser = ctx.createAnalyser();
  lowAnalyser.fftSize = 8192;
  source.connect(lowpass).connect(lowAnalyser);
  const lowBuf = new Float32Array(lowAnalyser.fftSize);
  const decim = Math.max(1, Math.round(sr / 12000));
  const lowSr = sr / decim;
  const lowDec = new Float32Array(Math.floor(lowBuf.length / decim));

  let peakPos = 0;
  let peakAt = 0;
  let tuning = { x: 0, y: 0 };
  let a4 = 440;
  let pcs = new Float32Array(12);
  let candidate: number | null = null;
  let candidateFrames = 0;
  let shown: { midi: number; hz: number } | null = null;
  let shownAt = 0;

  const tick = (now: number) => {
    analyser.getFloatTimeDomainData(buf);
    const db = toDb(rms(buf.subarray(SPECTRUM_SIZE - METER_WINDOW)));
    const pos = meterFraction(db);
    if (pos >= peakPos) {
      peakPos = pos;
      peakAt = now;
    } else if (now - peakAt > PEAK_HOLD_MS) {
      peakPos = Math.max(pos, peakPos - PEAK_FALL_PER_FRAME);
    }
    fill.style.height = `${pos * 100}%`;
    peak.style.bottom = `${peakPos * 100}%`;
    dbText.textContent = Number.isFinite(db) ? db.toFixed(1) : "–∞";

    const loud = db > GATE_DB;
    let peaks: ReturnType<typeof findPeaks> = [];
    if (loud) {
      peaks = findPeaks(magnitudeSpectrum(buf), sr, 38, 4100);
      const v = tuningVector(peaks);
      tuning = { x: tuning.x * TUNING_DECAY + v.x, y: tuning.y * TUNING_DECAY + v.y };
      if (Math.hypot(tuning.x, tuning.y) > 500) a4 = a4FromCents(centsFromVector(tuning));
    }
    // Per semitone: prominence above the local noise floor, kept only where it lasts.
    // Quiet frames push zeros, so a gap breaks a note.
    const tops = pcSustain.push(now, semitoneTops(peaks, a4));
    const graded = levelSustain.push(now, levelTops(peaks, a4));
    const levels = rollSustain.push(now, semitoneLevels(peaks, a4, roll.midiLo, roll.midiHi));
    const nextPcs = probabilityFromTops(graded, tops);
    for (let i = 0; i < 12; i++) {
      pcs[i] = PCS_SMOOTHING * pcs[i] + (1 - PCS_SMOOTHING) * nextPcs[i];
      pcBars[i].style.height = `${pcs[i] * 100}%`;
    }
    a4Text.textContent = a4.toFixed(1);
    liveA4 = a4;

    // Lowest note: YIN on the low band, shown once it holds for a few frames.
    lowAnalyser.getFloatTimeDomainData(lowBuf);
    for (let i = 0; i < lowDec.length; i++) lowDec[i] = lowBuf[i * decim];
    const reading = loud && toDb(rms(lowDec)) > GATE_DB ? yin(lowDec, lowSr) : null;
    if (reading && reading.clarity >= LOW_MIN_CLARITY) {
      const midi = Math.round(hzToMidi(reading.hz, a4));
      candidateFrames = midi === candidate ? candidateFrames + 1 : 1;
      candidate = midi;
      if (candidateFrames >= LOW_STABLE_FRAMES) {
        shown = { midi, hz: reading.hz };
        shownAt = now;
      }
    } else {
      candidate = null;
      candidateFrames = 0;
    }
    if (shown && now - shownAt > LOW_HOLD_MS) shown = null;

    // Data window: this frame's probability per pitch class, into the current 0.25 s slot.
    const low = reading && reading.clarity >= LOW_MIN_CLARITY ? { midi: hzToMidi(reading.hz, a4), clarity: reading.clarity } : null;
    noteWindow.add(now, loud ? probabilityFromTops(graded, tops, low) : null);
    if (!frozen) heat.draw({ matrix: noteWindow.matrix(), current: noteWindow.current(), progress: noteWindow.progress(now) });
    if (!frozen && now - scalesAt >= SCALES_EVERY_MS) {
      scalesAt = now;
      updateScales(noteWindow.matrix());
    }

    if (shown) {
      const c = Math.round((hzToMidi(shown.hz, a4) - shown.midi) * 100);
      lowNote.textContent = midiToName(shown.midi);
      lowCents.textContent = `${c > 0 ? "+" : c < 0 ? "−" : "±"}${Math.abs(c)} cents`;
      lowHz.textContent = `${shown.hz.toFixed(1)} Hz`;
    } else {
      lowNote.textContent = "–";
      lowCents.innerHTML = "&nbsp;";
      lowHz.textContent = "– Hz";
    }

    roll.push(levels, shown?.midi ?? null);
    frame = requestAnimationFrame(tick);
  };
  frame = requestAnimationFrame(tick);

  button.textContent = "Stop";
  setStatus("Listening");
}

async function stop() {
  cancelAnimationFrame(frame);
  stream?.getTracks().forEach((t) => t.stop());
  await ctx?.close();
  stream = null;
  ctx = null;
  resetReadouts();
  button.textContent = "Start";
  setStatus("");
}

button.addEventListener("click", () => {
  button.disabled = true;
  (ctx ? stop() : start()).finally(() => (button.disabled = false));
});

freezeBtn.addEventListener("click", () => setFrozen(!frozen));
saveBtn.addEventListener("click", save);

function showTip(e: PointerEvent) {
  const r = heat.canvas.getBoundingClientRect();
  const cell = heat.cellAt(e.clientX - r.left, e.clientY - r.top);
  if (!cell) {
    heatTip.hidden = true;
    return;
  }
  heatTip.hidden = false;
  heatTip.textContent = `${NOTE_NAMES[cell.pc]} · ${cell.ageSec.toFixed(1)} s ago · ${Math.round(cell.value * 100)} %`;
  heatTip.style.left = `${e.clientX - r.left}px`;
  heatTip.style.top = `${e.clientY - r.top}px`;
}
heat.canvas.addEventListener("pointermove", showTip);
heat.canvas.addEventListener("pointerdown", showTip);
heat.canvas.addEventListener("pointerleave", () => (heatTip.hidden = true));

new ResizeObserver(() => roll.resize()).observe($("roll"));
new ResizeObserver(() => heat.resize()).observe(heat.canvas);
