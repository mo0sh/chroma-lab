import type { ImageRef, ProjectMeta, SavedProjectRecord } from '../types';

const DB_NAME = 'chromalab_projects_db';
export const DB_VERSION = 2;
const PROJECTS = 'projects';
const META = 'projectMeta';

export function toMeta(r: SavedProjectRecord): ProjectMeta {
  return {
    id: r.id,
    name: r.name,
    updatedAt: r.updatedAt,
    width: r.width,
    height: r.height,
    thumbnailDataUrl: r.thumbnailDataUrl,
    layerCount: Array.isArray(r.layers) ? r.layers.length : 0,
  };
}

// "Blocked" signal: true while opening the database waits for another tab to close an
// older-version connection (the v1 -> v2 upgrade). Until then every list/get/save hangs.
let dbBlocked = false;
const blockedListeners = new Set<(blocked: boolean) => void>();

function setDbBlocked(next: boolean): void {
  if (dbBlocked === next) return;
  dbBlocked = next;
  for (const cb of [...blockedListeners]) cb(next);
}

export function isDbBlocked(): boolean {
  return dbBlocked;
}

/**
 * Subscribes to the blocked signal. `cb` is called immediately with the current value, then on
 * every change. Returns the unsubscribe function.
 */
export function subscribeDbBlocked(cb: (blocked: boolean) => void): () => void {
  blockedListeners.add(cb);
  cb(dbBlocked);
  return () => {
    blockedListeners.delete(cb);
  };
}

// One cached connection (as a promise, so concurrent callers share one open request).
let dbPromise: Promise<IDBDatabase> | null = null;
let openedDb: IDBDatabase | null = null;

function forgetConnection(db: IDBDatabase): void {
  if (openedDb === db) {
    openedDb = null;
    dbPromise = null;
  }
}

export function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  const p = new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (e) => {
      const db = req.result;
      const tx = req.transaction!;
      if (!db.objectStoreNames.contains(PROJECTS)) {
        db.createObjectStore(PROJECTS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(META)) {
        const metaStore = db.createObjectStore(META, { keyPath: 'id' });
        if (e.oldVersion >= 1) {
          // v1 -> v2: build the meta store from the existing full records.
          const cursorReq = tx.objectStore(PROJECTS).openCursor();
          cursorReq.onsuccess = () => {
            const cursor = cursorReq.result;
            if (!cursor) return;
            metaStore.put(toMeta(cursor.value as SavedProjectRecord));
            cursor.continue();
          };
        }
      }
    };
    req.onblocked = () => {
      // Another tab holds an older-version connection open and did not close it.
      console.warn(
        `[projectStore] Opening ${DB_NAME} v${DB_VERSION} is blocked by another open tab; close other CHROMA//LAB tabs.`
      );
      setDbBlocked(true);
    };
    req.onsuccess = () => {
      setDbBlocked(false);
      const db = req.result;
      openedDb = db;
      db.onversionchange = () => {
        db.close();
        forgetConnection(db);
      };
      db.onclose = () => forgetConnection(db);
      resolve(db);
    };
    req.onerror = () => {
      setDbBlocked(false);
      reject(req.error);
    };
  });
  dbPromise = p;
  p.catch(() => {
    if (dbPromise === p) dbPromise = null;
  });
  return p;
}

/** Closes and forgets the cached connection (tests delete the database between cases). */
export function resetDbConnectionForTests(): void {
  if (openedDb) openedDb.close();
  openedDb = null;
  dbPromise = null;
  dbBlocked = false;
}

/** Resolves when the transaction commits; rejects on error or abort (e.g. QuotaExceededError). */
function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction error'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
  });
}

function requestResult<T>(req: IDBRequest): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result as T);
    req.onerror = () => reject(req.error);
  });
}

/** Dashboard list, newest first. Reads only the small meta store. */
export async function listProjectMeta(): Promise<ProjectMeta[]> {
  const db = await openDb();
  const tx = db.transaction(META, 'readonly');
  const items = (await requestResult<ProjectMeta[]>(tx.objectStore(META).getAll())) || [];
  items.sort((a, b) => b.updatedAt - a.updatedAt);
  return items;
}

export async function getProject(id: string): Promise<SavedProjectRecord | undefined> {
  const db = await openDb();
  const tx = db.transaction(PROJECTS, 'readonly');
  return (await requestResult<SavedProjectRecord | undefined>(tx.objectStore(PROJECTS).get(id))) ?? undefined;
}

