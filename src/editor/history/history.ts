export interface Snapshot {
  payload: unknown;
  bytes: number;
}

export interface SnapshotHandler {
  /** Returns null when the target no longer exists; the entry is then skipped. */
  capture(target: string): Snapshot | null;
  apply(target: string, payload: unknown): void;
  /**
   * Optional: current byte cost of a stored payload. When present, History re-measures the
   * entry after every push, undo and redo (before enforcing the budget), so snapshots whose
   * cost depends on live state (e.g. references to canvases the document still owns) are
   * charged only for what the history alone keeps alive.
   */
  measure?(payload: unknown): number;
}

export interface HistoryOptions {
  budgetBytes: number;
  handlers: Record<string, SnapshotHandler>;
  onChange?: (info: { canUndo: boolean; canRedo: boolean; pushed: boolean }) => void;
  now?: () => number;
}

export interface History {
  push(kind: string, target: string): void;
  pushCoalesced(kind: string, target: string, windowMs: number): void;
  undo(): { kind: string; target: string } | null;
  redo(): { kind: string; target: string } | null;
  canUndo(): boolean;
  canRedo(): boolean;
  totalBytes(): number;
  clear(): void;
}

interface Entry {
  kind: string;
  target: string;
  snapshot: Snapshot;
  at: number;
}

export function createHistory(opts: HistoryOptions): History {
  const { budgetBytes, handlers, onChange } = opts;
  const now = opts.now ?? (() => Date.now());
  let undoStack: Entry[] = [];
  let redoStack: Entry[] = [];
  let bytes = 0;

  const notify = (pushed: boolean): void => {
    onChange?.({ canUndo: undoStack.length > 0, canRedo: redoStack.length > 0, pushed });
  };

  // `at` is the coalescing timestamp. Entries captured by an undo/redo swap get -Infinity so a
  // later pushCoalesced never merges a real edit into them.
  const capture = (kind: string, target: string, at: number = now()): Entry | null => {
    const snapshot = handlers[kind]?.capture(target) ?? null;
    return snapshot ? { kind, target, snapshot, at } : null;
  };

  /** Re-measures entries whose handler has `measure`, then recomputes the running total. */
  const remeasure = (): void => {
    let total = 0;
    for (const e of [...undoStack, ...redoStack]) {
      const measure = handlers[e.kind]?.measure;
      if (measure) e.snapshot.bytes = measure(e.snapshot.payload);
      total += e.snapshot.bytes;
    }
    bytes = total;
  };

  const enforceBudget = (): void => {
    remeasure();
    while (bytes > budgetBytes) {
      // Never drop the newest undo entry or the newest redo entry (the last elements);
      // either may exceed the budget alone. Older entries go oldest-first, undo then redo.
      const dropped =
        undoStack.length > 1 ? undoStack.shift() : redoStack.length > 1 ? redoStack.shift() : undefined;
      if (!dropped) break;
      bytes -= dropped.snapshot.bytes;
    }
  };

  const pushEntry = (entry: Entry): void => {
    undoStack.push(entry);
    bytes += entry.snapshot.bytes;
    for (const r of redoStack) bytes -= r.snapshot.bytes;
    redoStack = [];
    enforceBudget();
    notify(true);
  };

  // Shared by undo and redo: pop from `from`, capture the current state into `to`, apply.
  const swap = (from: Entry[], to: Entry[]): { kind: string; target: string } | null => {
    let discarded = false;
    let result: { kind: string; target: string } | null = null;
    while (from.length > 0) {
      const entry = from.pop()!;
      bytes -= entry.snapshot.bytes;
      const current = capture(entry.kind, entry.target, -Infinity);
      if (!current) {
        discarded = true;
        continue;
      }
      to.push(current);
      bytes += current.snapshot.bytes;
      handlers[entry.kind].apply(entry.target, entry.snapshot.payload);
      result = { kind: entry.kind, target: entry.target };
      break;
    }
    if (result) enforceBudget();
    else if (discarded) remeasure();
    if (result || discarded) notify(false);
    return result;
  };

  const push = (kind: string, target: string): void => {
    const entry = capture(kind, target);
    if (entry) pushEntry(entry);
  };

  return {
    push,
    pushCoalesced(kind, target, windowMs) {
      // Only coalesce into a live burst: never while redo is possible (the edit must clear it).
      const newest = undoStack[undoStack.length - 1];
      if (
        redoStack.length === 0 &&
        newest &&
        newest.kind === kind &&
        newest.target === target &&
        now() - newest.at < windowMs
      ) {
        return;
      }
      push(kind, target);
    },
    undo: () => swap(undoStack, redoStack),
    redo: () => swap(redoStack, undoStack),
    canUndo: () => undoStack.length > 0,
    canRedo: () => redoStack.length > 0,
    totalBytes: () => bytes,
    clear() {
      undoStack = [];
      redoStack = [];
      bytes = 0;
      notify(false);
    },
  };
}
