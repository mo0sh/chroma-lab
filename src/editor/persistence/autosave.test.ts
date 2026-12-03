import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { createAutosave, type Autosave } from './autosave';

type Status = 'idle' | 'saving' | 'saved' | 'error';

describe('createAutosave', () => {
  let busy: boolean;
  let save: Mock<() => Promise<void>>;
  let status: Status[];
  let a: Autosave;

  beforeEach(() => {
    vi.useFakeTimers();
    busy = false;
    status = [];
    save = vi.fn(() => Promise.resolve());
    a = createAutosave({
      delayMs: 1500,
      isBusy: () => busy,
      save,
      onStatus: (s) => status.push(s),
    });
  });

  afterEach(() => {
    a.dispose();
    vi.useRealTimers();
  });

  it('saves once, 1.5 s after the last of several edits', async () => {
    a.notifyEdit();
    vi.advanceTimersByTime(1000);
    a.notifyEdit();
    vi.advanceTimersByTime(1499);
    expect(save).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(save).toHaveBeenCalledTimes(1);
    expect(a.hasUnsaved()).toBe(false);
    expect(status).toEqual(['saving', 'saved']);
  });

  it('waits while a gesture is in progress', async () => {
    busy = true;
    a.notifyEdit();
    await vi.advanceTimersByTimeAsync(4000);
    expect(save).not.toHaveBeenCalled();
    busy = false;
    await vi.advanceTimersByTimeAsync(1500);
    expect(save).toHaveBeenCalledTimes(1);
  });

  it('an edit made during a save keeps the document unsaved and saves again', async () => {
    let finishFirst!: () => void;
    save.mockImplementationOnce(() => new Promise<void>((r) => (finishFirst = r)));
    a.notifyEdit();
    await vi.advanceTimersByTimeAsync(1500);
    expect(save).toHaveBeenCalledTimes(1);

    a.notifyEdit(); // edit lands while the first save is still in flight
    finishFirst();
    await vi.advanceTimersByTimeAsync(0);
    expect(a.hasUnsaved()).toBe(true);

    await vi.advanceTimersByTimeAsync(1500);
    expect(save).toHaveBeenCalledTimes(2);
    expect(a.hasUnsaved()).toBe(false);
  });

  it('never runs two saves at once', async () => {
    let finishFirst!: () => void;
    save.mockImplementationOnce(() => new Promise<void>((r) => (finishFirst = r)));
    a.notifyEdit();
    await vi.advanceTimersByTimeAsync(1500);
    a.notifyEdit();
    await vi.advanceTimersByTimeAsync(5000); // timer fires again while the first save is pending
    expect(save).toHaveBeenCalledTimes(1);
    finishFirst();
    await vi.advanceTimersByTimeAsync(1500);
    expect(save).toHaveBeenCalledTimes(2);
    expect(a.hasUnsaved()).toBe(false);
  });

  it('a failed save reports error and stays unsaved', async () => {
    save.mockRejectedValueOnce(new Error('QuotaExceededError'));
    a.notifyEdit();
    await vi.advanceTimersByTimeAsync(1500);
    expect(status).toContain('error');
    expect(a.hasUnsaved()).toBe(true);
    // No automatic retry loop; the next edit schedules a new attempt.
    await vi.advanceTimersByTimeAsync(10_000);
    expect(save).toHaveBeenCalledTimes(1);
    a.notifyEdit();
    await vi.advanceTimersByTimeAsync(1500);
    expect(save).toHaveBeenCalledTimes(2);
    expect(a.hasUnsaved()).toBe(false);
    expect(status[status.length - 1]).toBe('saved');
  });

  it('does not save when nothing changed', async () => {
    await vi.advanceTimersByTimeAsync(5000);
    expect(save).not.toHaveBeenCalled();
    expect(a.hasUnsaved()).toBe(false);
  });

  it('saveNow saves immediately, even with nothing dirty, and cancels the pending autosave', async () => {
    await a.saveNow();
    expect(save).toHaveBeenCalledTimes(1);

    a.notifyEdit();
    expect(a.hasUnsaved()).toBe(true);
    await a.saveNow();
    expect(save).toHaveBeenCalledTimes(2);
    expect(a.hasUnsaved()).toBe(false);
    await vi.advanceTimersByTimeAsync(5000);
    expect(save).toHaveBeenCalledTimes(2);
  });

  it('saveNow resolves (does not throw) when the save fails, and reports error', async () => {
    save.mockRejectedValueOnce(new Error('QuotaExceededError'));
    a.notifyEdit();
    await expect(a.saveNow()).resolves.toBeUndefined();
    expect(status).toContain('error');
    expect(a.hasUnsaved()).toBe(true);
  });

  it('saveNow during an in-flight save waits for it, then saves again', async () => {
    let finishFirst!: () => void;
    save.mockImplementationOnce(() => new Promise<void>((r) => (finishFirst = r)));
    a.notifyEdit();
    await vi.advanceTimersByTimeAsync(1500);
    const manual = a.saveNow();
    await vi.advanceTimersByTimeAsync(0);
    expect(save).toHaveBeenCalledTimes(1);
    finishFirst();
    await manual;
    expect(save).toHaveBeenCalledTimes(2);
  });
});
