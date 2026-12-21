import { beforeEach, describe, expect, it } from 'vitest';
import { createRenderScheduler, type RenderScheduler } from './scheduler';

describe('createRenderScheduler', () => {
  let calls: string[];
  let queue: Map<number, FrameRequestCallback>;
  let nextId: number;
  let nowMs: number;
  let s: RenderScheduler;

  const raf = (cb: FrameRequestCallback): number => {
    const id = nextId++;
    queue.set(id, cb);
    return id;
  };
  const caf = (id: number): void => {
    queue.delete(id);
  };
  // Runs only the callbacks queued before the tick started.
  const tick = (): void => {
    const batch = [...queue.entries()];
    queue.clear();
    for (const [, cb] of batch) cb(nowMs);
  };
  const pendingFrames = (): number => queue.size;

  beforeEach(() => {
    calls = [];
    queue = new Map();
    nextId = 1;
    nowMs = 0;
    s = createRenderScheduler(
      {
        composite: () => calls.push('composite'),
        present: (t) => calls.push(`present:${t}`),
      },
      raf,
      caf,
      () => nowMs,
    );
  });

  it('coalesces repeated composite invalidations into one composite and one present per frame', () => {
    s.invalidateComposite();
    s.invalidateComposite();
    s.invalidatePresent();
    tick();
    expect(calls).toEqual(['composite', 'present:0']);
  });

  it('present-only invalidation never composites', () => {
    s.invalidatePresent();
    tick();
    expect(calls).toEqual(['present:0']);
  });

  it('animating presents every frame with elapsed seconds and does not composite', () => {
    nowMs = 1000;
    s.setAnimating(true);
    tick();
    nowMs = 1500;
    tick();
    expect(calls).toEqual(['present:0', 'present:0.5']);
  });

  it('stops requesting frames when animation is off and nothing is pending', () => {
    s.setAnimating(true);
    tick();
    s.setAnimating(false);
    tick();
    expect(pendingFrames()).toBe(0);
  });

  it('flushSync runs pending work immediately and cancels the scheduled frame', () => {
    s.invalidateComposite();
    s.flushSync();
    expect(calls).toEqual(['composite', 'present:0']);
    expect(pendingFrames()).toBe(0);
  });

  it('dispose cancels the pending frame', () => {
    s.invalidatePresent();
    s.dispose();
    tick();
    expect(calls).toEqual([]);
  });
});
