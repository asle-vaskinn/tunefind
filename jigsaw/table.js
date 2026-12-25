// The table the puzzle lies on: draws the pieces and moves them as the solver's steps come in.
//
// Positions are in piece widths, with the middle of the table at 0, 0. Each group of joined
// pieces has an anchor (where its cell 0, 0 lies). Pieces glide to anchor + cell.

import { STEP } from "./simulator.js";

const ROOM = 2.4; // table area per piece while loose
const FLASH = 0.7; // seconds a new seam stays lit
const still = matchMedia("(prefers-reduced-motion: reduce)");

export class Table {
  constructor(canvas) {
    this.canvas = canvas;
    this.pieces = [];
    new ResizeObserver(() => this.resize()).observe(canvas);
  }

  /** Lay out the whole photo, not yet cut. */
  setPhoto(photo, rows, cols) {
    this.photo = photo;
    this.rows = rows;
    this.cols = cols;
    this.pieces = [];
    this.groups = new Set();
    this.flashes = [];
    this.wrong = [];
    this.whole = true; // show as one picture, as large as it fits
    this.resize();
    this.scale = this.targetScale;
  }

  /** Cut lines appear; pieces are still in their true place. */
  cut({ size, truth }) {
    this.inPlace = true;
    this.order = null;
    this.size = size;
    this.truth = truth;
    this.left = Math.floor((this.photo.width - size * this.cols) / 2);
    this.top = Math.floor((this.photo.height - size * this.rows) / 2);
    this.pieces = truth.map(([row, col, turns], i) => ({
      i,
      x: col - (this.cols - 1) / 2,
      y: row - (this.rows - 1) / 2,
      angle: turns, // in quarter turns
      cell: [0, 0],
      turns: 0,
      group: null,
      open: [true, true, true, true],
    }));
    for (const p of this.pieces) this.regroup([p], { x: p.x, y: p.y });
  }

  /** Spread the pieces over the table, each lying as the solver gets it. */
  scatter() {
    this.inPlace = false;
    this.whole = false;
    this.resize();
    const { width, height } = this.world();
    const n = this.pieces.length;
    const across = Math.min(n, Math.ceil(Math.sqrt((n * width) / height)));
    const down = Math.ceil(n / across);
    this.pieces.forEach((p, i) => {
      const jitter = () => (Math.random() - 0.5) * 0.3;
      p.group.x = (((i % across) + 0.5) / across - 0.5) * (width - 0.4) + jitter();
      p.group.y = ((Math.floor(i / across) + 0.5) / down - 0.5) * (height - 0.4) + jitter();
    });
  }

  /** Carry out one step of the solver. */
  apply({ kind, seam, groups, wrong }) {
    for (const list of groups) {
      const pieces = list.map(([q, row, col, turns]) => {
        const p = this.pieces[q];
        p.cell = [row, col];
        p.turns = turns;
        return p;
      });
      if (seam) {
        this.add(pieces, this.pieces[seam[0] >> 2].group);
      } else if (kind === "done") {
        this.whole = true;
        this.wrong = wrong;
        this.resize();
        this.regroup(pieces, { x: -(this.cols - 1) / 2, y: -(this.rows - 1) / 2 });
      } else {
        this.regroup(pieces, pieces[0].group); // stays where it is
      }
    }
    if (seam) this.flashes.push({ edge: seam[0], age: 0 }, { edge: seam[1], age: 0 });
    for (const group of this.groups) this.findOpenSides(group);
    // Large groups at the bottom, loose pieces on top.
    this.order = [...this.pieces].sort((p, q) => q.group.pieces.size - p.group.pieces.size);
  }

  regroup(pieces, { x, y }) {
    const group = { x, y, pieces: new Set() };
    this.groups.add(group);
    this.add(pieces, group);
  }

  add(pieces, group) {
    for (const p of pieces) {
      p.group?.pieces.delete(p);
      if (p.group?.pieces.size === 0) this.groups.delete(p.group);
      p.group = group;
      group.pieces.add(p);
    }
  }

  findOpenSides({ pieces }) {
    const cells = new Set(Array.from(pieces, (p) => p.cell.join()));
    for (const p of pieces) {
      p.open = p.open.map((_, side) => {
        const [r, c] = STEP[(side + p.turns) % 4];
        return !cells.has([p.cell[0] + r, p.cell[1] + c].join());
      });
    }
  }

  resize() {
    if (!this.photo) return;
    const { clientWidth, clientHeight } = this.canvas;
    const ratio = devicePixelRatio || 1;
    this.canvas.width = Math.max(1, clientWidth * ratio);
    this.canvas.height = Math.max(1, clientHeight * ratio);
    const w = this.canvas.width * 0.96;
    const h = this.canvas.height * 0.96;
    const fit = Math.min(w / this.cols, h / this.rows);
    const loose = Math.sqrt((w * h) / (ROOM * this.rows * this.cols));
    this.targetScale = this.whole ? fit : Math.min(fit, loose);
  }

  world() {
    return {
      width: this.canvas.width / this.targetScale,
      height: this.canvas.height / this.targetScale,
    };
  }

