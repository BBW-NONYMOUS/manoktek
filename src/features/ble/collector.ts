import { buildRecord, SAMPLES_PER_WINDOW, WINDOW_MS, type RawSample, type ReadingRecord } from '@/shared/risk';

/**
 * Groups Bluetooth samples into wall-clock 5-minute windows and turns each
 * finished window into one validated record (firmware rules). Only one window
 * is open at a time; a sample older than it is dropped, never reopens a window.
 * A window keeps at most 30 samples (the server refuses valid_samples > 30),
 * e.g. when the node sends faster than every 10 s or replays after a reconnect.
 */
export class WindowCollector {
  private start: number | null = null;
  private samples: RawSample[] = [];
  /** Start of the earliest window still accepted (windows before it are closed). */
  private floor = -Infinity;
  /** Samples beyond 30 in a window, ignored */
  dropped = 0;

  get count(): number {
    return this.samples.length;
  }

  /** End of the open window (= its `recorded_at`), or null when none is open. */
  get windowEnd(): number | null {
    return this.start === null ? null : this.start + WINDOW_MS;
  }

  add(sample: RawSample, atMs: number): ReadingRecord[] {
    const start = Math.floor(atMs / WINDOW_MS) * WINDOW_MS;
    if (start < this.floor) return [];
    const closed = this.start !== null && start > this.start ? this.close() : [];
    this.start = start;
    this.floor = start;
    if (this.samples.length >= SAMPLES_PER_WINDOW) this.dropped++;
    else this.samples.push(sample);
    return closed;
  }

  flush(nowMs: number): ReadingRecord[] {
    const end = this.windowEnd;
    return end !== null && nowMs >= end ? this.close() : [];
  }

  private close(): ReadingRecord[] {
    const end = this.windowEnd!;
    const records = this.samples.length ? [buildRecord(this.samples, end)] : [];
    this.floor = end;
    this.start = null;
    this.samples = [];
    return records;
  }
}
