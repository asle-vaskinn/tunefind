// Mock band tunes rendered to 16-bit mono WAV: bass, chords and a melody, all
// plucked tones, 100 bpm 4/4, optionally under pink noise at a given SNR.

export const SR = 48000;
const BEAT = 60 / 100;
export const BAR = 4 * BEAT;

// Chords as [bass, ...voicing] in MIDI.
const CHORDS = {
  // C minor (harmonic minor: the G chord has B natural)
  Cm: [36, 60, 63, 67],
  Fm: [41, 60, 65, 68],
  G: [43, 59, 62, 67],
  Ab: [44, 60, 63, 68],
  Eb: [39, 58, 63, 67],
  Bb: [46, 58, 62, 65],
  // D major
  D: [38, 62, 66, 69],
  Dmaj7: [38, 61, 66, 69],
  Gmaj: [43, 62, 67, 71],
  Em7: [40, 62, 67, 71],
  Bm: [47, 62, 66, 71],
  A7: [45, 61, 64, 67],
};

/** Melody scales, as pitch classes. */
const C_MINOR = [0, 2, 3, 5, 7, 8, 10];
const C_HARMONIC = [0, 2, 3, 5, 7, 8, 11];
const D_MAJOR = [2, 4, 6, 7, 9, 11, 1];

/**
 * Each tune is a list of sections; a section is a key, its melody scale and
 * its bars. `scaleFor` lets one chord use a different scale (B natural over G).
 */
export const TUNES = {
  "c-minor": [
    {
      key: "C minor",
      scale: C_MINOR,
      scaleFor: { G: C_HARMONIC },
      bars: ["Cm", "Fm", "G", "Cm", "Ab", "Eb", "Fm", "G", "Cm", "Bb", "Ab", "G", "Cm"],
    },
  ],
  // C minor for 8 bars, then straight into D major for 8 bars.
  "c-minor-to-d-major": [
    {
      key: "C minor",
      scale: C_MINOR,
      scaleFor: { G: C_HARMONIC },
      bars: ["Cm", "Fm", "G", "Cm", "Ab", "Fm", "G", "Cm"],
    },
    {
      key: "D major",
      scale: D_MAJOR,
      scaleFor: {},
      bars: ["D", "Gmaj", "A7", "Dmaj7", "Bm", "Em7", "A7", "Dmaj7"],
    },
  ],
};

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

const rms = (x) => Math.sqrt(x.reduce((s, v) => s + v * v, 0) / x.length);

/** Pink noise (Paul Kellet's filter), unit RMS. */
function pinkNoise(n, rand) {
  const out = new Float32Array(n);
  let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
  for (let i = 0; i < n; i++) {
    const w = rand() * 2 - 1;
    b0 = 0.99886 * b0 + w * 0.0555179;
    b1 = 0.99332 * b1 + w * 0.0750759;
    b2 = 0.969 * b2 + w * 0.153852;
    b3 = 0.8665 * b3 + w * 0.3104856;
    b4 = 0.55 * b4 + w * 0.5329522;
    b5 = -0.7616 * b5 - w * 0.016898;
    out[i] = b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362;
    b6 = w * 0.115926;
  }
  const r = rms(out);
  for (let i = 0; i < n; i++) out[i] /= r;
  return out;
}

/**
 * Render a tune. `snrDb` sets pink noise relative to the music's RMS
 * (0 dB = noise as loud as the music); null for only faint room noise.
 * `lead`, if given, adds a fast lead line on top: `perBeat` notes per beat,
 * a share `offKey` (0..1) of them chromatic notes outside the section's scale.
 * Returns the samples and where each section starts, in seconds.
 */
export function renderTune(name = "c-minor", snrDb = null, lead = null) {
  const sections = TUNES[name];
  if (!sections) throw new Error(`Unknown tune ${name}; have ${Object.keys(TUNES).join(", ")}`);
  const totalBars = sections.reduce((n, s) => n + s.bars.length, 0);
  const out = new Float32Array(Math.ceil((totalBars * BAR + 0.2) * SR));
  let seed = 7;
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  let mel = 72;
  let bar = 0;
  const starts = [];
  const leadStats = { notes: 0, offKey: 0 };
  for (const section of sections) {
    starts.push({ key: section.key, at: bar * BAR, bars: section.bars });
    for (const name of section.bars) {
      const [bass, ...voicing] = CHORDS[name];
      const t0 = bar * BAR;
      for (const b of [0, 2]) {
        pluck(out, bass, t0 + b * BEAT, 2 * BEAT, 0.16, 8, 0.8);
        for (const m of voicing) pluck(out, m, t0 + b * BEAT, 2 * BEAT, 0.05);
      }
      const scale = section.scaleFor[name] ?? section.scale;
      const chordPcs = voicing.map((m) => m % 12);
      for (let e = 0; e < 8; e++) {
        // On the beat: a nearby chord tone; off the beat: a scale step up or down.
        const pcs = e % 2 === 0 ? chordPcs : scale;
        const step = e % 2 === 0 ? 0 : rand() < 0.5 ? -1 : 1;
        const candidates = [];
        for (let m = 67; m <= 84; m++) if (pcs.includes(m % 12)) candidates.push(m);
        candidates.sort((a, b) => Math.abs(a - mel - step * 2) - Math.abs(b - mel - step * 2));
        mel = candidates[Math.floor(rand() * Math.min(2, candidates.length))];
        pluck(out, mel, t0 + (e * BEAT) / 2, BEAT / 2, 0.07, 6, 2);
      }
      if (lead) {
        // Fast lead: wanders by small steps; off-key notes are the nearest pitch outside the scale.
        const count = 4 * lead.perBeat;
        let leadMidi = 79;
        for (let e = 0; e < count; e++) {
          const offKey = rand() < lead.offKey;
          const want = Math.max(74, Math.min(91, leadMidi + Math.round((rand() * 2 - 1) * 3)));
          let m = want;
          for (let d = 0; d < 12; d++) {
            const up = want + d;
            const down = want - d;
            if (scale.includes(up % 12) !== offKey) { m = up; break; }
            if (scale.includes(down % 12) !== offKey) { m = down; break; }
          }
          leadMidi = m;
          leadStats.notes++;
          if (offKey) leadStats.offKey++;
          pluck(out, m, t0 + (e * BEAT) / lead.perBeat, BEAT / lead.perBeat, 0.11, 6, 3);
        }
      }
      bar++;
    }
  }
  const music = rms(out);
  if (snrDb === null) {
    for (let i = 0; i < out.length; i++) out[i] += 0.002 * (rand() * 2 - 1);
  } else {
    const noise = pinkNoise(out.length, rand);
    const level = music / 10 ** (snrDb / 20);
    for (let i = 0; i < out.length; i++) out[i] += level * noise[i];
  }
  return { samples: out, sections: starts, seconds: out.length / SR, lead: lead ? leadStats : null };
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
  samples.forEach((v, i) => buf.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(v * gain * 32767))), 44 + i * 2));
  return buf;
}
