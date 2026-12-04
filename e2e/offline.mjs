// Offline evaluation of the note pipeline, no browser: runs the app's per-frame
// analysis (FFT → peaks → per-semitone prominence → sustain → probabilities)
// over test tunes and noise-only clips, for several settings side by side.
//
//   npm run eval
//
// For each setting it reports: is the key right in each section of the
// C minor → D major tune (under pink noise, and with an off-key lead), what
// share of 8 s windows get the key right, and how high the top note reads
// when there is only noise (lower is better: those are false notes).

import { createServer } from "vite";
import { renderTune, SR } from "./tune.mjs";

const server = await createServer({ server: { middlewareMode: true }, logLevel: "error" });
const { findPeaks, magnitudeSpectrum } = await server.ssrLoadModule("/src/spectrum.ts");
const { probabilityFromTops, semitoneTops, evidenceFromTops, contrastFromTops, PC_MIDI_LO, PC_MIDI_HI } =
  await server.ssrLoadModule("/src/pitch.ts");
const { Sustain } = await server.ssrLoadModule("/src/sustain.ts");
const { chroma, rankKeys } = await server.ssrLoadModule("/src/key.ts");

const N = 8192;
const HOP = 800; // 60 frames per second at 48 kHz
const SLOT = 0.25;

function lcg(seed) {
  return () => (seed = (seed * 16807) % 2147483647) / 2147483647;
}

/** Car-like noise: low rumble, a little hiss, and short loud bursts. */
function carNoise(seconds) {
  const rand = lcg(9);
  const x = new Float32Array(Math.round(seconds * SR));
  let b = 0;
  for (let i = 0; i < x.length; i++) {
    b = 0.995 * b + 0.05 * (rand() * 2 - 1);
    x[i] = 0.3 * b + 0.01 * (rand() * 2 - 1);
  }
  for (let k = 0; k < seconds * 2.5; k++) {
    const at = Math.floor(rand() * (x.length - SR / 5));
    const d = Math.floor((0.03 + rand() * 0.08) * SR);
    for (let i = 0; i < d; i++) x[at + i] += 0.15 * (rand() * 2 - 1) * Math.sin((Math.PI * i) / d);
  }
  return x;
}

/** Peaks for every frame, computed once and shared by all settings. */
function framePeaks(x) {
  const frames = [];
  for (let s = N; s <= x.length; s += HOP) {
    const buf = x.subarray(s - N, s);
    let e = 0;
    for (let i = N - 2048; i < N; i++) e += buf[i] * buf[i];
    const loud = 10 * Math.log10(e / 2048 + 1e-20) > -55;
    frames.push({ t: (s / SR) * 1000, end: s / SR, peaks: loud ? findPeaks(magnitudeSpectrum(buf), SR, 38, 4100) : null });
  }
  return frames;
}

/**
 * The previous per-frame measure: each semitone's loudest peak (peaks within
 * 26 dB of the loudest) in dB above the frame's quietest such peak − 6 dB.
 */
function relativeTops(peaks) {
  const top = new Float32Array(PC_MIDI_HI - PC_MIDI_LO + 1);
  if (!peaks?.length) return top;
  const max = Math.max(...peaks.map((p) => p.mag));
  const used = peaks.filter((p) => p.mag >= max * 0.05);
  const dbs = used.map((p) => 20 * Math.log10(p.mag));
  const floor = Math.min(...dbs) - 6;
  used.forEach((p, i) => {
    const k = Math.round(69 + 12 * Math.log2(p.hz / 440)) - PC_MIDI_LO;
    if (k >= 0 && k < top.length) top[k] = Math.max(top[k], dbs[i] - floor);
  });
  return top;
}

