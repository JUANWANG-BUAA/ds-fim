import { createHash } from "node:crypto";

type Entry = {
  text: string;
  expiresAt: number;
};

export type CacheStats = {
  hits: number;
  misses: number;
  entries: number;
};

export function cacheKey(model: string, prompt: string, suffix: string, temperature?: number, scope = ""): string {
  return createHash("sha256").update(`${scope}\0${model}\0${temperature ?? ""}\0${prompt}\0${suffix}`).digest("hex");
}

export class CompletionCache {
  private readonly store = new Map<string, Entry>();
  private hits = 0;
  private misses = 0;
  private maxEntries: number;
  private ttlMs: number;

  constructor(
    ttlMs: number,
    maxEntries = 64,
  ) {
    this.ttlMs = ttlMs;
    this.maxEntries = maxEntries;
  }

  setTtl(ttlMs: number): void {
    this.ttlMs = Math.max(0, Math.trunc(ttlMs));
  }

  setMaxEntries(maxEntries: number): void {
    this.maxEntries = Math.max(1, Math.trunc(maxEntries));
    while (this.store.size > this.maxEntries) {
      const first = this.store.keys().next().value;
      if (!first) {
        break;
      }
      this.store.delete(first);
    }
  }

  get(key: string): string | undefined {
    if (this.ttlMs <= 0) {
      this.misses += 1;
      return undefined;
    }
    const hit = this.store.get(key);
    if (!hit) {
      this.misses += 1;
      return undefined;
    }
    if (hit.expiresAt < Date.now()) {
      this.store.delete(key);
      this.misses += 1;
      return undefined;
    }
    // LRU touch
    this.store.delete(key);
    this.store.set(key, hit);
    this.hits += 1;
    return hit.text;
  }

  set(key: string, text: string): void {
    if (this.ttlMs <= 0) {
      return;
    }
    if (this.store.has(key)) {
      this.store.delete(key);
    }
    if (this.store.size >= this.maxEntries) {
      const first = this.store.keys().next().value;
      if (first) {
        this.store.delete(first);
      }
    }
    this.store.set(key, { text, expiresAt: Date.now() + this.ttlMs });
  }

  stats(): CacheStats {
    return { hits: this.hits, misses: this.misses, entries: this.store.size };
  }

  clear(): void {
    this.store.clear();
    this.hits = 0;
    this.misses = 0;
  }
}