/** Writes the full record and its meta entry in one transaction. */
export async function saveProjectRecord(r: SavedProjectRecord): Promise<void> {
  const db = await openDb();
  const tx = db.transaction([PROJECTS, META], 'readwrite');
  const done = txDone(tx);
  tx.objectStore(PROJECTS).put(r);
  tx.objectStore(META).put(toMeta(r));
  await done;
}

export async function deleteProjectRecord(id: string): Promise<void> {
  const db = await openDb();
  const tx = db.transaction([PROJECTS, META], 'readwrite');
  const done = txDone(tx);
  tx.objectStore(PROJECTS).delete(id);
  tx.objectStore(META).delete(id);
  await done;
}

async function blobToDataUrl(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const CHUNK = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return `data:${blob.type || 'image/png'};base64,${btoa(binary)}`;
}

async function refToString(ref: ImageRef): Promise<string> {
  return typeof ref === 'string' ? ref : blobToDataUrl(ref);
}

async function mapRefs(
  refs: Record<string, ImageRef> | undefined
): Promise<Record<string, string> | undefined> {
  if (!refs) return refs;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(refs)) out[k] = await refToString(v);
  return out;
}

/** A copy safe to JSON.stringify: every Blob becomes a data URL; strings are left alone. */
export async function toPortableRecord(r: SavedProjectRecord): Promise<SavedProjectRecord> {
  const assets: SavedProjectRecord['assets'] = {};
  for (const [id, a] of Object.entries(r.assets || {})) {
    assets[id] = { ...a, dataUrl: await refToString(a.dataUrl) };
  }
  const portable: SavedProjectRecord = {
    ...r,
    baseImageDataUrl: await refToString(r.baseImageDataUrl),
    masks: (await mapRefs(r.masks)) ?? {},
    paints: (await mapRefs(r.paints)) ?? {},
    assets,
  };
  if (r.maskItemPaints) portable.maskItemPaints = await mapRefs(r.maskItemPaints);
  return portable;
}

export function sourceToDataUrl(
  source: HTMLImageElement | HTMLCanvasElement,
  mime: 'image/png' | 'image/jpeg' = 'image/png',
  quality = 0.92
): string {
  if (source instanceof HTMLCanvasElement) {
    return source.toDataURL(mime, quality);
  }
  const c = document.createElement('canvas');
  c.width = source.naturalWidth || source.width;
  c.height = source.naturalHeight || source.height;
  c.getContext('2d')!.drawImage(source, 0, 0);
  return c.toDataURL(mime, quality);
}

/** PNG-encodes a canvas. The pixels are read when this is called (toBlob snapshots synchronously). */
export function canvasToPngBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('canvas.toBlob returned null'))), 'image/png');
  });
}

export function sourceToPngBlob(source: HTMLImageElement | HTMLCanvasElement): Promise<Blob> {
  if (source instanceof HTMLCanvasElement) return canvasToPngBlob(source);
  const c = document.createElement('canvas');
  c.width = source.naturalWidth || source.width;
  c.height = source.naturalHeight || source.height;
  c.getContext('2d')!.drawImage(source, 0, 0);
  return canvasToPngBlob(c);
}

/** Small JPEG data URL (440 px wide) of an image or canvas, for the dashboard card. */
export function makeThumbnailDataUrl(source: HTMLImageElement | HTMLCanvasElement, width = 440): string {
  const sw = source instanceof HTMLImageElement ? source.naturalWidth || source.width : source.width;
  const sh = source instanceof HTMLImageElement ? source.naturalHeight || source.height : source.height;
  const t = document.createElement('canvas');
  t.width = width;
  t.height = Math.max(120, Math.round((sh / Math.max(1, sw)) * width));
  t.getContext('2d')!.drawImage(source, 0, 0, t.width, t.height);
  return t.toDataURL('image/jpeg', 0.8);
}

/** Loads an image from a URL (data URL, blob: URL or http URL). */
export function loadDataUrlAsImage(dataUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = (e) => reject(e);
    img.src = dataUrl;
  });
}

/** Loads a stored ImageRef. A Blob goes through a temporary object URL, revoked once loaded. */
export async function loadImageRef(ref: ImageRef): Promise<HTMLImageElement> {
  if (typeof ref === 'string') return loadDataUrlAsImage(ref);
  const url = URL.createObjectURL(ref);
  try {
    return await loadDataUrlAsImage(url);
  } finally {
    URL.revokeObjectURL(url);
  }
}