/** Slot probabilities (mean per 0.25 s, silence = 0) for one setting. */
function slots(frames, cfg) {
  const sus = cfg.hold ? new Sustain(PC_MIDI_HI - PC_MIDI_LO + 1, cfg.hold, cfg.share) : null;
  const out = [];
  const relSus = cfg.hybrid && cfg.relHold ? new Sustain(PC_MIDI_HI - PC_MIDI_LO + 1, cfg.relHold, 0.75) : null;
  for (const f of frames) {
    let tops = cfg.relative ? relativeTops(f.peaks) : semitoneTops(f.peaks ?? [], 440, PC_MIDI_LO, PC_MIDI_HI, cfg.minProm);
    if (sus) tops = sus.push(f.t, tops);
    let p;
    if (!f.peaks) p = new Float32Array(12);
    else if (cfg.hybrid) {
      // Shape from the graded relative measure, confidence from sustained prominence.
      let rel = relativeTops(f.peaks);
      if (relSus) rel = relSus.push(f.t, rel);
      p = evidenceFromTops(rel);
      const max = Math.max(...p);
      const conf = 1 - Math.exp(-contrastFromTops(tops) / cfg.scale);
      for (let i = 0; i < 12; i++) p[i] = max > 0 ? (p[i] / max) * conf : 0;
    } else p = probabilityFromTops(tops, tops);
    const j = Math.floor(f.end / SLOT);
    out[j] ??= { sum: new Float32Array(12), n: 0 };
    for (let i = 0; i < 12; i++) out[j].sum[i] += p[i];
    out[j].n++;
  }
  return out.map((s) => (s ? Array.from(s.sum, (v) => v / s.n) : new Array(12).fill(0)));
}

const tunes = [
  { label: "−6 dB", ...renderTune("c-minor-to-d-major", -6) },
  { label: "−12 dB", ...renderTune("c-minor-to-d-major", -12) },
  { label: "−6 dB + lead", ...renderTune("c-minor-to-d-major", -6, { offKey: 0.3, perBeat: 4 }) },
].map((t) => ({ ...t, frames: framePeaks(t.samples) }));
const noises = [
  { label: "car noise", frames: framePeaks(carNoise(10)) },
  { label: "pink noise", frames: framePeaks(renderTune("c-minor", -40).samples.map((v, i, a) => v)) },
];
// Pure pink noise: render a tune at +∞ noise by scaling the music away.
{
  const r = renderTune("c-minor", -60);
  noises[1].frames = framePeaks(r.samples);
}

const configs = [
  { name: "old: relative, per frame", relative: true, hold: 0 },
  { name: "old: relative, hold 200 75 %", relative: true, hold: 200, share: 0.75 },
  { name: "per frame, prom ≥ 8", minProm: 8, hold: 0 },
  { name: "hold 200 min, prom ≥ 8", minProm: 8, hold: 200, share: 1 },
  { name: "hold 200 75 %, prom ≥ 8", minProm: 8, hold: 200, share: 0.75 },
  { name: "hybrid, conf hold 200, /10", hybrid: true, minProm: 8, hold: 200, share: 0.75, scale: 10 },
  { name: "hybrid, conf hold 200, /5", hybrid: true, minProm: 8, hold: 200, share: 0.75, scale: 5 },
  { name: "hybrid, conf prom 6, /5", hybrid: true, minProm: 6, hold: 200, share: 0.75, scale: 5 },
  { name: "hybrid + rel hold, /5 (app)", hybrid: true, relHold: 200, minProm: 8, hold: 200, share: 0.75, scale: 5 },
];

console.log("setting".padEnd(26), tunes.map((t) => t.label.padEnd(22)).join(""), noises.map((n) => n.label.padEnd(12)).join(""));
for (const cfg of configs) {
  const cells = [];
  for (const t of tunes) {
    const sl = slots(t.frames, cfg);
    const secs = t.sections.map((s, i) => ({ key: s.key, from: s.at, to: t.sections[i + 1]?.at ?? t.seconds }));
    let right = 0;
    for (const s of secs) {
      const part = sl.slice(Math.ceil((s.from + 1) / SLOT), Math.floor((s.to - 1) / SLOT));
      right += rankKeys(chroma(part.flat()))[0].name === s.key ? 1 : 0;
    }
    let ok = 0;
    let tot = 0;
    const w = 8 / SLOT;
    for (let j = w; j <= sl.length; j += 4) {
      const t0 = (j - w) * SLOT;
      const t1 = j * SLOT;
      const s = secs.find((s) => t0 >= s.from && t1 <= s.to);
      if (!s) continue;
      tot++;
      if (rankKeys(chroma(sl.slice(j - w, j).flat()))[0].name === s.key) ok++;
    }
    cells.push(`${right}/${secs.length} keys, ${Math.round((100 * ok) / tot)} % 8 s`.padEnd(22));
  }
  for (const n of noises) {
    const sl = slots(n.frames, cfg).slice(2);
    const top = sl.reduce((a, s) => a + Math.max(...s), 0) / sl.length;
    cells.push(`top ${top.toFixed(2)}`.padEnd(12));
  }
  console.log(cfg.name.padEnd(26), cells.join(""));
}
await server.close();
