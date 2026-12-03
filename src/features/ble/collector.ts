import { buildRecord, SAMPLE_INTERVAL_S, WINDOW_MS, type RawSample, type ReadingRecord } from '@/shared/risk';

/**
 * Groups Bluetooth samples into wall-clock 5-minute windows and turns each
 * finished window into one validated record (firmware rules). Only one window
 * is open at a time; a sample older than it is dropped, never reopens a window.
 * Retain the first sample in each 10-second slot, spread over the full window.
 * Faster live notifications must not fill all 30 history samples in 30 seconds.
 */
export class WindowCollector {
  private start: number | null = null;
  private samples: RawSample[] = [];
  private slots = new Set<number>();
  /** Start of the earliest window still accepted (windows before it are closed). */
  private floor = -Infinity;
  /** Additional samples in already occupied 10-second slots, ignored. */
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
    const slot = Math.floor((atMs - start) / (SAMPLE_INTERVAL_S * 1000));
    if (this.slots.has(slot)) this.dropped++;
    else {
      this.slots.add(slot);
      this.samples.push(sample);
    }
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
    this.slots.clear();
    return records;
  }
}
