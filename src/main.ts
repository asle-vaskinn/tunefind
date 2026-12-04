import { meterFraction, rms, toDb } from "./level";
import {
  NOTE_NAMES,
  a4FromCents,
  centsFromVector,
  hzToMidi,
  midiToName,
  pitchClassProfile,
  semitoneLevels,
  tuningVector,
  yin,
} from "./pitch";
import { Roll } from "./roll";
import { findPeaks, magnitudeSpectrum } from "./spectrum";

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
const roll = new Roll($<HTMLCanvasElement>("roll"), 28, 88); // E1..E6

const pcBars = NOTE_NAMES.map((name) => {
  const pc = document.createElement("div");
  pc.className = "pc";
  pc.innerHTML = `<div class="bar"><div></div></div><span>${name}</span>`;
  $("pcs").append(pc);
  return pc.querySelector(".bar div") as HTMLDivElement;
});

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
    let levels: Float32Array | null = null;
    const nextPcs = new Float32Array(12);
    if (loud) {
      const peaks = findPeaks(magnitudeSpectrum(buf), sr, 38, 4000);
      const v = tuningVector(peaks);
      tuning = { x: tuning.x * TUNING_DECAY + v.x, y: tuning.y * TUNING_DECAY + v.y };
      if (Math.hypot(tuning.x, tuning.y) > 500) a4 = a4FromCents(centsFromVector(tuning));
      nextPcs.set(pitchClassProfile(peaks, a4));
      levels = semitoneLevels(peaks, a4, roll.midiLo, roll.midiHi);
    }
    for (let i = 0; i < 12; i++) {
      pcs[i] = PCS_SMOOTHING * pcs[i] + (1 - PCS_SMOOTHING) * nextPcs[i];
      pcBars[i].style.height = `${pcs[i] * 100}%`;
    }
    a4Text.textContent = a4.toFixed(1);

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

new ResizeObserver(() => roll.resize()).observe($("roll"));
