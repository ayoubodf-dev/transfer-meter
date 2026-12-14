import { test } from "node:test";
import assert from "node:assert/strict";
import { TransferMeter } from "../index.js";

function setup(options = {}) {
  let ms = 0;
  const meter = new TransferMeter({ ...options, clock: () => ms });
  return { meter, at: time => { ms = time; return meter; } };
}

test("the first sample uses elapsed time since construction", () => {
  const { at } = setup({ totalBytes: 1000 });
  assert.deepEqual(at(500).add(100), {
    receivedBytes: 100, savedBytes: 100, totalBytes: 1000, progress: 0.1,
    bytesPerSecond: 200, savedBytesPerSecond: 200, etaSeconds: 4.5,
    complete: false, stalled: false,
  });
});

test("discarded bytes count toward bandwidth but never progress or ETA", () => {
  const { at } = setup({ totalBytes: 1000 });
  at(1000).add(250);
  const retry = at(2000).add({ received: 800 });
  assert.equal(retry.receivedBytes, 1050);
  assert.equal(retry.progress, 0.25);
  assert.equal(retry.bytesPerSecond, 525);
  assert.equal(retry.savedBytesPerSecond, 125);
  assert.equal(retry.etaSeconds, 6);
  const done = at(3000).add(750);
  assert.equal(done.receivedBytes, 1800);
  assert.equal(done.savedBytes, 1000);
  assert.equal(done.etaSeconds, 0);
  assert.equal(done.complete, true);
  assert.equal(at(7000).read().stalled, false);
});

test("commits may arrive in batches after the data", () => {
  const { at } = setup({ totalBytes: 900 });
  at(500).add({ received: 600 });
  at(600).add({ received: 300 });
  const s = at(1000).add({ saved: 600 });
  assert.equal(s.receivedBytes, 900);
  assert.equal(s.savedBytes, 600);
  assert.equal(s.etaSeconds, 0.5);
});

test("the wire can be busy when writes have stalled", () => {
  const { at } = setup({ totalBytes: 800, stallMs: 2000 });
  at(500).add(100);
  at(1500).add({ received: 100 });
  const s = at(2500).add({ received: 100 });
  assert.equal(s.bytesPerSecond, 120);
  assert.equal(s.savedBytesPerSecond, 0);
  assert.equal(s.etaSeconds, null);
  assert.equal(s.stalled, false);
});

test("an unknown total can arrive late or be corrected", () => {
  const { at, meter } = setup();
  const initial = at(1000).add(60);
  assert.equal(initial.complete, false);
  assert.equal(initial.progress, null);
  assert.equal(initial.etaSeconds, null);
  assert.equal(meter.setTotal(120).etaSeconds, 1);
  assert.equal(meter.setTotal(240).progress, 0.25);
  assert.equal(meter.setTotal(null).progress, null);
  assert.equal(meter.setTotal(60).complete, true);
});

test("resumed data does not inflate either rate", () => {
  const { at } = setup({ initialBytes: 700, totalBytes: 1000 });
  const s = at(1000).add(100);
  assert.equal(s.receivedBytes, 100);
  assert.equal(s.savedBytes, 800);
  assert.equal(s.progress, 0.8);
  assert.equal(s.savedBytesPerSecond, 100);
  assert.equal(s.etaSeconds, 2);
});

test("an empty file is complete immediately", () => {
  const s = new TransferMeter({ totalBytes: 0 }).read();
  assert.equal(s.complete, true);
  assert.equal(s.progress, 1);
  assert.equal(s.etaSeconds, 0);
});

test("stall, resume and forget the pre-stall burst", () => {
  const { at } = setup({ totalBytes: 1000 });
  at(100).add(500);
  assert.equal(at(3099).read().stalled, false);
  const stalled = at(3100).add(0);
  assert.equal(stalled.stalled, true);
  assert.equal(stalled.bytesPerSecond, 0);
  assert.equal(stalled.etaSeconds, null);
  const resumed = at(6000).add(50);
  assert.equal(resumed.stalled, false);
  assert.equal(resumed.savedBytes, 550);
  assert.equal(resumed.etaSeconds, null);
  const next = at(7000).add(100);
  assert.equal(next.savedBytesPerSecond, 100);
  assert.equal(next.etaSeconds, 3.5);
});