  /** Push overlapping groups apart, the lighter one most, and keep all on the table. */
  makeRoom(strength) {
    const boxes = Array.from(this.groups, (group) => {
      let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
      for (const { cell: [r, c] } of group.pieces) {
        x0 = Math.min(x0, c);
        x1 = Math.max(x1, c);
        y0 = Math.min(y0, r);
        y1 = Math.max(y1, r);
      }
      return {
        group,
        mass: group.pieces.size,
        x: group.x + (x0 + x1) / 2,
        y: group.y + (y0 + y1) / 2,
        w: (x1 - x0) / 2 + 0.56,
        h: (y1 - y0) / 2 + 0.56,
      };
    });
    const shift = (box, dx, dy) => {
      box.x += dx;
      box.y += dy;
      box.group.x += dx;
      box.group.y += dy;
    };
    for (let i = 0; i < boxes.length; i++) {
      const a = boxes[i];
      for (let j = i + 1; j < boxes.length; j++) {
        const b = boxes[j];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const ox = a.w + b.w - Math.abs(dx);
        const oy = a.h + b.h - Math.abs(dy);
        if (ox <= 0 || oy <= 0) continue;
        const share = a.mass / (a.mass + b.mass);
        const px = ox < oy ? ox * strength * (dx < 0 ? -1 : 1) : 0;
        const py = ox < oy ? 0 : oy * strength * (dy < 0 ? -1 : 1);
        shift(a, -px * (1 - share), -py * (1 - share));
        shift(b, px * share, py * share);
      }
    }
    const { width, height } = this.world();
    for (const box of boxes) {
      const mx = Math.max(0, width / 2 - box.w);
      const my = Math.max(0, height / 2 - box.h);
      shift(
        box,
        Math.min(mx, Math.max(-mx, box.x)) - box.x,
        Math.min(my, Math.max(-my, box.y)) - box.y,
      );
    }
  }

  /** Move everything on by dt seconds and draw. */
  frame(dt) {
    if (!this.photo) return;
    if (!this.whole) this.makeRoom(0.25);
    const step = still.matches ? 1 : 1 - Math.exp(-dt * 7);
    this.scale = towards(this.scale, this.targetScale, step);
    for (const p of this.inPlace ? [] : this.pieces) {
      p.x = towards(p.x, p.group.x + p.cell[1], step);
      p.y = towards(p.y, p.group.y + p.cell[0], step);
      const off = p.turns - p.angle;
      p.angle = towards(p.angle, p.angle + off - 4 * Math.round(off / 4), step); // the short way
    }
    this.flashes = this.flashes.filter((f) => (f.age += dt) < FLASH);
    this.draw();
  }

  draw() {
    const { canvas, photo, scale: s } = this;
    const context = canvas.getContext("2d");
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.clearRect(0, 0, canvas.width, canvas.height);
    const [mx, my] = [canvas.width / 2, canvas.height / 2];
    if (!this.pieces.length) {
      const k = Math.min((s * this.cols) / photo.width, (s * this.rows) / photo.height);
      const [w, h] = [photo.width * k, photo.height * k];
      context.drawImage(photo, mx - w / 2, my - h / 2, w, h);
      return;
    }
    const onto = (p, turns) => {
      const a = (turns * Math.PI) / 2;
      const [cos, sin] = [Math.cos(a) * s, Math.sin(a) * s];
      context.setTransform(cos, sin, -sin, cos, mx + p.x * s, my + p.y * s);
    };
    const line = (p, sides, width) => {
      onto(p, p.angle);
      context.lineWidth = width / s;
      context.beginPath();
      for (const side of sides) {
        const [[ax, ay], [bx, by]] = SIDES[side];
        context.moveTo(ax, ay);
        context.lineTo(bx, by);
      }
      context.stroke();
    };
    const ratio = devicePixelRatio || 1;
    // A piece that lies straight is drawn from whole pixel to whole pixel. So pieces that
    // touch share an exact border: no table shining through, no overlap, no shifted pattern.
    const ontoPixels = (p, turns) => {
      if (p.angle % 1 !== 0) return onto(p, turns);
      const x0 = Math.round(mx + (p.x - 0.5) * s);
      const x1 = Math.round(mx + (p.x + 0.5) * s);
      const y0 = Math.round(my + (p.y - 0.5) * s);
      const y1 = Math.round(my + (p.y + 0.5) * s);
      const [w, h] = [x1 - x0, y1 - y0];
      const [cos, sin] = [[1, 0], [0, 1], [-1, 0], [0, -1]][((turns % 4) + 4) % 4];
      const [along, across] = cos ? [w, h] : [h, w];
      context.setTransform(
        cos * along, sin * along, -sin * across, cos * across, (x0 + x1) / 2, (y0 + y1) / 2,
      );
    };
    for (const p of this.order ?? this.pieces) {
      const [row, col, turned] = this.truth[p.i];
      ontoPixels(p, p.angle - turned);
      const { size } = this;
      const [sx, sy] = [this.left + col * size, this.top + row * size];
      context.drawImage(photo, sx, sy, size, size, -0.5, -0.5, 1, 1);
      context.strokeStyle = "rgb(16 34 58 / .75)";
      line(p, [0, 1, 2, 3].filter((side) => p.open[side]), ratio);
    }
    context.lineCap = "round";
    for (const { edge, age } of this.flashes) {
      context.strokeStyle = `rgb(255 122 26 / ${1 - age / FLASH})`;
      line(this.pieces[edge >> 2], [edge % 4], 5 * ratio);
    }
    context.strokeStyle = "rgb(225 20 40)";
    for (const [edge] of this.wrong) line(this.pieces[edge >> 2], [edge % 4], 2 * ratio);
  }
}

/** Part of the way from a value to its goal, and all the way when nearly there. */
function towards(value, goal, step) {
  return Math.abs(goal - value) < 0.002 ? goal : value + (goal - value) * step;
}

// Corners of each side of a piece of width 1 around 0, 0
const SIDES = [
  [[-0.5, -0.5], [0.5, -0.5]],
  [[0.5, -0.5], [0.5, 0.5]],
  [[0.5, 0.5], [-0.5, 0.5]],
  [[-0.5, 0.5], [-0.5, -0.5]],
];
