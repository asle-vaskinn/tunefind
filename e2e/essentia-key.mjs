// A second opinion on the key: essentia.js's KeyExtractor (HPCP + its "bgate"
// key profiles) run on the raw audio, for the e2e check to print next to ours.

import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { Essentia, EssentiaWASM } = require("essentia.js");

let essentia = null;

// Our names, as in src/pitch.ts NOTE_NAMES, by essentia's spelling.
const NAMES = ["C", "C♯", "D", "E♭", "E", "F", "F♯", "G", "A♭", "A", "B♭", "B"];
const PC = { C: 0, "C#": 1, Db: 1, D: 2, "D#": 3, Eb: 3, E: 4, F: 5, "F#": 6, Gb: 6, G: 7, "G#": 8, Ab: 8, A: 9, "A#": 10, Bb: 10, B: 11 };

/** Essentia's key for mono samples, as { name: "C minor", strength: 0..1 }. */
export function essentiaKey(samples, sampleRate) {
  essentia ??= new Essentia(EssentiaWASM);
  const v = essentia.arrayToVector(samples);
  try {
    // Essentia's defaults, except the sample rate.
    const r = essentia.KeyExtractor(v, true, 4096, 4096, 12, 3500, 60, 25, 0.2, "bgate", sampleRate);
    const pc = PC[r.key];
    return { name: `${pc === undefined ? r.key : NAMES[pc]} ${r.scale}`, strength: r.strength };
  } finally {
    v.delete();
  }
}

/** Mono samples of a 16-bit PCM or 32-bit float WAV file, channels averaged. */
export function readWav(path) {
  const buf = readFileSync(path);
  if (buf.toString("ascii", 0, 4) !== "RIFF" || buf.toString("ascii", 8, 12) !== "WAVE") throw new Error(`${path}: not a WAV file`);
  let fmt = null;
  for (let at = 12; at + 8 <= buf.length; ) {
    const id = buf.toString("ascii", at, at + 4);
    const size = buf.readUInt32LE(at + 4);
    const body = at + 8;
    if (id === "fmt ") {
      fmt = { format: buf.readUInt16LE(body), channels: buf.readUInt16LE(body + 2), sampleRate: buf.readUInt32LE(body + 4), bits: buf.readUInt16LE(body + 14) };
    } else if (id === "data") {
      if (!fmt) throw new Error(`${path}: data before fmt`);
      const { format, channels, bits } = fmt;
      const float = format === 3 && bits === 32;
      if (!float && !(format === 1 && bits === 16)) throw new Error(`${path}: only 16-bit PCM or 32-bit float WAV (format ${format}, ${bits} bits)`);
      const bytes = bits / 8;
      const n = Math.floor(Math.min(size, buf.length - body) / (bytes * channels));
      const samples = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        let sum = 0;
        for (let c = 0; c < channels; c++) {
          const p = body + (i * channels + c) * bytes;
          sum += float ? buf.readFloatLE(p) : buf.readInt16LE(p) / 32768;
        }
        samples[i] = sum / channels;
      }
      return { samples, sampleRate: fmt.sampleRate };
    }
    at = body + size + (size % 2);
  }
  throw new Error(`${path}: no data chunk`);
}