test("long pauses reset rate estimates even without reads", () => {
  const { at } = setup();
  at(600).add(1000);
  assert.equal(at(10600).add(50).bytesPerSecond, 0);
  assert.equal(at(11600).add(50).bytesPerSecond, 50);
});

test("same-tick updates are counted once per delta without division by zero", () => {
  const { at } = setup();
  assert.equal(at(0).add(200).bytesPerSecond, 0);
  at(0).add(100);
  assert.equal(at(500).read().bytesPerSecond, 600);
  assert.equal(at(500).read().savedBytes, 300);
});

test("bytes expire at the window boundary", () => {
  const { at } = setup({ windowMs: 1000 });
  at(100).add(1000);
  at(900).add(300);
  assert.equal(at(1099).read().bytesPerSecond, 1300);
  assert.equal(at(1100).read().bytesPerSecond, 300);
  assert.equal(at(1900).read().bytesPerSecond, 0);
});

test("high frequency callbacks track the window without losing bytes", () => {
  const { at } = setup({ windowMs: 1000 });
  for (let i = 1; i <= 100_000; i++) at(i / 10).add(1);
  const s = at(10000).read();
  assert.equal(s.savedBytes, 100_000);
  assert.ok(s.bytesPerSecond >= 10_000 && s.bytesPerSecond <= 10_157);
  assert.equal(at(11000).read().bytesPerSecond, 0);
});

test("bad inputs leave both counters unchanged", () => {
  const { at, meter } = setup({ totalBytes: 20 });
  const before = at(1000).add(10);
  for (const bad of [null, -1, Infinity, 1.1, NaN, "5", {}, { received: undefined },
    { saved: 5, recieved: 5 }, { received: 5, saved: 11 }, Number.MAX_SAFE_INTEGER]) {
    assert.throws(() => meter.add(bad));
    assert.deepEqual(meter.read(), before);
  }
  assert.throws(() => meter.setTotal(9), RangeError);
  assert.deepEqual(meter.read(), before);
});

test("invalid options and clock regressions are rejected", () => {
  for (const options of [{ totalBytes: 2, initialBytes: 3 }, { windowMs: 0 },
    { stallMs: -1 }, { initialBytes: -10 }, { clock: () => NaN }]) {
    assert.throws(() => new TransferMeter(options), RangeError);
  }
  const { at } = setup();
  at(1000).add(5);
  assert.throws(() => at(500).add(6), RangeError);
  assert.equal(at(1000).read().savedBytes, 5);
});

test("mutating a reading cannot modify the meter", () => {
  const { meter } = setup();
  meter.add(40).savedBytes = 1;
  assert.equal(meter.read().savedBytes, 40);
});

test("a Web Streams sink can confirm writes separately from reads", async () => {
  const { meter } = setup({ totalBytes: 15 });
  const source = new ReadableStream({
    start(controller) {
      for (const size of [8, 4, 2, 1]) controller.enqueue(new Uint8Array(size));
      controller.close();
    },
  });
  const observe = new TransformStream({
    transform(chunk, controller) {
      meter.add({ received: chunk.byteLength });
      controller.enqueue(chunk);
    },
  });
  const saved = [];
  await source.pipeThrough(observe).pipeTo(new WritableStream({
    async write(chunk) {
      await Promise.resolve();
      saved.push(meter.add({ saved: chunk.byteLength }).savedBytes);
    },
  }));
  assert.deepEqual(saved, [8, 12, 14, 15]);
  assert.equal(meter.read().receivedBytes, 15);
  assert.equal(meter.read().complete, true);
});
