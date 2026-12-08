/**
 * Waveform peaks, computed in the browser from the decoded samples (the
 * server never decodes audio). Pure functions on Float32Array channels: no
 * DOM, unit-tested in Node.
 *
 * A recording is reduced once to "base" peaks (min and max of every bucket of
 * `samplesPerBucket` samples, all channels mixed by taking the extremes);
 * drawing at any zoom then only resamples those peaks into one min/max per
 * pixel column (resamplePeaks), which stays cheap while zooming or scrolling.
 */
export interface Peaks {
  /** Minimum sample of each bucket (-1..1). */
  min: Float32Array;
  /** Maximum sample of each bucket (-1..1). */
  max: Float32Array;
  samplesPerBucket: number;
  sampleRate: number;
  /** Number of samples of the recording. */
  length: number;
}

/** At most this many base buckets (2 × 4 bytes each): bounds memory for long recordings. */
export const MAX_BASE_BUCKETS = 2_000_000;
/** Base resolution: about one bucket per millisecond at 48 kHz for short recordings. */
export const MIN_SAMPLES_PER_BUCKET = 32;

export function samplesPerBucketFor(length: number, maxBuckets = MAX_BASE_BUCKETS): number {
  return Math.max(MIN_SAMPLES_PER_BUCKET, Math.ceil(length / Math.max(1, maxBuckets)));
}

export function createPeaks(length: number, sampleRate: number, samplesPerBucket = samplesPerBucketFor(length)): Peaks {
  const buckets = Math.max(0, Math.ceil(length / samplesPerBucket));
  return { min: new Float32Array(buckets), max: new Float32Array(buckets), samplesPerBucket, sampleRate, length };
}

/**
 * Fills buckets [fromBucket, toBucket) of `peaks` from the channels (all of the
 * same length). Split into ranges so a caller can yield to the browser between
 * chunks on long recordings.
 */
export function fillPeaks(channels: readonly Float32Array[], peaks: Peaks, fromBucket: number, toBucket: number): void {
  const { samplesPerBucket, length } = peaks;
  const end = Math.min(toBucket, peaks.min.length);
  for (let bucket = Math.max(0, fromBucket); bucket < end; bucket += 1) {
    const start = bucket * samplesPerBucket;
    const stop = Math.min(length, start + samplesPerBucket);
    let low = Infinity;
    let high = -Infinity;
    for (const channel of channels) {
      for (let i = start; i < stop; i += 1) {
        const value = channel[i];
        if (value < low) low = value;
        if (value > high) high = value;
      }
    }
    if (low === Infinity) {
      low = 0;
      high = 0;
    }
    peaks.min[bucket] = Math.max(-1, low);
    peaks.max[bucket] = Math.min(1, high);
  }
}

/** All the base peaks at once. */
export function computePeaks(channels: readonly Float32Array[], sampleRate: number, samplesPerBucket?: number): Peaks {
  const length = channels.reduce((longest, channel) => Math.max(longest, channel.length), 0);
  const peaks = createPeaks(length, sampleRate, samplesPerBucket ?? samplesPerBucketFor(length));
  fillPeaks(channels, peaks, 0, peaks.min.length);
  return peaks;
}

export function peaksDurationMs(peaks: Pick<Peaks, "length" | "sampleRate">): number {
  return peaks.sampleRate > 0 ? (peaks.length / peaks.sampleRate) * 1000 : 0;
}

/** Milliseconds covered by one base bucket. */
export function bucketMs(peaks: Pick<Peaks, "samplesPerBucket" | "sampleRate">): number {
  return (peaks.samplesPerBucket / peaks.sampleRate) * 1000;
}

/**
 * One min/max per column for the time window [startMs, endMs) drawn over
 * `columns` columns. Columns outside the recording are 0. A column narrower
 * than a bucket takes the bucket under it (no gaps when zoomed in).
 */
export function resamplePeaks(peaks: Peaks, startMs: number, endMs: number, columns: number): { min: Float32Array; max: Float32Array } {
  const count = Math.max(0, Math.floor(columns));
  const min = new Float32Array(count);
  const max = new Float32Array(count);
  const buckets = peaks.min.length;
  if (count === 0 || buckets === 0 || !(endMs > startMs)) return { min, max };
  const perBucket = bucketMs(peaks);
  const msPerColumn = (endMs - startMs) / count;
  for (let column = 0; column < count; column += 1) {
    const from = startMs + column * msPerColumn;
    const to = from + msPerColumn;
    let first = Math.floor(from / perBucket);
    let last = Math.ceil(to / perBucket) - 1;
    if (last < first) last = first;
    if (last < 0 || first >= buckets) continue;
    first = Math.max(0, first);
    last = Math.min(buckets - 1, last);
    let low = Infinity;
    let high = -Infinity;
    for (let bucket = first; bucket <= last; bucket += 1) {
      if (peaks.min[bucket] < low) low = peaks.min[bucket];
      if (peaks.max[bucket] > high) high = peaks.max[bucket];
    }
    min[column] = low;
    max[column] = high;
  }
  return { min, max };
}

/**
 * Small in-memory cache (least recently used) of values per key, e.g. the
 * decoded recording and its peaks per media id: a media's bytes never change,
 * so coming back to a recording does not decode it again.
 */
export class MemoryCache<T> {
  private readonly entries = new Map<string, T>();
  private readonly capacity: number;

  constructor(capacity: number) {
    this.capacity = Math.max(1, capacity);
  }

  get(key: string): T | undefined {
    const value = this.entries.get(key);
    if (value === undefined) return undefined;
    this.entries.delete(key);
    this.entries.set(key, value);
    return value;
  }

  set(key: string, value: T): void {
    this.entries.delete(key);
    this.entries.set(key, value);
    while (this.entries.size > this.capacity) {
      const oldest = this.entries.keys().next().value as string;
      this.entries.delete(oldest);
    }
  }

  has(key: string): boolean {
    return this.entries.has(key);
  }

  get size(): number {
    return this.entries.size;
  }

  clear(): void {
    this.entries.clear();
  }
}
