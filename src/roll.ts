import { midiToName } from "./pitch";

/** A scale shown as lanes: its pitch classes (0 = C) and tonic. */
export interface Lanes {
  pcs: Set<number>;
  tonic: number;
}

/**
 * Scrolling note view: one row per semitone, newest column on the right.
 * The selected scale's notes are drawn as lanes on a second canvas laid over
 * it, so they stay put while the notes scroll.
 */
export class Roll {
  private ctx: CanvasRenderingContext2D;
  private lanesCtx: CanvasRenderingContext2D;
  private gutter = 0;
  private col = 2;
  private scale: Lanes | null = null;

  constructor(
    private canvas: HTMLCanvasElement,
    private lanesCanvas: HTMLCanvasElement,
    readonly midiLo: number,
    readonly midiHi: number,
  ) {
    this.ctx = canvas.getContext("2d")!;
    this.lanesCtx = lanesCanvas.getContext("2d")!;
    this.resize();
  }

  get rows() {
    return this.midiHi - this.midiLo + 1;
  }

  /** Match the canvas to its CSS size. Clears it only if the size changed. */
  resize() {
    const dpr = window.devicePixelRatio || 1;
    const { width, height } = this.canvas.getBoundingClientRect();
    const w = Math.round(width * dpr);
    const h = Math.round(height * dpr);
    if (w === this.canvas.width && h === this.canvas.height) return;
    this.canvas.width = this.lanesCanvas.width = w;
    this.canvas.height = this.lanesCanvas.height = h;
    this.gutter = Math.round(30 * dpr);
    this.col = Math.max(1, Math.round(dpr / 2));
    this.clear();
    this.drawLanes();
  }

  /** Show a scale's notes as lanes in every octave, and heard notes outside it in red. */
  setScale(scale: Lanes | null) {
    this.scale = scale;
    this.drawLanes();
  }

  private drawLanes() {
    const { lanesCtx: ctx, gutter } = this;
    const { width, height } = this.lanesCanvas;
    ctx.clearRect(0, 0, width, height);
    if (!this.scale) return;
    const dpr = window.devicePixelRatio || 1;
    ctx.font = `600 ${10 * dpr}px -apple-system, system-ui, sans-serif`;
    ctx.textAlign = "right";
    ctx.textBaseline = "middle";
    for (let m = this.midiLo; m <= this.midiHi; m++) {
      const pc = m % 12;
      if (!this.scale.pcs.has(pc)) continue;
      const tonic = pc === this.scale.tonic;
      const { y, h } = this.rowY(m);
      ctx.fillStyle = tonic ? "rgba(106, 176, 255, 0.24)" : "rgba(106, 176, 255, 0.09)";
      ctx.fillRect(gutter, y, width - gutter, Math.max(1, h - 1));
      if (tonic) {
        ctx.fillStyle = "rgba(106, 176, 255, 0.9)";
        ctx.fillText(midiToName(m), width - 3 * dpr, Math.min(height - 5 * dpr, Math.max(5 * dpr, y + h / 2)));
      }
    }
  }

  clear() {
    const { ctx, canvas } = this;
    ctx.fillStyle = "#07090b";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    this.drawLabels();
  }

  private rowY(midi: number) {
    const h = this.canvas.height / this.rows;
    return { y: (this.midiHi - midi) * h, h };
  }

  private drawLabels() {
    const { ctx } = this;
    const dpr = window.devicePixelRatio || 1;
    ctx.font = `${10 * dpr}px -apple-system, system-ui, sans-serif`;
    ctx.textBaseline = "middle";
    // Open bass strings, and every C not crowded by a string label.
    const marked = [28, 33, 38, 43];
    const half = 5 * dpr;
    for (let m = this.midiLo; m <= this.midiHi; m++) {
      const isString = marked.includes(m);
      if (!isString && (m % 12 !== 0 || marked.some((s) => Math.abs(s - m) < 3))) continue;
      const { y, h } = this.rowY(m);
      ctx.fillStyle = isString ? "#8a9099" : "#5a6068";
      const ty = Math.min(this.canvas.height - half, Math.max(half, y + h / 2));
      ctx.fillText(midiToName(m), 2 * dpr, ty);
      ctx.fillStyle = "#161a20";
      ctx.fillRect(this.gutter, y + h / 2, this.canvas.width - this.gutter, 1);
    }
  }

  /** Append one column. `levels` is 0..1 per semitone; `lowest` a MIDI number or null. */
  push(levels: Float32Array | null, lowest: number | null) {
    const { ctx, canvas, gutter, col } = this;
    const w = canvas.width - gutter;
    ctx.drawImage(canvas, gutter + col, 0, w - col, canvas.height, gutter, 0, w - col, canvas.height);
    const x = canvas.width - col;
    ctx.fillStyle = "#07090b";
    ctx.fillRect(x, 0, col, canvas.height);
    if (levels) {
      for (let r = 0; r < levels.length; r++) {
        const v = levels[r];
        if (v <= 0.02) continue;
        const { y, h } = this.rowY(this.midiLo + r);
        const offScale = this.scale && !this.scale.pcs.has((this.midiLo + r) % 12);
        ctx.fillStyle = offScale
          ? `hsla(2, 90%, ${35 + 30 * v}%, ${0.3 + 0.7 * v})`
          : `hsla(${210 - 160 * v}, 90%, ${25 + 45 * v}%, ${0.25 + 0.75 * v})`;
        ctx.fillRect(x, y, col, Math.max(1, h - 1));
      }
    }
    if (lowest !== null && lowest >= this.midiLo && lowest <= this.midiHi) {
      const { y, h } = this.rowY(lowest);
      ctx.fillStyle = "#ff5a52";
      ctx.fillRect(x, y + h / 2 - h * 0.2, col, Math.max(2, h * 0.4));
    }
  }
}
