import { meterFraction, rms, toDb } from "./level";

const fill = document.getElementById("fill") as HTMLDivElement;
const peak = document.getElementById("peak") as HTMLDivElement;
const dbText = document.getElementById("db") as HTMLSpanElement;
const button = document.getElementById("toggle") as HTMLButtonElement;
const status = document.getElementById("status") as HTMLParagraphElement;

const PEAK_HOLD_MS = 1000;
const PEAK_FALL_PER_FRAME = 0.01;

let ctx: AudioContext | null = null;
let stream: MediaStream | null = null;
let frame = 0;

function setStatus(text: string, isError = false) {
  status.textContent = text;
  status.classList.toggle("error", isError);
}

async function start() {
  if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
    setStatus("Microphone needs HTTPS. Open the tunnel URL, not the LAN IP.", true);
    return;
  }
  try {
    // Turn off voice processing so the meter shows the raw level.
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    });
  } catch (err) {
    const name = (err as DOMException).name;
    setStatus(
      name === "NotAllowedError"
        ? "Microphone access denied. Allow it in Settings › Safari › Microphone."
        : `Could not open microphone: ${name}`,
      true,
    );
    return;
  }

  ctx = new AudioContext();
  await ctx.resume();
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 2048;
  ctx.createMediaStreamSource(stream).connect(analyser);
  const buf = new Float32Array(analyser.fftSize);

  let peakPos = 0;
  let peakAt = 0;
  const tick = (now: number) => {
    analyser.getFloatTimeDomainData(buf);
    const db = toDb(rms(buf));
    const pos = meterFraction(db);

    if (pos >= peakPos) {
      peakPos = pos;
      peakAt = now;
    } else if (now - peakAt > PEAK_HOLD_MS) {
      peakPos = Math.max(pos, peakPos - PEAK_FALL_PER_FRAME);
    }

    fill.style.height = `${pos * 100}%`;
    peak.style.bottom = `${peakPos * 100}%`;
    dbText.textContent = Number.isFinite(db) ? db.toFixed(1) : "–∞";
    frame = requestAnimationFrame(tick);
  };
  frame = requestAnimationFrame(tick);

  button.textContent = "Stop";
  setStatus("Listening");
}

async function stop() {
  cancelAnimationFrame(frame);
  stream?.getTracks().forEach((t) => t.stop());
  await ctx?.close();
  stream = null;
  ctx = null;
  fill.style.height = "0%";
  peak.style.bottom = "0%";
  dbText.textContent = "–∞";
  button.textContent = "Start";
  setStatus("");
}

button.addEventListener("click", () => {
  button.disabled = true;
  (ctx ? stop() : start()).finally(() => (button.disabled = false));
});
