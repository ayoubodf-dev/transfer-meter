import { TransferMeter } from "../index.js";

// Replay a transfer with a discarded chunk, a retry and a pause.
let ms = 0;
const meter = new TransferMeter({ totalBytes: 1000, clock: () => ms });

const events = [
  [1000, "First chunk", 250],
  [2000, "Bad chunk", { received: 250 }],
  [3000, "Retry succeeds", 250],
  [6000, "No activity", null],
  [7000, "Resume", 250],
  [8000, "Finish", 250],
];

const rows = events.map(([time, event, delta]) => {
  ms = time;
  const s = delta === null ? meter.read() : meter.add(delta);
  return {
    event,
    received: s.receivedBytes,
    saved: s.savedBytes,
    progress: Math.round(s.progress * 100) + "%",
    "wire B/s": Math.round(s.bytesPerSecond),
    "saved B/s": Math.round(s.savedBytesPerSecond),
    "ETA (s)": s.etaSeconds ?? "—",
    stalled: s.stalled,
  };
});

console.table(rows);
