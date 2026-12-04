import { NOTE_NAMES } from "./pitch";
import { PCS } from "./window";

/** Sequential one-hue ramp for the dark surface: near 0 recedes into the background. */
const RAMP = ["#07090b", "#0e3d7e", "#1b64be", "#338ced", "#84b9f3", "#cce3fd"];
const SURFACE = "#07090b";
const GRID = "#161a20";
const TEXT_MUTED = "#8a9099";

function hexRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** 256 CSS colours from 0 to 1 along RAMP. */
const LUT: string[] = (() => {
  const stops = RAMP.map(hexRgb);
  const out: string[] = [];
  for (let i = 0; i < 256; i++) {
    const t = (i / 255) * (stops.length - 1);
    const k = Math.min(stops.length - 2, Math.floor(t));
    const f = t - k;
    const [r, g, b] = stops[k].map((c, j) => Math.round(c + (stops[k + 1][j] - c) * f));
    out.push(`rgb(${r},${g},${b})`);
  }
  return out;
})();

export const colorFor = (v: number) => LUT[Math.max(0, Math.min(255, Math.round(v * 255)))];

/** CSS gradient of the ramp, for the legend. */
export const RAMP_GRADIENT = `linear-gradient(to right, ${RAMP.join(", ")})`;

export interface Frame {
  /** SLOTS × 12, oldest slot first. */
  matrix: Float32Array;
  /** The slot still being filled, drawn at the right edge, or null. */
  current: Float32Array | null;
  /** How far into the current slot, 0..1. Shifts everything left so the view glides. */
  progress: number;
}

export interface Cell {
  pc: number;
  /** Seconds before the right edge (now). */
  ageSec: number;
  value: number;
}

/**
 * The data window as a heatmap: one row per pitch class (C at the bottom),
 * one column per 0.25 s slot, newest on the right. The columns slide left
 * continuously as time passes instead of jumping a slot at a time.
 */
export class WindowView {
  private ctx: CanvasRenderingContext2D;
  private dpr = 1;
  private gutter = 0;
  private axis = 0;
  private last: Frame | null = null;

  constructor(
    readonly canvas: HTMLCanvasElement,
    readonly slots: number,
    readonly slotSec: number,
  ) {
    this.ctx = canvas.getContext("2d")!;
    this.resize();
  }

  resize() {
    const dpr = window.devicePixelRatio || 1;
    const { width, height } = this.canvas.getBoundingClientRect();
    const w = Math.round(width * dpr);
    const h = Math.round(height * dpr);
    if (w === this.canvas.width && h === this.canvas.height) return;
    this.canvas.width = w;
    this.canvas.height = h;
    this.dpr = dpr;
    this.gutter = Math.round(30 * dpr);
    this.axis = Math.round(18 * dpr);
    if (this.last) this.draw(this.last);
    else this.clear();
  }

  private get plot() {
    const { canvas, gutter, axis } = this;
    const w = canvas.width - gutter;
    const h = canvas.height - axis;
    return { x: gutter, w, h, col: w / this.slots, row: h / PCS };
  }

  clear() {
    this.last = null;
    this.draw({ matrix: new Float32Array(this.slots * PCS), current: null, progress: 0 });
    this.last = null;
  }

  draw(frame: Frame) {
    this.last = frame;
    const { ctx, canvas, dpr } = this;
    const { x: px, w, h, col, row } = this.plot;
    const right = px + w;
    const gap = row > 6 * dpr ? Math.round(dpr) : 0;

    ctx.fillStyle = SURFACE;
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    ctx.save();
    ctx.beginPath();
    ctx.rect(px, 0, w, h);
    ctx.clip();
    const column = (values: ArrayLike<number>, x0: number, x1: number) => {
      // Overlap columns by a pixel fraction so no seams show while gliding.
      const xa = Math.floor(x0);
      const xb = Math.ceil(x1);
      for (let pc = 0; pc < PCS; pc++) {
        const v = values[pc];
        if (v < 0.01) continue;
        ctx.fillStyle = colorFor(v);
        const y = (PCS - 1 - pc) * row;
        ctx.fillRect(xa, Math.round(y), xb - xa, Math.round(y + row) - Math.round(y) - gap);
      }
    };
    const shift = frame.progress * col;
    if (frame.current) column(frame.current, right - shift, right);
    for (let j = this.slots - 1; j >= 0; j--) {
      const x1 = right - shift - (this.slots - 1 - j) * col;
      if (x1 <= px) break;
      column(frame.matrix.subarray(j * PCS, j * PCS + PCS), x1 - col, x1);
    }
    ctx.restore();

    // Note names; faint lines on the natural notes so rows are easy to follow.
    ctx.font = `${10 * dpr}px -apple-system, system-ui, sans-serif`;
    ctx.textBaseline = "middle";
    ctx.textAlign = "left";
    for (let pc = 0; pc < PCS; pc++) {
      const y = (PCS - 1 - pc) * row + row / 2;
      const natural = !NOTE_NAMES[pc].includes("♯") && !NOTE_NAMES[pc].includes("♭");
      ctx.fillStyle = natural ? TEXT_MUTED : "#5a6068";
      if (row >= 9 * dpr || natural) ctx.fillText(NOTE_NAMES[pc], 2 * dpr, y);
    }

    // Time axis: every 5 s from −30 s to now.
    const span = this.slots * this.slotSec;
    ctx.fillStyle = GRID;
    ctx.fillRect(px, h, w, Math.max(1, Math.round(dpr)));
    ctx.textBaseline = "top";
    for (let s = 0; s <= span; s += 5) {
      const x = right - (s / span) * w;
      ctx.fillStyle = GRID;
      ctx.fillRect(Math.round(x) - (s === 0 ? Math.round(dpr) : 0), h, Math.max(1, Math.round(dpr)), 4 * dpr);
      if (s % 10 !== 0) continue;
      ctx.fillStyle = TEXT_MUTED;
      ctx.textAlign = s === 0 ? "right" : s === span ? "left" : "center";
      ctx.fillText(s === 0 ? "now" : `−${s} s`, x, h + 5 * dpr);
    }
  }

  /** The cell under a point in CSS pixels relative to the canvas, or null. */
  cellAt(cssX: number, cssY: number): Cell | null {
    if (!this.last) return null;
    const { x: px, w, h, col, row } = this.plot;
    const x = cssX * this.dpr;
    const y = cssY * this.dpr;
    if (x < px || x > px + w || y < 0 || y >= h) return null;
    const pc = PCS - 1 - Math.floor(y / row);
    const shift = this.last.progress * col;
    const fromRight = px + w - x;
    let value: number;
    if (fromRight < shift) {
      if (!this.last.current) return null;
      value = this.last.current[pc];
    } else {
      const j = this.slots - 1 - Math.floor((fromRight - shift) / col);
      if (j < 0) return null;
      value = this.last.matrix[j * PCS + pc];
    }
    return { pc, ageSec: (fromRight / col) * this.slotSec, value };
  }
}
