export interface FrameSource {
  composite(): void;
  present(timeSeconds: number): void;
}

export interface RenderScheduler {
  /** Marks the composite stale; implies a present in the same frame. */
  invalidateComposite(): void;
  invalidatePresent(): void;
  /**
   * While on: present every frame with the seconds elapsed since it was
   * turned on; composite only if invalidated.
   */
  setAnimating(on: boolean): void;
  /** Runs any pending composite, then presents, now; cancels the scheduled frame. */
  flushSync(): void;
  dispose(): void;
}

export function createRenderScheduler(
  src: FrameSource,
  raf: (cb: FrameRequestCallback) => number = (cb) => requestAnimationFrame(cb),
  caf: (id: number) => void = (id) => cancelAnimationFrame(id),
  now: () => number = () => performance.now(),
): RenderScheduler {
  let frameId: number | null = null;
  let compositeDirty = false;
  let presentDirty = false;
  let animating = false;
  let animStart = 0;
  let disposed = false;

  const cancel = (): void => {
    if (frameId !== null) {
      caf(frameId);
      frameId = null;
    }
  };

  const schedule = (): void => {
    if (disposed || frameId !== null) return;
    frameId = raf(frame);
  };

  const run = (): void => {
    if (compositeDirty) {
      compositeDirty = false;
      src.composite();
    }
    presentDirty = false;
    src.present(animating ? (now() - animStart) / 1000 : 0);
  };

  function frame(): void {
    frameId = null;
    if (disposed) return;
    if (compositeDirty || presentDirty || animating) run();
    if (animating) schedule();
  }

  return {
    invalidateComposite() {
      compositeDirty = true;
      presentDirty = true;
      schedule();
    },
    invalidatePresent() {
      presentDirty = true;
      schedule();
    },
    setAnimating(on) {
      if (on === animating) return;
      animating = on;
      if (on) {
        animStart = now();
        schedule();
      }
    },
    flushSync() {
      if (disposed) return;
      cancel();
      run();
      if (animating) schedule();
    },
    dispose() {
      disposed = true;
      cancel();
    },
  };
}
