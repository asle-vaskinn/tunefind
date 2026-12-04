// End-to-end check, no microphone or person needed: play a mock C minor tune into
// the app as a fake microphone in headless Chromium, let the 30 s data window fill,
// save it with the app's own Save JSON button, and find the key from it.
//
//   npm run e2e                       (first time elsewhere: npx playwright install chromium)
//   E2E_WAV=song.wav E2E_KEY="A minor" npm run e2e     (your own recording)

import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright-core";
import { createServer } from "vite";
import { KEY, PROGRESSION, renderTune, toWav } from "./tune.mjs";

const dir = mkdtempSync(join(tmpdir(), "tunefind-e2e-"));
let wav = process.env.E2E_WAV;
const expected = process.env.E2E_KEY ?? (wav ? null : KEY);
if (!wav) {
  wav = join(dir, "c-minor.wav");
  writeFileSync(wav, toWav(renderTune()));
  console.log(`Mock tune: ${KEY}, ${PROGRESSION.join(" ")} (${wav})`);
}
const listenMs = Number(process.env.E2E_LISTEN_MS ?? 32000);

const server = await createServer({ server: { port: 0, strictPort: false }, logLevel: "error" });
await server.listen();
const url = server.resolvedUrls.local[0];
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
  const page = await browser.newPage({ acceptDownloads: true });
  page.on("pageerror", (e) => {
    console.error("page error:", e.message);
    failed = true;
  });
  await page.goto(url);
  await page.click("#toggle");
  console.log(`Listening for ${listenMs / 1000} s…`);
  await page.waitForTimeout(listenMs);
  await page.click("#freeze");
  const [download] = await Promise.all([page.waitForEvent("download"), page.click("#save")]);
  const jsonPath = join(dir, "window.json");
  await download.saveAs(jsonPath);
  const data = JSON.parse(readFileSync(jsonPath, "utf8"));

  const { chroma, rankKeys } = await server.ssrLoadModule("/src/key.ts");
  const flat = data.probabilities.flat();
  const filled = data.probabilities.filter((s) => s.some((v) => v > 0)).length;
  const c = chroma(flat);
  const max = Math.max(...c);
  console.log(`Window: ${data.slots} slots × 12, ${filled} with sound, A4 = ${data.a4} Hz (${jsonPath})`);
  console.log("Pitch classes over the window:");
  data.pitchClasses.forEach((n, i) => console.log(`  ${n.padEnd(3)} ${"█".repeat(Math.round((c[i] / max) * 30))}`));
  const ranked = rankKeys(c);
  console.log("Best keys:");
  ranked.slice(0, 5).forEach((k) => console.log(`  ${k.name.padEnd(9)} ${k.score.toFixed(3)}`));

  if (filled < data.slots * 0.8) {
    console.error(`FAIL: only ${filled} of ${data.slots} slots have sound`);
    failed = true;
  }
  if (expected) {
    const ok = ranked[0].name === expected;
    console.log(ok ? `PASS: found ${expected}` : `FAIL: expected ${expected}, found ${ranked[0].name}`);
    failed ||= !ok;
  }
} finally {
  await browser.close();
  await server.close();
}
process.exit(failed ? 1 : 0);
