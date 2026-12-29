import {
  collectUnicodeNameMatches, unicodeNameNeedle, validateUnicodeNamePage,
} from "@shared/unicode-character-names";

// Per-worker LRU: at most two queries AND 200,000 scalars (800,000 data bytes).
// No persistent storage. Destroyed when the component/worker is disposed.
export function createCachedUnicodeNameSearch(collect = collectUnicodeNameMatches) {
  const cache = new Map<string, Uint32Array>();
  return (query: string, offset = 0, limit = 64) => {
    validateUnicodeNamePage(offset, limit);
    const needle = unicodeNameNeedle(query);
    if (!needle) return { points: [] as number[], total: 0 };
    let points = cache.get(needle);
    if (points) cache.delete(needle);
    else points = collect(query);
    if (points.length <= 200_000) {
      // A hit already contributes to size; remove that contribution first.
      let size = [...cache.values()].reduce((sum, value) => sum + value.length, 0);
      while (cache.size && (cache.size >= 2 || size + points.length > 200_000)) {
        const key = cache.keys().next().value!;
        size -= cache.get(key)!.length;
        cache.delete(key);
      }
      cache.set(needle, points);
    }
    return { points: Array.from(points.subarray(offset, offset + limit)), total: points.length };
  };
}
