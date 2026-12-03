import { beforeEach, describe, expect, it } from 'vitest';
import { createHistory, type History, type SnapshotHandler } from './history';

describe('createHistory', () => {
  let state: Map<string, number>;
  let nowMs: number;
  let bytesPer: number;
  let changes: Array<{ canUndo: boolean; canRedo: boolean; pushed: boolean }>;
  let h: History;

  const makeHandler = (): SnapshotHandler => ({
    capture: (target) =>
      state.has(target) ? { payload: state.get(target), bytes: bytesPer } : null,
    apply: (target, payload) => {
      state.set(target, payload as number);
    },
  });

  const make = (budgetBytes: number): History =>
    createHistory({
      budgetBytes,
      handlers: { val: makeHandler() },
      onChange: (info) => changes.push(info),
      now: () => nowMs,
    });

  beforeEach(() => {
    state = new Map([
      ['a', 1],
      ['b', 0],
    ]);
    nowMs = 0;
    bytesPer = 10;
    changes = [];
    h = make(1000);
  });

  it('undo restores the before-state and redo re-applies the after-state', () => {
    h.push('val', 'a');
    state.set('a', 2);
    expect(h.undo()).toEqual({ kind: 'val', target: 'a' });
    expect(state.get('a')).toBe(1);
    expect(h.redo()).toEqual({ kind: 'val', target: 'a' });
    expect(state.get('a')).toBe(2);
  });

  it('returns null when there is nothing to undo or redo', () => {
    expect(h.undo()).toBeNull();
    expect(h.redo()).toBeNull();
  });

  it('a new push clears redo', () => {
    h.push('val', 'a');
    state.set('a', 2);
    h.undo();
    expect(h.canRedo()).toBe(true);
    h.push('val', 'a');
    expect(h.canRedo()).toBe(false);
  });

  it('undo order is strictly last-in-first-out across targets', () => {
    h.push('val', 'a');
    state.set('a', 2);
    h.push('val', 'b');
    state.set('b', 9);
    h.undo();
    expect(state.get('b')).toBe(0);
    expect(state.get('a')).toBe(2);
    h.undo();
    expect(state.get('a')).toBe(1);
  });

  it('pushCoalesced skips a same kind+target push inside the window', () => {
    h.pushCoalesced('val', 'a', 650);
    nowMs += 100;
    h.pushCoalesced('val', 'a', 650);
    h.undo();
    expect(h.canUndo()).toBe(false);
  });

  it('pushCoalesced ages from the original push and pushes again after the window', () => {
    h.pushCoalesced('val', 'a', 650);
    nowMs = 400;
    h.pushCoalesced('val', 'a', 650); // coalesced, must not refresh age
    nowMs = 700;
    h.pushCoalesced('val', 'a', 650); // 700 - 0 >= 650 -> new entry
    h.undo();
    expect(h.canUndo()).toBe(true);
  });

  it('pushCoalesced pushes when kind or target differs', () => {
    h.pushCoalesced('val', 'a', 650);
    h.pushCoalesced('val', 'b', 650);
    h.undo();
    expect(h.canUndo()).toBe(true);
  });

  it('drops the oldest entries when over budget', () => {
    h = make(25);
    for (const v of [1, 2, 3]) {
      state.set('a', v);
      h.push('val', 'a');
    }
    expect(h.totalBytes()).toBe(20);
    h.undo();
    h.undo();
    expect(h.canUndo()).toBe(false);
    // oldest (before-state 1) was dropped; the earliest remaining is 2
    expect(state.get('a')).toBe(2);
  });

  it('drops redo entries once only the newest undo entry remains and it is still over budget', () => {
    h = make(35);
    h.push('val', 'a');
    state.set('a', 2);
    h.push('val', 'a');
    state.set('a', 3);
    bytesPer = 30; // the redo snapshot captured by undo is large
    h.undo(); // undo: 10 (kept, newest), redo: 30 -> 40 > 35 -> redo dropped
    expect(h.canUndo()).toBe(true);
    expect(h.canRedo()).toBe(false);
    expect(h.totalBytes()).toBe(10);
  });

  it('keeps the newest entry even when it alone exceeds the budget', () => {
    h = make(25);
    h.push('val', 'a');
    h.push('val', 'a');
    bytesPer = 100;
    h.push('val', 'a');
    expect(h.canUndo()).toBe(true);
    expect(h.totalBytes()).toBe(100);
    h.undo();
    expect(h.canUndo()).toBe(false);
  });

  it('skips entries whose target is gone', () => {
    h.push('val', 'a');
    state.set('a', 2);
    h.push('val', 'b');
    state.set('b', 5);
    state.delete('b');
    expect(h.undo()).toEqual({ kind: 'val', target: 'a' });
    expect(state.get('a')).toBe(1);
    expect(h.canUndo()).toBe(false);
  });

  it('returns null when every remaining entry targets something gone', () => {
    h.push('val', 'a');
    state.delete('a');
    expect(h.undo()).toBeNull();
    expect(h.canUndo()).toBe(false);
    expect(h.canRedo()).toBe(false);
  });

  it('does not store an entry when capture returns null on push', () => {
    h.push('val', 'missing');
    expect(h.canUndo()).toBe(false);
    expect(h.totalBytes()).toBe(0);
  });

  it('onChange reports pushed=true only for push, not undo/redo/clear', () => {
    h.push('val', 'a');
    state.set('a', 2);
    expect(changes).toEqual([{ canUndo: true, canRedo: false, pushed: true }]);
    h.undo();
    expect(changes[1]).toEqual({ canUndo: false, canRedo: true, pushed: false });
    h.redo();
    expect(changes[2]).toEqual({ canUndo: true, canRedo: false, pushed: false });
    h.clear();
    expect(changes[3]).toEqual({ canUndo: false, canRedo: false, pushed: false });
    expect(changes).toHaveLength(4);
  });

  it('clear empties both stacks and bytes', () => {
    h.push('val', 'a');
    state.set('a', 2);
    h.undo();
    h.clear();
    expect(h.canUndo()).toBe(false);
    expect(h.canRedo()).toBe(false);
    expect(h.totalBytes()).toBe(0);
  });

  it('totalBytes counts undo and redo together', () => {
    h.push('val', 'a');
    state.set('a', 2);
    expect(h.totalBytes()).toBe(10);
    h.undo();
    expect(h.totalBytes()).toBe(10);
    h.redo();
    expect(h.totalBytes()).toBe(10);
  });
});
