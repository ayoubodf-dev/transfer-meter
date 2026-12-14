function integer(name, value, minimum = 0) {
  if (!Number.isSafeInteger(value) || value < minimum) {
    throw new RangeError(`${name} must be a safe integer >= ${minimum}`);
  }
  return value;
}

function totalFor(total, saved) {
  return total === null ? null : integer("totalBytes", total, saved);
}

// Keep at most 65 time buckets per counter, even with thousands of callbacks
// per second. Expire a bucket when its newest event leaves the window.
class RateWindow {
  buckets = [];
  sum = 0;

  constructor(at, windowMs, stallMs) {
    this.start = this.last = at;
    this.windowMs = windowMs;
    this.stallMs = stallMs;
  }

  add(bytes, at) {
    if (bytes === 0) return;
    if (at - this.last >= this.stallMs) {
      // The time spent transferring this first chunk is unknown after a gap.
      // Count it in the caller's totals and establish a fresh rate baseline.
      this.start = this.last = at;
      this.buckets.length = 0;
      this.sum = 0;
      return;
    }
    this.last = at;
    const recent = this.buckets.at(-1);
    if (recent && at - recent.start < this.windowMs / 64) {
      recent.end = at;
      recent.bytes += bytes;
    } else {
      this.buckets.push({ start: at, end: at, bytes });
    }
    this.sum += bytes;
  }

  rate(at) {
    while (this.buckets.length && at - this.buckets[0].end >= this.windowMs) {
      this.sum -= this.buckets.shift().bytes;
    }
    const elapsed = Math.min(this.windowMs, at - this.start);
    if (elapsed === 0 || at - this.last >= this.stallMs) return 0;
    return this.sum * 1000 / Math.max(0.001, elapsed);
  }
}

export class TransferMeter {
  #clock;
  #at = -Infinity;
  #wire;
  #disk;
  #total;
  #received = 0;
  #saved;

  constructor({
    totalBytes = null,
    initialBytes = 0,
    windowMs = 10_000,
    stallMs = 3_000,
    clock = () => performance.now(),
  } = {}) {
    this.#saved = integer("initialBytes", initialBytes);
    this.#total = totalFor(totalBytes, this.#saved);
    integer("windowMs", windowMs, 1);
    integer("stallMs", stallMs, 1);
    this.#clock = clock;
    const at = this.#time();
    this.#wire = new RateWindow(at, windowMs, stallMs);
    this.#disk = new RateWindow(at, windowMs, stallMs);
  }

  #time() {
    const at = this.#clock();
    if (!Number.isFinite(at) || at < this.#at) {
      throw new RangeError("clock must return finite, nondecreasing milliseconds");
    }
    this.#at = at;
    return at;
  }

  // Deltas only. A number counts equally towards network and saved bytes.
  add(delta) {
    if (typeof delta === "number") delta = { received: delta, saved: delta };
    if (!delta || typeof delta !== "object" ||
        (!Object.hasOwn(delta, "received") && !Object.hasOwn(delta, "saved"))) {
      throw new TypeError("expected a byte count or an object with received or saved");
    }
    for (const key of Object.keys(delta)) {
      if (key !== "received" && key !== "saved") throw new TypeError("unexpected delta field: " + key);
    }
    const received = Object.hasOwn(delta, "received") ? delta.received : 0;
    const saved = Object.hasOwn(delta, "saved") ? delta.saved : 0;
    const nextReceived = integer("receivedBytes", this.#received + integer("received", received));
    const nextSaved = integer("savedBytes", this.#saved + integer("saved", saved));
    totalFor(this.#total, nextSaved);
    const at = this.#time();
    this.#received = nextReceived;
    this.#saved = nextSaved;
    this.#wire.add(received, at);
    this.#disk.add(saved, at);
    return this.#snapshot(at);
  }

  setTotal(totalBytes) {
    const total = totalFor(totalBytes, this.#saved);
    const at = this.#time();
    this.#total = total;
    return this.#snapshot(at);
  }

  read() {
    return this.#snapshot(this.#time());
  }

  #snapshot(at) {
    const bytesPerSecond = this.#wire.rate(at);
    const savedBytesPerSecond = this.#disk.rate(at);
    const complete = this.#total === this.#saved;
    const stalled = !complete && at - Math.max(this.#wire.last, this.#disk.last) >= this.#wire.stallMs;
    const progress = this.#total === null ? null : complete ? 1 : this.#saved / this.#total;
    let etaSeconds = null;
    if (complete) etaSeconds = 0;
    else if (this.#total !== null && savedBytesPerSecond > 0) {
      etaSeconds = (this.#total - this.#saved) / savedBytesPerSecond;
    }
    return {
      receivedBytes: this.#received,
      savedBytes: this.#saved,
      totalBytes: this.#total,
      progress,
      bytesPerSecond,
      savedBytesPerSecond,
      etaSeconds,
      complete,
      stalled,
    };
  }
}
