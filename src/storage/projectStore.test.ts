import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import type { SavedProjectRecord } from '../types';
import { DEFAULT_BASE_TONE } from '../types';
import {
  deleteProjectRecord,
  getProject,
  listProjectMeta,
  openDb,
  resetDbConnectionForTests,
  saveProjectRecord,
  subscribeDbBlocked,
  toMeta,
  toPortableRecord,
} from './projectStore';

const DB_NAME = 'chromalab_projects_db';

const toB64 = (bytes: Uint8Array) => btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join(''));
const fromB64 = (b64: string) => Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0));

const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 250, 251, 252]);

function makeRecord(id: string, updatedAt: number, extra: Partial<SavedProjectRecord> = {}): SavedProjectRecord {
  return {
    id,
    name: `Project ${id}`,
    updatedAt,
    width: 640,
    height: 480,
    thumbnailDataUrl: 'data:image/jpeg;base64,AAAA',
    baseImageDataUrl: 'data:image/png;base64,BASE',
    baseTone: { ...DEFAULT_BASE_TONE },
    layers: [],
    masks: { l1: 'data:image/png;base64,MASK' },
    maskItemPaints: {},
    paints: {},
    assets: {},
    ...extra,
  };
}

const recordOld = makeRecord('proj-old', 1000);
const recordNew = makeRecord('proj-new', 2000);
const withBlobMask = makeRecord('proj-blob', 3000, {
  name: 'Blob Project',
  masks: { l1: new Blob([PNG_BYTES], { type: 'image/png' }) },
  paints: { p1: new Blob([PNG_BYTES]) },
  assets: { a1: { name: 'sticker', width: 4, height: 4, dataUrl: new Blob([PNG_BYTES], { type: 'image/png' }) } },
});

function deleteDb(): Promise<void> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.deleteDatabase(DB_NAME);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error('deleteDatabase blocked'));
  });
}

/** Seeds a database exactly as the v1 code on `main` would have written it. */
function seedV1(records: SavedProjectRecord[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore('projects', { keyPath: 'id' });
    };
    req.onerror = () => reject(req.error);
    req.onsuccess = () => {
      const db = req.result;
      const tx = db.transaction('projects', 'readwrite');
      for (const r of records) tx.objectStore('projects').put(r);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => reject(tx.error);
    };
  });
}

describe('projectStore (IndexedDB v2)', () => {
  beforeEach(async () => {
    resetDbConnectionForTests();
    await deleteDb();
  });

  it('upgrades a v1 database and lists its projects from the meta store', async () => {
    await seedV1([recordOld, recordNew]);
    const meta = await listProjectMeta();
    expect(meta.map((m) => m.id)).toEqual([recordNew.id, recordOld.id]);
    expect(meta[0]).not.toHaveProperty('layers');
    expect(meta[0]).toEqual(toMeta(recordNew));
    // The full v1 record is still readable, with its data-URL strings untouched.
    const full = await getProject(recordOld.id);
    expect(full!.masks['l1']).toBe('data:image/png;base64,MASK');
    expect(full!.baseImageDataUrl).toBe(recordOld.baseImageDataUrl);
  });

  it('save writes record and meta; get returns Blobs intact', async () => {
    await saveProjectRecord(withBlobMask);
    const got = await getProject(withBlobMask.id);
    expect(got!.masks['l1']).toBeInstanceOf(Blob);
    expect(new Uint8Array(await (got!.masks['l1'] as Blob).arrayBuffer())).toEqual(PNG_BYTES);
    expect((await listProjectMeta())[0].name).toBe(withBlobMask.name);
  });

  it('save overwrites the meta entry for the same id', async () => {
    await saveProjectRecord(recordOld);
    await saveProjectRecord({ ...recordOld, name: 'Renamed', updatedAt: 5000 });
    const meta = await listProjectMeta();
    expect(meta).toHaveLength(1);
    expect(meta[0].name).toBe('Renamed');
  });

  it('delete removes record and meta', async () => {
    await saveProjectRecord(recordOld);
    await saveProjectRecord(recordNew);
    await deleteProjectRecord(recordOld.id);
    expect(await getProject(recordOld.id)).toBeUndefined();
    expect((await listProjectMeta()).map((m) => m.id)).toEqual([recordNew.id]);
  });

  it('getProject returns undefined for an unknown id', async () => {
    expect(await getProject('nope')).toBeUndefined();
  });

  it('toPortableRecord turns every Blob into a data URL and leaves strings alone', async () => {
    const p = await toPortableRecord(withBlobMask);
    expect(p.masks['l1']).toMatch(/^data:image\/png;base64,/);
    expect(p.masks['l1']).toBe(`data:image/png;base64,${toB64(PNG_BYTES)}`);
    // A Blob without a type falls back to image/png.
    expect(p.paints['p1']).toMatch(/^data:image\/png;base64,/);
    expect(p.assets['a1'].dataUrl).toMatch(/^data:image\/png;base64,/);
    expect(p.assets['a1'].name).toBe('sticker');
    expect(p.baseImageDataUrl).toBe(withBlobMask.baseImageDataUrl as string);
    // The input record is not mutated.
    expect(withBlobMask.masks['l1']).toBeInstanceOf(Blob);
  });

  it('toPortableRecord encodes large Blobs without overflowing the stack', async () => {
    const big = new Uint8Array(300_000).map((_, i) => i % 256);
    const p = await toPortableRecord(makeRecord('big', 1, { masks: { l1: new Blob([big], { type: 'image/png' }) } }));
    const b64 = (p.masks['l1'] as string).slice('data:image/png;base64,'.length);
    expect(fromB64(b64)).toEqual(big);
  });

  it('signals blocked while another tab holds a v1 connection open, and clears it once open', async () => {
    await seedV1([recordOld]);
    // Another tab running the v1 code: an open v1 connection that ignores versionchange.
    const v1 = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    const seen: boolean[] = [];
    const unsubscribe = subscribeDbBlocked((b) => seen.push(b));
    try {
      expect(seen).toEqual([false]); // called immediately with the current value
      let resolveBlocked!: () => void;
      const blocked = new Promise<void>((r) => (resolveBlocked = r));
      const unsubscribeWait = subscribeDbBlocked((b) => b && resolveBlocked());
      const opening = openDb();
      await Promise.race([
        blocked,
        new Promise((_, reject) => setTimeout(() => reject(new Error('blocked never fired')), 2000)),
      ]);
      unsubscribeWait();
      expect(seen).toEqual([false, true]);
      v1.close();
      await opening;
      expect(seen).toEqual([false, true, false]);
      expect((await listProjectMeta()).map((m) => m.id)).toEqual([recordOld.id]);
    } finally {
      unsubscribe();
      v1.close();
    }
  });

  it('reuses one connection across calls', async () => {
    expect(await openDb()).toBe(await openDb());
  });
});
