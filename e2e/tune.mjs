// A mock band tune in C minor, rendered to a 16-bit mono WAV.
// 100 bpm, 13 bars of 4/4 (31.2 s): bass, chords and a melody, all plucked tones.

const SR = 48000;
const BEAT = 60 / 100;
const BAR = 4 * BEAT;

// Chords as [bass, ...voicing] in MIDI. C harmonic minor: the G chord has B natural.
const CHORDS = {
  Cm: [36, 60, 63, 67],
  Fm: [41, 60, 65, 68],
  G: [43, 59, 62, 67],
  Ab: [44, 60, 63, 68],
  Eb: [39, 58, 63, 67],
  Bb: [46, 58, 62, 65],
};
export const PROGRESSION = ["Cm", "Fm", "G", "Cm", "Ab", "Eb", "Fm", "G", "Cm", "Bb", "Ab", "G", "Cm"];
export const KEY = "C minor";

// Melody scale: C natural minor, B natural over G.
const NATURAL = [0, 2, 3, 5, 7, 8, 10];
const OVER_G = [0, 2, 3, 5, 7, 8, 11];

const hz = (m) => 440 * 2 ** ((m - 69) / 12);

/** Add a plucked tone (decaying harmonics) to `out`. */
function pluck(out, midi, start, dur, amp, harmonics = 8, decay = 1.2) {
  const f = hz(midi);
  const i0 = Math.round(start * SR);
  const n = Math.min(out.length - i0, Math.round((dur + 0.15) * SR));
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    const attack = Math.min(1, t / 0.005);
    const release = t > dur ? Math.max(0, 1 - (t - dur) / 0.15) : 1;
    let v = 0;
    for (let h = 1; h <= harmonics && f * h < 8000; h++) {
      v += (Math.exp(-decay * t * Math.sqrt(h)) / h) * Math.sin(2 * Math.PI * f * h * t);
    }
    out[i0 + i] += amp * attack * release * v;
  }
}

export function renderTune() {
  const out = new Float32Array(Math.ceil((PROGRESSION.length * BAR + 0.2) * SR));
  let seed = 7;
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  let mel = 72;
  PROGRESSION.forEach((name, bar) => {
    const [bass, ...voicing] = CHORDS[name];
    const t0 = bar * BAR;
    for (const b of [0, 2]) {
      pluck(out, bass, t0 + b * BEAT, 2 * BEAT, 0.16, 8, 0.8);
      for (const m of voicing) pluck(out, m, t0 + b * BEAT, 2 * BEAT, 0.05);
    }
    const scale = name === "G" ? OVER_G : NATURAL;
    const chordPcs = voicing.map((m) => m % 12);
    for (let e = 0; e < 8; e++) {
      // On the beat: nearest chord tone; off the beat: a scale step up or down.
      const pcs = e % 2 === 0 ? chordPcs : scale;
      const step = e % 2 === 0 ? 0 : rand() < 0.5 ? -1 : 1;
      const candidates = [];
      for (let m = 67; m <= 84; m++) if (pcs.includes(m % 12)) candidates.push(m);
      candidates.sort((a, b) => Math.abs(a - mel - step * 2) - Math.abs(b - mel - step * 2));
      mel = candidates[Math.floor(rand() * Math.min(2, candidates.length))];
      pluck(out, mel, t0 + (e * BEAT) / 2, BEAT / 2, 0.07, 6, 2);
    }
  });
  // A little room noise.
  for (let i = 0; i < out.length; i++) out[i] += 0.002 * (rand() * 2 - 1);
  return out;
}

export function toWav(samples) {
  const buf = Buffer.alloc(44 + samples.length * 2);
  buf.write("RIFF", 0);
  buf.writeUInt32LE(36 + samples.length * 2, 4);
  buf.write("WAVEfmt ", 8);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20); // PCM
  buf.writeUInt16LE(1, 22); // mono
  buf.writeUInt32LE(SR, 24);
  buf.writeUInt32LE(SR * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write("data", 36);
  buf.writeUInt32LE(samples.length * 2, 40);
  let peak = 0;
  for (const v of samples) peak = Math.max(peak, Math.abs(v));
  const gain = peak > 0.9 ? 0.9 / peak : 1;
  samples.forEach((v, i) => buf.writeInt16LE(Math.round(v * gain * 32767), 44 + i * 2));
  return buf;
}
