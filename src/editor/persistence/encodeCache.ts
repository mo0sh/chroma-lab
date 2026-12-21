/**
 * Per-document cache of encoded canvas Blobs, keyed by a canvas key ('mask:<layerId>',
 * 'item:<compId>', 'paint:<layerId>', 'base:<id>', 'asset:<id>') and a version counter.
 * Whoever changes a canvas bumps its key; a save then re-encodes only bumped keys.
 */
export interface EncodeCache {
  /** Returns the Blob cached for `key` at `version`, or encodes, caches and returns a new one. */
  get(key: string, version: number, encode: () => Promise<Blob>): Promise<Blob>;
  /** Increments and returns the key's version. */
  bump(key: string): number;
  version(key: string): number;
  /** Forgets every Blob and version (project switch). Encodes still in flight are discarded. */
  clear(): void;
}

export function createEncodeCache(): EncodeCache {
  const versions = new Map<string, number>();
  const entries = new Map<string, { version: number; blob: Blob }>();
  // Bumped by clear(), so an encode that started before a project switch can't land afterwards
  // (layer ids repeat across projects, e.g. the same JSON imported twice).
  let epoch = 0;

  return {
    async get(key, version, encode) {
      const hit = entries.get(key);
      if (hit && hit.version === version) return hit.blob;
      const startedIn = epoch;
      const blob = await encode();
      // Stored under the version the caller read before encoding: a bump during the encode
      // leaves this entry stale, so the next get re-encodes.
      if (startedIn === epoch) {
        const cur = entries.get(key);
        if (!cur || cur.version <= version) entries.set(key, { version, blob });
      }
      return blob;
    },
    bump(key) {
      const next = (versions.get(key) ?? 0) + 1;
      versions.set(key, next);
      return next;
    },
    version(key) {
      return versions.get(key) ?? 0;
    },
    clear() {
      versions.clear();
      entries.clear();
      epoch++;
    },
  };
}
