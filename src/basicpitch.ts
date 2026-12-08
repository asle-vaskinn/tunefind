// Basic Pitch note grid, streamed from the microphone.
//
// Pre-processing (ours): microphone → anti-alias lowpass → AudioWorklet capture
// → linear resampling to 22,050 Hz mono → overlapping chunks of the model's
// input length. Model (Spotify's): BasicPitch.evaluateSingleFrame on each chunk.
// Post-processing: the package's unwrapOutput drops each chunk's overlap, and
// every kept frame gets the wall-clock time of the audio it came from, so the
// note view can play the frames back at a fixed delay.
//
// TensorFlow.js and the package are imported on first use only.

import modelUrl from "@spotify/basic-pitch/model/model.json?url";
import weightsUrl from "@spotify/basic-pitch/model/group1-shard1of1.bin?url";

// From basic-pitch's constants: 22,050 Hz, 256-sample hop, 2 s windows less one hop,
// 30 frames of overlap between windows.
const SR = 22050;
const FFT_HOP = 256;
const N_SAMPLES = SR * 2 - FFT_HOP;
const OVERLAP_SAMPLES = 30 * FFT_HOP;
const HOP_SIZE = N_SAMPLES - OVERLAP_SAMPLES;
/** The package pads the start by half an overlap so the first kept frame is the first sample. */
const PAD = OVERLAP_SAMPLES / 2;
/** Note bins: 88 semitones from A0 (MIDI 21). */
export const BP_MIDI_LO = 21;
export const BP_BINS = 88;
/** Below this the anti-alias lowpass removes what 22,050 Hz cannot hold. */
const ANTI_ALIAS_HZ = 9500;
const CAPTURE_BLOCK = 2048;

const WORKLET = `
class TunefindCapture extends AudioWorkletProcessor {
  constructor() { super(); this.buf = new Float32Array(${CAPTURE_BLOCK}); this.n = 0; }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (ch) {
      for (let i = 0; i < ch.length; i++) {
        this.buf[this.n++] = ch[i];
        if (this.n === this.buf.length) { this.port.postMessage(this.buf); this.buf = new Float32Array(${CAPTURE_BLOCK}); this.n = 0; }
      }
    }
    return true;
  }
}
registerProcessor("tunefind-capture", TunefindCapture);
`;

/** One frame of the model's note grid: 88 probabilities and when that audio was heard. */
export interface NoteFrame {
  /** performance.now() time of the audio, ms. */
  t: number;
  probs: Float32Array;
}

/** Streaming linear resampler; the input is lowpassed in the audio graph first. */
class Resampler {
  private pos = 0;
  private prev = 0;
  constructor(private step: number) {}

  push(x: Float32Array, out: number[]) {
    // Positions are in input samples; index −1 is the last sample of the previous block.
    const at = (k: number) => (k < 0 ? this.prev : x[k]);
    while (this.pos < x.length - 1) {
      const i = Math.floor(this.pos);
      const f = this.pos - i;
      out.push(at(i) * (1 - f) + at(i + 1) * f);
      this.pos += this.step;
    }
    this.pos -= x.length;
    this.prev = x[x.length - 1];
  }
}

/** The capture processor can be registered only once per audio context. */
const registered = new WeakSet<BaseAudioContext>();

type Tf = typeof import("@tensorflow/tfjs");
type Bp = import("@spotify/basic-pitch").BasicPitch;
let loading: Promise<{ tf: Tf; bp: Bp }> | null = null;

/** Load TensorFlow.js, the package and the model once per page. */
function load() {
  loading ??= (async () => {
    const tf = await import("@tensorflow/tfjs");
    const { BasicPitch } = await import("@spotify/basic-pitch");
    try {
      await tf.setBackend("webgl");
    } catch {
      // Falls back to the CPU backend; slower, but it still runs.
    }
    await tf.ready();
    const [json, weights] = await Promise.all([
      fetch(modelUrl).then((r) => r.json()),
      fetch(weightsUrl).then((r) => r.arrayBuffer()),
    ]);
    const model = tf.loadGraphModel(
      tf.io.fromMemory({
        modelTopology: json.modelTopology,
        weightSpecs: json.weightsManifest.flatMap((m: { weights: unknown[] }) => m.weights),
        weightData: weights,
        format: json.format,
        generatedBy: json.generatedBy,
        convertedBy: json.convertedBy,
        signature: json.signature,
      }),
    );
    await model;
    const bp = new BasicPitch(model);
    // The first run compiles the GPU shaders and takes seconds; do it on silence now.
    const silence = tf.zeros([1, N_SAMPLES, 1]) as import("@tensorflow/tfjs").Tensor3D;
    tf.engine().startScope();
    try {
      const [notes] = await bp.evaluateSingleFrame(silence, 0);
      await notes.data();
    } finally {
      tf.engine().endScope();
      silence.dispose();
    }
    return { tf, bp };
  })();
  loading.catch(() => (loading = null));
  return loading;
}

