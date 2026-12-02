/**
 * A small least-recently-used cache bounded by both entry count and an
 * approximate weight (usually bytes). Reads refresh recency. A single entry
 * larger than the weight budget is still kept; otherwise an active document
 * larger than the cap could never be cached at all.
 */
export class LruCache<K, V> {
  private entries = new Map<K, { value: V; weight: number }>();
  private totalWeight = 0;

  constructor(
    private readonly maxEntries: number,
    private readonly maxWeight: number,
    private readonly weigh: (value: V) => number,
  ) {}

  get size(): number {
    return this.entries.size;
  }

  get weight(): number {
    return this.totalWeight;
  }

  get(key: K): V | undefined {
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    this.entries.delete(key);
    this.entries.set(key, entry);
    return entry.value;
  }

  peek(key: K): V | undefined {
    return this.entries.get(key)?.value;
  }

  set(key: K, value: V): void {
    const previous = this.entries.get(key);
    if (previous) {
      this.totalWeight -= previous.weight;
      this.entries.delete(key);
    }
    const weight = Math.max(0, this.weigh(value));
    this.entries.set(key, { value, weight });
    this.totalWeight += weight;
    this.evict(key);
  }

  delete(key: K): boolean {
    const entry = this.entries.get(key);
    if (!entry) return false;
    this.entries.delete(key);
    this.totalWeight -= entry.weight;
    return true;
  }

  clear(): void {
    this.entries.clear();
    this.totalWeight = 0;
  }

  keys(): IterableIterator<K> {
    return this.entries.keys();
  }

  private evict(keep: K): void {
    while (
      this.entries.size > this.maxEntries ||
      (this.totalWeight > this.maxWeight && this.entries.size > 1)
    ) {
      const oldest = this.entries.keys().next().value as K | undefined;
      if (oldest === undefined) return;
      if (oldest === keep && this.entries.size === 1) return;
      this.delete(oldest);
    }
  }
}
