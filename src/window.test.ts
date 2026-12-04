import { describe, expect, it } from "vitest";
import { NoteWindow, PCS, SLOT_MS, SLOTS } from "./window";

const vec = (pc: number, v = 1) => {
  const a = new Float32Array(PCS);
  a[pc] = v;
  return a;
};

describe("NoteWindow", () => {
  it("is 30 s of 0.25 s slots, 12 pitch classes each", () => {
    const w = new NoteWindow();
    expect(SLOTS * SLOT_MS).toBe(30_000);
    expect(w.matrix()).toHaveLength(120 * 12);
  });

  it("averages the frames of a slot, counting silence as 0", () => {
    const w = new NoteWindow();
    w.add(0, vec(9));
    w.add(100, vec(9));
    w.add(200, null);
    w.add(260, vec(0)); // commits slot 0
    expect(w.length).toBe(1);
    expect(w.slot(0)![9]).toBeCloseTo(2 / 3);
    expect(w.slot(0)![0]).toBe(0);
    expect(w.current()[0]).toBe(1);
    expect(w.progress(250 + 125)).toBeCloseTo(0.5);
  });

  it("lays the matrix out oldest first, newest last", () => {
    const w = new NoteWindow();
    for (let s = 0; s < 3; s++) w.add(s * SLOT_MS, vec(s));
    w.advance(3 * SLOT_MS);
    const m = w.matrix();
    expect(m[(SLOTS - 3) * PCS + 0]).toBe(1);
    expect(m[(SLOTS - 2) * PCS + 1]).toBe(1);
    expect(m[(SLOTS - 1) * PCS + 2]).toBe(1);
    expect(m.slice(0, (SLOTS - 3) * PCS).every((v) => v === 0)).toBe(true);
  });

  it("glides: after more than 30 s only the last 120 slots remain", () => {
    const w = new NoteWindow();
    for (let s = 0; s < 200; s++) w.add(s * SLOT_MS, vec(s % 12));
    w.advance(200 * SLOT_MS);
    expect(w.length).toBe(SLOTS);
    expect(w.slot(0)![199 % 12]).toBe(1);
    expect(w.slot(SLOTS - 1)![80 % 12]).toBe(1);
  });

  it("fills a gap with empty slots", () => {
    const w = new NoteWindow();
    w.add(0, vec(4));
    w.add(10 * SLOT_MS + 10, vec(4));
    expect(w.length).toBe(10);
    expect(w.slot(9)![4]).toBe(1);
    for (let age = 0; age < 9; age++) expect(w.slot(age)![4]).toBe(0);
  });

  it("survives a gap longer than the window", () => {
    const w = new NoteWindow();
    w.add(0, vec(4));
    w.add(10 * 60_000, vec(4));
    expect(w.length).toBe(SLOTS);
    expect(w.matrix().every((v) => v === 0)).toBe(true);
  });
});
