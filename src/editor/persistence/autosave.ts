export type AutosaveStatus = 'idle' | 'saving' | 'saved' | 'error';

export interface AutosaveOptions {
  /** Quiet period after the last edit before saving (1500 in the app). */
  delayMs: number;
  /** True while a gesture (stroke, pen, transform drag) is in progress; saving waits. */
  isBusy(): boolean;
  /** Persists the document. Must throw (reject) on failure. */
  save(): Promise<void>;
  onStatus?(s: AutosaveStatus): void;
  setTimeout?: typeof setTimeout;
  clearTimeout?: typeof clearTimeout;
}

export interface Autosave {
  /** Bumps the edit version and (re)starts the delay. */
  notifyEdit(): void;
  /** Manual save (Ctrl+S): saves now even if nothing is dirty; same bookkeeping. Never rejects. */
  saveNow(): Promise<void>;
  /** True until a save that started at the current edit version succeeds. */
  hasUnsaved(): boolean;
  /** Cancels the pending timer. The instance stays usable (React StrictMode re-mounts). */
  dispose(): void;
}

export function createAutosave(o: AutosaveOptions): Autosave {
  // Resolved here and called through wrappers: calling a stored native window.setTimeout as a
  // method of another object throws "Illegal invocation" in browsers.
  const setT = o.setTimeout ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
  const clearT = o.clearTimeout ?? ((h: ReturnType<typeof setTimeout>) => clearTimeout(h));

  let editVersion = 0;
  let savedVersion = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let inFlight: Promise<void> | null = null;

  const cancelTimer = () => {
    if (timer !== null) {
      clearT(timer);
      timer = null;
    }
  };

  const arm = () => {
    cancelTimer();
    timer = setT(fire, o.delayMs);
  };

  /** Runs one save at the current edit version. Callers ensure no other save is in flight. */
  const runSave = (): Promise<void> => {
    const startedAt = editVersion;
    o.onStatus?.('saving');
    let saving: Promise<void>;
    try {
      saving = Promise.resolve(o.save()); // called synchronously (thumbnail capture relies on it)
    } catch (err) {
      saving = Promise.reject(err);
    }
    const p: Promise<void> = saving
      .then(
        () => {
          savedVersion = Math.max(savedVersion, startedAt);
          o.onStatus?.('saved');
        },
        (err: unknown) => {
          // Stays unsaved; no automatic retry (a quota error would loop). The next edit re-arms.
          console.error('[autosave] save failed', err);
          o.onStatus?.('error');
        }
      )
      .finally(() => {
        if (inFlight === p) inFlight = null;
      });
    inFlight = p;
    return p;
  };

  function fire() {
    timer = null;
    if (editVersion === savedVersion) return;
    // Wait out gestures and never overlap saves: try again after another full delay. An edit
    // made during a save armed its own timer, so it gets saved once that save is done.
    if (o.isBusy() || inFlight) {
      arm();
      return;
    }
    void runSave();
  }

  return {
    notifyEdit() {
      editVersion++;
      arm();
    },
    async saveNow() {
      cancelTimer();
      while (inFlight) await inFlight;
      await runSave();
    },
    hasUnsaved() {
      return editVersion !== savedVersion;
    },
    dispose() {
      cancelTimer();
    },
  };
}
