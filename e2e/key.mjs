// End-to-end check, no microphone or person needed: play a mock tune into the app
// as a fake microphone in headless Chromium, let the 30 s data window fill, save
// it with the app's own Save JSON button, and find the key in each part of it.
//
//   npm run e2e                                       C minor, faint room noise
//   E2E_TUNE=c-minor-to-d-major E2E_SNR=0 npm run e2e  modulation, noise as loud as the music
//   E2E_LEAD=0.3 ...                                   add a fast lead line (16ths), 30 % of it off key
//   E2E_WAV=song.wav E2E_KEY="A minor" npm run e2e     your own recording
//
// First time on a new machine: npx playwright install chromium

import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright-core";
import { createServer } from "vite";
import { essentiaKey, readWav } from "./essentia-key.mjs";
import { renderTune, toWav } from "./tune.mjs";

const dir = mkdtempSync(join(tmpdir(), "tunefind-e2e-"));
const snr = process.env.E2E_SNR === undefined ? null : Number(process.env.E2E_SNR);
let wav = process.env.E2E_WAV;
/** Expected keys as { key, from, to } in seconds of the audio file. */
let sections;
let seconds;
if (wav) {
  seconds = Number(process.env.E2E_LISTEN_MS ?? 32000) / 1000;
  sections = process.env.E2E_KEY ? [{ key: process.env.E2E_KEY, from: 0, to: Infinity }] : [];
} else {
  const tune = process.env.E2E_TUNE ?? "c-minor";
  const lead = process.env.E2E_LEAD === undefined ? null : { offKey: Number(process.env.E2E_LEAD), perBeat: 4 };
  const r = renderTune(tune, snr, lead);
  seconds = r.seconds;
  sections = r.sections.map((s, i) => ({ key: s.key, from: s.at, to: r.sections[i + 1]?.at ?? r.seconds }));
  wav = join(dir, `${tune}${snr === null ? "" : `-snr${snr}`}${lead ? `-lead${lead.offKey}` : ""}.wav`);
  writeFileSync(wav, toWav(r.samples));
  console.log(`Mock tune "${tune}", ${seconds.toFixed(1)} s, ${snr === null ? "faint room noise" : `pink noise at ${snr} dB SNR`}`);
  if (r.lead) console.log(`  lead: ${r.lead.notes} sixteenth notes, ${r.lead.offKey} off key (${Math.round((100 * r.lead.offKey) / r.lead.notes)} %)`);
  r.sections.forEach((s) => console.log(`  ${s.at.toFixed(1).padStart(5)} s  ${s.key}: ${s.bars.join(" ")}`));
  console.log(`  ${wav}`);
}
// Listen until the file ends, so the window's right edge is the end of the tune.
const listenMs = Number(process.env.E2E_LISTEN_MS ?? Math.round(seconds * 1000));

const server = await createServer({ server: { port: 0, strictPort: false }, logLevel: "error" });
await server.listen();
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
  args: [
    "--use-fake-ui-for-media-stream",
    "--use-fake-device-for-media-stream",
    `--use-file-for-fake-audio-capture=${wav}`,
  ],
});

let failed = false;
try {
  const page = await browser.newPage({ acceptDownloads: true, viewport: { width: 420, height: 900 }, deviceScaleFactor: 2 });
  page.on("pageerror", (e) => {
    console.error("page error:", e.message);
    failed = true;
  });
  await page.goto(server.resolvedUrls.local[0]);
  await page.click("#toggle");
  console.log(`Listening for ${(listenMs / 1000).toFixed(1)} s…`);
  await page.waitForTimeout(listenMs);
  await page.click("#freeze");
  const shot = join(dir, "window.png");
  await page.locator("section.card").first().screenshot({ path: shot });
  const [download] = await Promise.all([page.waitForEvent("download"), page.click("#save")]);
  const jsonPath = join(dir, "window.json");
  await download.saveAs(jsonPath);
  const data = JSON.parse(readFileSync(jsonPath, "utf8"));

  const { chroma, rankKeys } = await server.ssrLoadModule("/src/key.ts");
  const slotSec = data.slotSeconds;
  const n = data.slots;
  // Slot j covers audio time [start + j·slot, start + (j+1)·slot).
  const start = Math.max(0, listenMs / 1000) - n * slotSec;
  const keyOver = (j0, j1) => rankKeys(chroma(data.probabilities.slice(Math.max(0, j0), j1).flat()));
  // Essentia's key over the same audio time as slots j0..j1, straight from the WAV.
  // It never stops the run: a WAV it cannot read or an essentia error shows as "n/a".
  const na = { name: "n/a", strength: NaN };
  let audio = null;
  try {
    audio = readWav(wav);
  } catch (e) {
    console.log(`essentia: skipped, ${e.message}`);
  }
  const essentiaOver = (j0, j1) => {
    if (!audio) return na;
    const at = (j) => Math.max(0, Math.round((start + j * slotSec) * audio.sampleRate));
    try {
      return essentiaKey(audio.samples.subarray(at(Math.max(0, j0)), at(j1)), audio.sampleRate);
    } catch {
      return na;
    }
  };
  const filled = data.probabilities.filter((s) => s.some((v) => v > 0)).length;
  console.log(`Window: ${n} slots × 12, ${filled} with sound, A4 = ${data.a4} Hz`);
  console.log(`  ${jsonPath}\n  ${shot}`);

  // Key over the last 8 s, every 2 s.
  console.log("Key over the preceding 8 s:");
  const span = Math.round(8 / slotSec);
  for (let j = span; j <= n; j += Math.round(2 / slotSec)) {
    const [best, next] = keyOver(j - span, j);
    const e = essentiaOver(j - span, j);
    const t = start + j * slotSec;
    console.log(
      `  at ${t.toFixed(1).padStart(5)} s  ${best.name.padEnd(9)} ${best.score.toFixed(2)}   (next ${next.name.padEnd(9)} ${next.score.toFixed(2)})` +
        `   essentia: ${e.name.padEnd(9)} ${Number.isNaN(e.strength) ? "–" : e.strength.toFixed(2)}${e.name === best.name ? "" : "  ≠"}`,
    );
  }

  if (filled < n * 0.8) {
    console.error(`FAIL: only ${filled} of ${n} slots have sound`);
    failed = true;
  }
  // Each expected section, as far as it is inside the window, 1 s clear of its edges.
  for (const s of sections) {
    const j0 = Math.ceil((s.from + 1 - start) / slotSec);
    const j1 = Math.floor((Math.min(s.to, start + n * slotSec) - 1 - start) / slotSec);
    if (j1 - j0 < 4 / slotSec) {
      console.log(`  (${s.key}: under 4 s of it in the window, not checked)`);
      continue;
    }
    const ranked = keyOver(j0, j1);
    const ok = ranked[0].name === s.key;
    // Essentia is a second opinion only: it does not decide PASS or FAIL.
    const e = essentiaOver(j0, j1);
    const from = (start + j0 * slotSec).toFixed(1);
    const to = (start + j1 * slotSec).toFixed(1);
    console.log(
      `${ok ? "PASS" : "FAIL"}: ${from}–${to} s expected ${s.key}, found ${ranked[0].name} ${ranked[0].score.toFixed(2)}` +
        ` (next ${ranked[1].name} ${ranked[1].score.toFixed(2)})` +
        ` · essentia ${e.name === s.key ? "agrees" : "differs"}: ${e.name} ${Number.isNaN(e.strength) ? "–" : e.strength.toFixed(2)}`,
    );
    failed ||= !ok;
  }
} finally {
  await browser.close();
  await server.close();
}
process.exit(failed ? 1 : 0);
