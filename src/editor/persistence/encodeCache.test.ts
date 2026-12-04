import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { createEncodeCache, type EncodeCache } from './encodeCache';

describe('createEncodeCache', () => {
  let c: EncodeCache;
  let enc: Mock<() => Promise<Blob>>;

  beforeEach(() => {
    c = createEncodeCache();
    let n = 0;
    enc = vi.fn(() => Promise.resolve(new Blob([`v${n++}`])));
  });

  it('re-encodes only after bump', async () => {
    await c.get('m1', c.version('m1'), enc);
    await c.get('m1', c.version('m1'), enc);
    expect(enc).toHaveBeenCalledTimes(1);
    c.bump('m1');
    await c.get('m1', c.version('m1'), enc);
    expect(enc).toHaveBeenCalledTimes(2);
  });

  it('versions start at 0 and bump returns the new version', () => {
    expect(c.version('k')).toBe(0);
    expect(c.bump('k')).toBe(1);
    expect(c.bump('k')).toBe(2);
    expect(c.version('k')).toBe(2);
    expect(c.version('other')).toBe(0);
  });

  it('returns the cached Blob for an unchanged key', async () => {
    const first = await c.get('m1', 0, enc);
    expect(await c.get('m1', 0, enc)).toBe(first);
  });

  it('a bump during an encode makes the next get re-encode', async () => {
    let release!: (b: Blob) => void;
    const slow = vi.fn(() => new Promise<Blob>((r) => (release = r)));
    const v = c.version('m1');
    const pending = c.get('m1', v, slow);
    c.bump('m1'); // canvas changed while it was being encoded
    release(new Blob(['old']));
    await pending;
    await c.get('m1', c.version('m1'), enc);
    expect(enc).toHaveBeenCalledTimes(1);
  });

  it('clear forgets blobs and versions, and drops encodes that finish after it', async () => {
    let release!: (b: Blob) => void;
    const slow = vi.fn(() => new Promise<Blob>((r) => (release = r)));
    const pending = c.get('m1', 0, slow);
    c.clear(); // project switch while a save is encoding
    release(new Blob(['from old project']));
    await pending;
    await c.get('m1', 0, enc);
    expect(enc).toHaveBeenCalledTimes(1);

    c.bump('x');
    c.clear();
    expect(c.version('x')).toBe(0);
  });

  it('a failed encode is not cached', async () => {
    const failing = vi.fn(() => Promise.reject(new Error('toBlob failed')));
    await expect(c.get('m1', 0, failing)).rejects.toThrow('toBlob failed');
    await c.get('m1', 0, enc);
    expect(enc).toHaveBeenCalledTimes(1);
  });
});
