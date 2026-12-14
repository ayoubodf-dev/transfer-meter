# Transfer Meter

[![Test](https://github.com/ayoubodf-dev/transfer-meter/actions/workflows/test.yml/badge.svg)](https://github.com/ayoubodf-dev/transfer-meter/actions/workflows/test.yml)

Track transfer speed, saved progress and ETA in JavaScript. Works in Node.js
and modern browsers with no runtime dependencies. Includes TypeScript declarations.

If a client downloads a 250-byte chunk twice, the network has moved 500 bytes,
but the file has only grown by 250. Transfer Meter tracks both counters. Progress
and ETA use the bytes you confirm as saved.

## Install

Install from the GitHub release with npm.

```sh
npm install github:ayoubodf-dev/transfer-meter#v1.0.0
```

## Try a retry

```js
import { TransferMeter } from "@ayoubodf-dev/transfer-meter";

const meter = new TransferMeter({ totalBytes: 1000 });
meter.add(250);                 // First chunk received and saved
meter.add({ received: 250 });   // Corrupt chunk discarded
const state = meter.add(250);   // Replacement received and saved

console.log(state.receivedBytes); // 750
console.log(state.savedBytes);    // 500
console.log(state.progress);      // 0.5
```

Run `npm run demo` in a checkout for a deterministic [retry and stall example](examples/retry.js).

| Event | Received | Saved | Progress | ETA |
| --- | ---: | ---: | ---: | ---: |
| First chunk | 250 B | 250 B | 25% | 3 s |
| Bad chunk | 500 B | 250 B | 25% | 6 s |
| Retry succeeds | 750 B | 500 B | 50% | 3 s |
| No activity for 3 s | 750 B | 500 B | 50% | Unknown |
| Resume | 1,000 B | 750 B | 75% | Unknown |
| Finish | 1,250 B | 1,000 B | 100% | 0 s |

## Measure a stream

Pass byte **deltas** to `add()`. For buffered writes or parallel transfers, report
incoming bytes immediately and confirm each successful write only once.

```js
import { TransferMeter } from "@ayoubodf-dev/transfer-meter";

export async function measure(chunks, writeChunk, render, totalBytes = null) {
  const meter = new TransferMeter({ totalBytes });
  const timer = setInterval(() => render(meter.read()), 250);
  try {
    for await (const chunk of chunks) {
      meter.add({ received: chunk.byteLength });
      await writeChunk(chunk);
      render(meter.add({ saved: chunk.byteLength }));
    }
    return meter.read();
  } finally {
    clearInterval(timer);
  }
}
```

The caller handles validation, retries and deduplication. If a range overlaps a
previous write, report only the newly saved portion. For a resumed transfer,
pass the number of bytes already on disk as `initialBytes`.

## API

`new TransferMeter(options?)` starts the timer. Each meter tracks one transfer.

| Option | Default | Meaning |
| --- | --- | --- |
| `totalBytes` | `null` | Final size including previously saved bytes. Use `null` while unknown. |
| `initialBytes` | `0` | Bytes saved before this session. Excluded from speed calculations. |
| `windowMs` | `10000` | Rolling window for both rates. |
| `stallMs` | `3000` | Inactivity threshold. Set it above the typical delay between chunks. |
| `clock` | `() => performance.now()` | Function returning finite, nondecreasing milliseconds. Useful for replaying traces. |

All three methods return a fresh snapshot.

- `add(n)` records `n` received and saved bytes. `add({ received, saved })`
  records the two increments independently. An omitted counter adds zero.
- `read()` refreshes speed, ETA and stall status. Call it from a timer if
  the display should update while no data arrives. The meter creates no timers.
- `setTotal(bytes)` sets or corrects the final size. Pass `null` to clear it.

Byte values must be nonnegative safe integers. A known total must cover all
saved bytes. Time options must be positive integer milliseconds. Invalid
updates throw before changing the counters.

| Snapshot field | Meaning |
| --- | --- |
| `receivedBytes` | Bytes received this session, including retries. May exceed the file size. |
| `savedBytes` | Confirmed bytes including `initialBytes`. |
| `totalBytes` | Current target size or `null`. |
| `progress` | Saved fraction from 0 to 1, or `null` for unknown size. |
| `bytesPerSecond` | Network throughput. |
| `savedBytesPerSecond` | Throughput of confirmed writes. |
| `etaSeconds` | Remaining bytes divided by saved throughput. Zero when complete, otherwise `null` if unavailable. |
| `complete` | A known target has been reached. Empty files are complete immediately. |
| `stalled` | Transfer is incomplete and neither counter has advanced for `stallMs`. |

### Rate estimates

Each counter has a separate rolling window. The meter groups events less
than 1/64 of a window apart from the start of their bucket. A bucket expires
when its newest event leaves the window. This bounds memory at high callback
rates and can retain the oldest bytes for up to one extra bucket interval.

Each rate falls to zero after its own inactivity threshold. The first chunk
after a long gap establishes a new baseline so a pause does not distort the
next estimate. That chunk still counts toward the byte totals. Until more data
arrives, the rate for that counter stays at zero.

## Contributing

Use Node.js 22 or newer. Run `npm test` and `npm run demo` from a checkout.
No install step is needed. For a timing bug, include a small sequence of
elapsed milliseconds and byte deltas. Please leave private URLs, tokens and
actual file contents out of reports.

Maintained by [@ayoubodf-dev](https://github.com/ayoubodf-dev).
Released under the [MIT license](LICENSE).
