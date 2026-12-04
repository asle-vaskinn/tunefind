import { midiToName } from "./pitch";

/** Scrolling note view: one row per semitone, newest column on the right. */
export class Roll {
  private ctx: CanvasRenderingContext2D;
  private gutter = 0;
  private col = 2;

  constructor(
    private canvas: HTMLCanvasElement,
    readonly midiLo: number,
    readonly midiHi: number,
  ) {
    this.ctx = canvas.getContext("2d")!;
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
    this.canvas.width = w;
    this.canvas.height = h;
    this.gutter = Math.round(30 * dpr);
    this.col = Math.max(1, Math.round(dpr / 2));
    this.clear();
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
        ctx.fillStyle = `hsla(${210 - 160 * v}, 90%, ${25 + 45 * v}%, ${0.25 + 0.75 * v})`;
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
