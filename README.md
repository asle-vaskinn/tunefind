# tunefind

Listen to a band through the phone microphone and see what is sounding: level, lowest note,
note strength per pitch class, the band's tuning, and a scrolling note view. Frontend only.

The **data window** keeps the last 30 s as 120 slots of 0.25 s, each holding a probability
(0..1) for each of the 12 pitch classes: 120 × 12 = 1440 numbers. It glides continuously and is
drawn as a heatmap. **Freeze** holds a copy to inspect (tap a cell for its value); **Save JSON**
downloads it as `probabilities[slot][pitchClass]`, oldest slot first.

Live: https://asle-vaskinn.github.io/tunefind/

```sh
npm install
npm run dev      # Vite on localhost:5173
npm run tunnel   # https URL for the phone (iOS needs https for the microphone)
npm test
npm run e2e    # headless check: plays a mock C minor tune as a fake mic, expects "C minor"
```

Each key line also shows a second opinion from [essentia.js](https://mtg.github.io/essentia.js/)
(`KeyExtractor`, run on the same stretch of the WAV), marked `≠` where it differs from ours.
Only our own key finder decides PASS or FAIL.

`npm run e2e` needs Chromium for Playwright (`npx playwright install chromium` once).
Try a key change under noise with `E2E_TUNE=c-minor-to-d-major E2E_SNR=0 npm run e2e`
(`E2E_SNR` is music-to-pink-noise in dB; `E2E_LEAD=0.3` adds a fast lead, 30 % off key),
or your own recording with
`E2E_WAV=song.wav E2E_KEY="A minor" npm run e2e`.

## Jigsaw

`jigsaw/` is separate from the app: take a photo, see it cut into shuffled and turned pieces,
and watch the solver put it back together from the colours along the edges.

- `simulator.js` cuts, shuffles and grades.
- `edges.js` holds the fit test (`fit`) and picks which edges are worth testing (`ranked`,
  `cheapestTwo`).
- `solver.js` assembles in a loop: fix the joins it is surest of, let those restrict the next
  choices, then review the whole and release what is not confirmed.
- `table.js` draws the pieces and plays back the solver's steps.
- `index.html` is the page: `npm run dev`, then open `/jigsaw/index.html`.

`sample.jpg` is the CC0 coffee photo from scikit-image. `npm test` covers the jigsaw too.
