export interface MeterOptions {
  /** Final size in bytes. Omit or use null when unknown. */
  totalBytes?: number | null;
  /** Bytes already saved before the current session. */
  initialBytes?: number;
  /** Rolling measurement window in milliseconds. Default 10000. */
  windowMs?: number;
  /** Inactivity threshold in milliseconds. Default 3000. */
  stallMs?: number;
  /** Monotonic clock in milliseconds. Defaults to performance.now(). */
  clock?: () => number;
}

export type ByteDelta = number | { received: number; saved?: number } | { saved: number; received?: number };

export interface TransferSnapshot {
  /** Includes retries during this session. Excludes initialBytes. */
  receivedBytes: number;
  /** Includes initialBytes and each newly committed byte once. */
  savedBytes: number;
  totalBytes: number | null;
  /** Fraction between 0 and 1, or null for an unknown size. */
  progress: number | null;
  bytesPerSecond: number;
  savedBytesPerSecond: number;
  /** Based on saved throughput only. */
  etaSeconds: number | null;
  complete: boolean;
  stalled: boolean;
}

export class TransferMeter {
  constructor(options?: MeterOptions);
  /** Add byte deltas. A number increments both counters. */
  add(delta: ByteDelta): TransferSnapshot;
  setTotal(totalBytes: number | null): TransferSnapshot;
  read(): TransferSnapshot;
}