export class BasicPitchStream {
  /** Resampled audio not yet fully used, starting at stream sample `bufStart`. */
  private buf: number[] = new Array(PAD).fill(0);
  private bufStart = -PAD;
  /** Stream samples captured so far, and when the latest block arrived. */
  private captured = 0;
  private capturedAt = 0;
  private nextChunk = 0;
  private busy = false;
  private frames: NoteFrame[] = [];
  private stopped = false;
  /** Running average of the time one chunk takes in the model, ms. */
  inferenceMs = 0;

  private constructor(
    private tf: Tf,
    private bp: Bp,
    private nodes: AudioNode[],
  ) {}

  /** Load the model and start capturing from `source`. */
  static async start(ctx: AudioContext, source: AudioNode): Promise<BasicPitchStream> {
    const [{ tf, bp }] = await Promise.all([
      load(),
      (async () => {
        if (registered.has(ctx)) return;
        const url = URL.createObjectURL(new Blob([WORKLET], { type: "text/javascript" }));
        try {
          await ctx.audioWorklet.addModule(url);
          registered.add(ctx);
        } finally {
          URL.revokeObjectURL(url);
        }
      })(),
    ]);
    const lp1 = ctx.createBiquadFilter();
    const lp2 = ctx.createBiquadFilter();
    for (const lp of [lp1, lp2]) {
      lp.type = "lowpass";
      lp.frequency.value = Math.min(ANTI_ALIAS_HZ, ctx.sampleRate / 2 - 100);
    }
    const capture = new AudioWorkletNode(ctx, "tunefind-capture", { numberOfInputs: 1, numberOfOutputs: 0 });
    source.connect(lp1).connect(lp2).connect(capture);
    const stream = new BasicPitchStream(tf, bp, [lp1, lp2, capture]);
    const resampler = new Resampler(ctx.sampleRate / SR);
    capture.port.onmessage = (e: MessageEvent<Float32Array>) => {
      const before = stream.buf.length;
      resampler.push(e.data, stream.buf);
      stream.captured += stream.buf.length - before;
      stream.capturedAt = performance.now();
      void stream.run();
    };
    return stream;
  }

  /**
   * How far behind live the frames are shown, ms: a frame can only be used once
   * its whole chunk has arrived and been through the model.
   */
  get delayMs() {
    return (1000 * (N_SAMPLES - PAD)) / SR + 1.5 * this.inferenceMs + 250;
  }

  /** The newest frame heard at or before time `t` (ms); older frames are dropped. */
  frameAt(t: number): NoteFrame | null {
    let i = -1;
    while (i + 1 < this.frames.length && this.frames[i + 1].t <= t) i++;
    if (i < 0) return null;
    if (i > 0) this.frames.splice(0, i);
    return this.frames[0];
  }

  stop() {
    this.stopped = true;
    for (const n of this.nodes) n.disconnect();
    if (this.nodes.at(-1) instanceof AudioWorkletNode) (this.nodes.at(-1) as AudioWorkletNode).port.onmessage = null;
    this.frames = [];
  }

  /** Run every complete chunk through the model, one at a time. */
  private async run() {
    if (this.busy) return;
    this.busy = true;
    try {
      while (!this.stopped) {
        const start = this.nextChunk * HOP_SIZE - PAD;
        if (start + N_SAMPLES > this.captured) break;
        const from = start - this.bufStart;
        const chunk = Float32Array.from(this.buf.slice(from, from + N_SAMPLES));
        const t0 = performance.now();
        const probs = await this.infer(chunk);
        const ms = performance.now() - t0;
        this.inferenceMs = this.inferenceMs ? 0.8 * this.inferenceMs + 0.2 * ms : ms;
        if (this.stopped) break;
        // Kept frame j is stream sample start + PAD + j·256.
        const frames = probs.length / BP_BINS;
        for (let j = 0; j < frames; j++) {
          const sample = start + PAD + j * FFT_HOP;
          this.frames.push({
            t: this.capturedAt - (1000 * (this.captured - sample)) / SR,
            probs: probs.subarray(j * BP_BINS, (j + 1) * BP_BINS),
          });
        }
        this.nextChunk++;
        // Drop audio no later chunk needs.
        const keepFrom = this.nextChunk * HOP_SIZE - PAD - this.bufStart;
        if (keepFrom > 0) {
          this.buf.splice(0, keepFrom);
          this.bufStart += keepFrom;
        }
      }
    } finally {
      this.busy = false;
    }
  }

  /** One chunk through the model. A scope disposes every tensor made on the way, the package's slices included. */
  private async infer(chunk: Float32Array): Promise<Float32Array> {
    const { tf, bp } = this;
    tf.engine().startScope();
    try {
      const input = tf.tensor3d(chunk, [1, N_SAMPLES, 1]);
      const [notes] = await bp.evaluateSingleFrame(input, 0);
      return (await bp.unwrapOutput(notes).data()) as Float32Array;
    } finally {
      tf.engine().endScope();
    }
  }

}
