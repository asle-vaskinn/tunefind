interface Plan {
  win: Float32Array;
  winSum: number;
  cos: Float32Array;
  sin: Float32Array;
  rev: Uint32Array;
}

const plans = new Map<number, Plan>();

function plan(n: number): Plan {
  let p = plans.get(n);
  if (p) return p;
  if (n < 2 || (n & (n - 1)) !== 0) throw new Error(`FFT size must be a power of two, got ${n}`);
  const win = new Float32Array(n);
  let winSum = 0;
  for (let i = 0; i < n; i++) {
    win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n);
    winSum += win[i];
  }
  const cos = new Float32Array(n / 2);
  const sin = new Float32Array(n / 2);
  for (let k = 0; k < n / 2; k++) {
    cos[k] = Math.cos((2 * Math.PI * k) / n);
    sin[k] = Math.sin((2 * Math.PI * k) / n);
  }
  const bits = Math.log2(n);
  const rev = new Uint32Array(n);
  for (let i = 0; i < n; i++) {
    let r = 0;
    for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b);
    rev[i] = r;
  }
  p = { win, winSum, cos, sin, rev };
  plans.set(n, p);
  return p;
}

/**
 * Hann-windowed amplitude spectrum (n/2 bins). A sine of amplitude A
 * shows up as a peak of height ≈ A.
 */
export function magnitudeSpectrum(x: ArrayLike<number>): Float32Array {
  const n = x.length;
  const p = plan(n);
  const re = new Float32Array(n);
  const im = new Float32Array(n);
  for (let i = 0; i < n; i++) re[p.rev[i]] = x[i] * p.win[i];
  for (let size = 2; size <= n; size <<= 1) {
    const half = size >> 1;
    const step = n / size;
    for (let i = 0; i < n; i += size) {
      for (let j = 0; j < half; j++) {
        const c = p.cos[j * step];
        const s = p.sin[j * step];
        const a = i + j;
        const b = a + half;
        const tr = re[b] * c + im[b] * s;
        const ti = im[b] * c - re[b] * s;
        re[b] = re[a] - tr;
        im[b] = im[a] - ti;
        re[a] += tr;
        im[a] += ti;
      }
    }
  }
  const mag = new Float32Array(n / 2);
  const scale = 2 / p.winSum;
  for (let k = 0; k < n / 2; k++) mag[k] = Math.hypot(re[k], im[k]) * scale;
  return mag;
}

export interface Peak {
  hz: number;
  /** Amplitude (0..1, like the input samples). */
  mag: number;
}

/** Peaks quieter than this (−80 dBFS) are ignored. */
const ABS_FLOOR = 1e-4;

/**
 * Local maxima of a spectrum between fmin and fmax, at least `relFloor`
 * of the loudest one, with the frequency refined by parabolic interpolation.
 */
export function findPeaks(
  mag: Float32Array,
  sampleRate: number,
  fmin: number,
  fmax: number,
  relFloor = 0.05,
): Peak[] {
  const binHz = sampleRate / (mag.length * 2);
  const lo = Math.max(1, Math.ceil(fmin / binHz));
  const hi = Math.min(mag.length - 2, Math.floor(fmax / binHz));
  let max = 0;
  for (let k = lo; k <= hi; k++) if (mag[k] > max) max = mag[k];
  const floor = Math.max(ABS_FLOOR, max * relFloor);
  const peaks: Peak[] = [];
  for (let k = lo; k <= hi; k++) {
    const m = mag[k];
    if (m <= floor || m <= mag[k - 1] || m < mag[k + 1]) continue;
    const a = Math.log(mag[k - 1] + 1e-12);
    const b = Math.log(m);
    const c = Math.log(mag[k + 1] + 1e-12);
    const denom = a - 2 * b + c;
    const delta = denom < 0 ? (0.5 * (a - c)) / denom : 0;
    peaks.push({ hz: (k + delta) * binHz, mag: Math.exp(b - 0.25 * (a - c) * delta) });
  }
  return peaks;
}
