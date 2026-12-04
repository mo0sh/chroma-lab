# Foundation (Plan 1 of 3) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give CHROMA//LAB the pieces that the selection model and the new layout (Plans 2 and 3) will build on:
- React 19
- a Zustand store
- a WebGL engine split into a composite step and a present step, driven by a frame scheduler
- one document-wide undo/redo history
- faster, safer saving

The app looks and behaves the same as today, except for three user-visible changes: redo works, the whole document shares one undo history, and autosave no longer loses stroke edits.

**Architecture:**
- Document and view state move out of `App.tsx` into a Zustand store. A render scheduler subscribes to it and decides when to call `engine.composite()` (only when the document changes) and `engine.present()` (when the document or the view changes).
- Undo uses snapshot swapping: an entry stores the *before* state of one target, and undoing captures the current state for redo. That means every existing "push undo before mutating" call site keeps working unchanged.
- Persistence keeps IndexedDB but moves to DB version 2:
  - a light metadata store for listing projects
  - Blob storage for canvases
  - re-encoding only what changed
  - an autosave controller that never fires in the middle of a gesture

**Tech Stack:**
- React 19, TypeScript 5 (strict), Vite 6
- Zustand 5
- Vitest, with `fake-indexeddb` for the database tests
- WebGL2

**Spec:** `docs/superpowers/specs/2026-11-28-selection-and-ui-redesign-design.md`. This plan covers spec phases 0–2 ("Phasing").
- Plan 2 covers phase 3: `MaskBuffer`, selections, baked masks, mask-stack migration.
- Plan 3 covers phases 4–6: layout A, the new tools, tablet input, clean-up.

Spec items from phases 1–2 that are deliberately deferred:
- **Plan 2:** `R8` mask/selection textures with dirty-rect `texSubImage2D`, the `maskItemCanvases` leak, and mask-stack-to-baked-mask migration on load. These all arrive with `MaskBuffer`, which replaces the canvases they would touch.
- **Plan 3:** slider undo grouped per drag (pointer down to up). Until then the existing 650/700 ms debounce is kept through `pushCoalesced`, because the panels that would emit drag boundaries are rewritten in Plan 3.

## Global Constraints

- Branch: `redesign/selection-ui`. Every commit leaves `npm run build` (`tsc`, `strict: true`) and `npm test` passing and the app usable. Tasks 4 and 9 change APIs that `App.tsx` uses, so they are committed together with Tasks 5 and 10.
- Persistence stays in IndexedDB `chromalab_projects_db` and localStorage keys `chromalab.*.v1`.
  - New fields are optional or defaulted on load.
  - Projects and JSON files saved before this plan must still open, and look the same.
- Undo history memory budget: **256 MB** (`268_435_456` bytes). The oldest entries are dropped first.
- Autosave runs **1.5 s** after the last edit and never while a gesture (stroke, pen, transform drag) is in progress.
- Saving does not clear history.
- Keep the `?? default` pattern in `render`/`composite` for fields older projects lack (see `CLAUDE.md`).
- No new runtime dependencies beyond `zustand`. Dev dependencies: `vitest` and `fake-indexeddb`. (UI SDK is installed in Plan 3.)

## Review Focus

1. **A project saved before this plan** (DB v1, data-URL masks, mask stacks, paint layers, image assets) opens from the dashboard and from auto-restore, and looks identical. Covered by the v1-upgrade test in Task 9 and the manual check in Task 10.
2. **Undo right after deleting an image layer whose asset a duplicate also uses** restores the layer with its texture, mask and thumbnail, and the duplicate still renders. Manual check in Task 8.
3. **Eyedropper with Compare, mask tint, or marching ants showing** picks the composited image color, not the overlay. Manual check in Task 5.
4. **A save that fails** (for example a storage quota error) shows the error state. The document stays "unsaved", so the `beforeunload` guard still warns. Test in Task 10.
5. **A single undo entry larger than the whole budget** (for example a crop of a huge image) is kept as the latest entry, so the user can still undo that step, while every older entry is dropped. Test in Task 7.

---

### Task 1: React 19, Vitest and Zustand

**Files:**
- Modify: `package.json`
- Create: `vitest.config.ts`
- Modify: any `src/**` file `tsc` flags after the upgrade
- Modify: `CLAUDE.md` (Commands section)

**Interfaces:**
- Produces:
  - `npm test` runs `vitest run --passWithNoTests`
  - tests live in `src/**/*.test.ts`
  - Vitest environment is `node`

- [ ] **Step 1: Create the branch.** Commit the spec, this plan, `CLAUDE.md` and the `.gitignore` change already in the working tree.

```powershell
git checkout -b redesign/selection-ui
git add docs CLAUDE.md .gitignore
git commit -m "docs: selection/UI redesign spec, foundation plan, CLAUDE.md"
```

- [ ] **Step 2: Upgrade dependencies.**

```powershell
npm install react@^19 react-dom@^19 zustand@^5
npm install -D @types/react@^19.2.10 @types/react-dom@^19 vitest fake-indexeddb
```

If npm warns about a peer conflict, check `lucide-react`: upgrade it if its peer range excludes React 19.

- [ ] **Step 3: Add the test script and config.**
  - In `package.json`, add `"test": "vitest run --passWithNoTests"`.
  - In `vitest.config.ts`: `test: { environment: 'node', include: ['src/**/*.test.ts'] }`.

- [ ] **Step 4: Run `npm run build` and fix every type error.** Expected fixes with React 19 types:
  - `useRef<T>()` with no argument becomes `useRef<T | undefined>(undefined)` or `useRef<T>(null)`.
  - The global `JSX` namespace becomes `React.JSX`.
  - Fix ref-callback return types.
  - Change no behavior.

  Expected: build PASS.

- [ ] **Step 5: Run `npm test`.** Expected: exits 0 with "No test files found".

- [ ] **Step 6: Check the app by hand.** Start the dev server. Load a sample, paint a mask, change an effect, and open the dashboard. All of it works as before, and the console shows no React errors.

- [ ] **Step 7: Update `CLAUDE.md`.**
  - Replace the "There is no test runner" sentence with `npm test` (Vitest, pure modules only).
  - Keep `npm run build` as the type check.

- [ ] **Step 8: Commit.**

```powershell
git add -A
git commit -m "chore: upgrade to React 19, add Vitest and Zustand"
```

---

### Task 2: Render scheduler

**Files:**
- Create: `src/editor/render/scheduler.ts`
- Test: `src/editor/render/scheduler.test.ts`

**Interfaces:**
- Produces:

```ts
export interface FrameSource {
  composite(): void;
  present(timeSeconds: number): void;
}
export interface RenderScheduler {
  invalidateComposite(): void;   // implies a present in the same frame
  invalidatePresent(): void;
  setAnimating(on: boolean): void; // while on: present every frame with elapsed time since it was turned on; composite only if invalidated
  flushSync(): void;             // run any pending composite, then present, now; cancel the scheduled frame
  dispose(): void;
}
export function createRenderScheduler(
  src: FrameSource,
  raf?: (cb: FrameRequestCallback) => number,
  caf?: (id: number) => void,
  now?: () => number,
): RenderScheduler;
```

- [ ] **Step 1: Write the failing tests.** Use a fake `raf` that queues callbacks and a `tick()` that runs them. `src` is a spy recording `'composite'` and `'present:<t>'`.

```ts
it('coalesces repeated composite invalidations into one composite and one present per frame', () => {
  s.invalidateComposite(); s.invalidateComposite(); s.invalidatePresent(); tick();
  expect(calls).toEqual(['composite', 'present:0']);
});
it('present-only invalidation never composites', () => {
  s.invalidatePresent(); tick(); expect(calls).toEqual(['present:0']);
});
it('animating presents every frame with elapsed seconds and does not composite', () => {
  nowMs = 1000; s.setAnimating(true); tick(); nowMs = 1500; tick();
  expect(calls).toEqual(['present:0', 'present:0.5']);
});
it('stops requesting frames when animation is off and nothing is pending', () => {
  s.setAnimating(true); tick(); s.setAnimating(false); tick();
  expect(pendingFrames()).toBe(0);
});
it('flushSync runs pending work immediately and cancels the scheduled frame', () => {
  s.invalidateComposite(); s.flushSync();
  expect(calls).toEqual(['composite', 'present:0']); expect(pendingFrames()).toBe(0);
});
it('dispose cancels the pending frame', () => {
  s.invalidatePresent(); s.dispose(); tick(); expect(calls).toEqual([]);
});
```

- [ ] **Step 2: Run `npm test`.** Expected: FAIL, module not found.

- [ ] **Step 3: Implement `createRenderScheduler`.** Default `raf`, `caf` and `now` are `requestAnimationFrame`, `cancelAnimationFrame` and `performance.now`. While not animating, `present` gets time 0.

- [ ] **Step 4: Run `npm test`.** Expected: PASS.

- [ ] **Step 5: Commit.** The scheduler is not imported yet, so the build stays green.

```powershell
git add src/editor/render
git commit -m "feat: frame-coalescing render scheduler"
```

---

### Task 3: Editor store

**Files:**
- Create: `src/editor/store.ts` (factory and types)
- Create: `src/editor/appStore.ts` (the app's singleton, starter samples and default layers moved from `App.tsx:219,239-267`)
- Test: `src/editor/store.test.ts`

**Interfaces:**
- Produces:

```ts
export type Updater<T> = T | ((prev: T) => T);
export interface DocumentSlice {
  projectId: string; projectName: string;
  baseImage: ImageAsset; layerAssets: Record<string, ImageAsset>;
  baseTone: BaseToneParams; layers: EffectLayer[]; activeLayerId: string | null;
}
export interface ViewSlice {
  viewMode: 'editor' | 'dashboard'; zoom: number; pan: { x: number; y: number };
  showMaskOverlay: boolean; showMaskOutline: boolean; compareEnabled: boolean; splitX: number;
}
export interface EditorActions {
  setProjectId(u: Updater<string>): void; setProjectName(u: Updater<string>): void;
  setBaseImage(u: Updater<ImageAsset>): void; setLayerAssets(u: Updater<Record<string, ImageAsset>>): void;
  setBaseTone(u: Updater<BaseToneParams>): void; setLayers(u: Updater<EffectLayer[]>): void;
  setActiveLayerId(u: Updater<string | null>): void;
  setViewMode(u: Updater<'editor' | 'dashboard'>): void; setZoom(u: Updater<number>): void;
  setPan(u: Updater<{ x: number; y: number }>): void; setShowMaskOverlay(u: Updater<boolean>): void;
  setShowMaskOutline(u: Updater<boolean>): void; setCompareEnabled(u: Updater<boolean>): void;
  setSplitX(u: Updater<number>): void;
}
export type EditorState = DocumentSlice & ViewSlice & EditorActions;
export const DOCUMENT_KEYS: readonly (keyof DocumentSlice)[];  // used by the render subscription
export const VIEW_KEYS: readonly (keyof ViewSlice)[];
export function createEditorStore(initial: DocumentSlice & ViewSlice): StoreApi<EditorState>; // zustand/vanilla
// appStore.ts
export const starterSamples: ImageAsset[];
export const editorStore: StoreApi<EditorState>;
export function useEditor<T>(selector: (s: EditorState) => T): T; // useStore(editorStore, selector)
```

- [ ] **Step 1: Write the failing tests** (build a fixture `DocumentSlice & ViewSlice` with a stub `ImageAsset`).

```ts
it('setters accept a value', () => { store.getState().setZoom(2); expect(store.getState().zoom).toBe(2); });
it('setters accept an updater of the previous value', () => {
  store.getState().setLayers((prev) => [...prev, layerB]);
  expect(store.getState().layers.map((l) => l.id)).toEqual(['a', 'b']);
});
it('DOCUMENT_KEYS and VIEW_KEYS cover every slice field exactly once', () => {
  expect(new Set([...DOCUMENT_KEYS, ...VIEW_KEYS]).size).toBe(DOCUMENT_KEYS.length + VIEW_KEYS.length);
  expect([...DOCUMENT_KEYS, ...VIEW_KEYS].sort()).toEqual(Object.keys(fixture).sort());
});
```

- [ ] **Step 2: Run `npm test`.** Expected: FAIL, module not found.

- [ ] **Step 3: Implement `store.ts` and `appStore.ts`.**
  - `appStore.ts` builds the initial state from `createSampleImages()[0]`.
  - The default layer list is copied verbatim from `App.tsx:239-267`.
  - The initial view values come from `App.tsx:222,308-313`, so behavior is unchanged.

- [ ] **Step 4: Run `npm test` and `npm run build`.** Expected: PASS. The store is not imported yet.

- [ ] **Step 5: Commit.**

```powershell
git add src/editor/store.ts src/editor/appStore.ts src/editor/store.test.ts
git commit -m "feat: editor store for document and view state"
```

---

### Task 4: Engine: composite/present split, uniform cache, composite sampling

**Files:**
- Modify: `src/engine/webglEngine.ts:717-1087` (class `ChromaWebGLEngine`)

**Interfaces:**
- Produces:

```ts
export interface CompositeOptions {
  baseImageId: string;
  baseTone: BaseToneParams;
  layers: EffectLayer[];
}
export interface PresentOptions {
  baseImageId: string;           // compare view shows the base texture
  activeLayer: EffectLayer | undefined;
  showMaskOverlay: boolean;
  showMaskOutline: boolean;
  compareEnabled: boolean;
  splitX: number;
  zoom: number;
  time: number;                  // seconds, drives marching ants
  forExport: boolean;            // suppresses compare/overlay/outline
}
class ChromaWebGLEngine {
  composite(o: CompositeOptions): void;   // base + layer passes into an FBO; remembers which FBO holds the result
  present(o: PresentOptions): void;       // display pass only, samples the stored result FBO; no-op before the first composite
  hasComposite(): boolean;
  sampleCompositeColor(x: number, y: number): { r: number; g: number; b: number; hex: string }; // canvas-pixel coords, same convention as the old sampleRenderedColor
}
```

`render()` and `sampleRenderedColor()` are removed.

- [ ] **Step 1: Cache uniform locations.** Add a private `uloc(prog: WebGLProgram, name: string): WebGLUniformLocation | null`, backed by `Map<WebGLProgram, Map<string, WebGLUniformLocation | null>>`. Replace the `bloc`/`loc`/`dloc` closures with it.

- [ ] **Step 2: Split `render()` into `composite()` and `present()`.**
  - Move lines 895–1017 (base pass and layer passes) into `composite()`. Store the final `readIdx` in `private resultIdx: 0 | 1` and set `private composited = true`.
  - Move lines 1019–1050 into `present()`, binding `this.fboTexs[this.resultIdx]`. The `activeLayer` and `forExport` handling stays the same as today's lines 1024–1048.

- [ ] **Step 3: Replace `sampleRenderedColor` with `sampleCompositeColor`.** Bind `this.fbos[this.resultIdx]` instead of the default framebuffer. Keep the same clamping and y-flip, then re-bind `null`.

- [ ] **Step 4: Turn off `preserveDrawingBuffer`.** Set it to `false` in the constructor's `getContext` options.

- [ ] **Step 5: Run `npm run build`.**
  - Expected: FAIL only in `src/App.tsx`, at the old `render`/`sampleRenderedColor` call sites.
  - Fix those in Task 5, which commits both tasks together.

---

### Task 5: Wire `App.tsx` to the store, scheduler and new engine API

**Files:**
- Modify: `src/App.tsx`. Affected spots:
  - state at 222–234, 239–268 and 308–313
  - refs 336–339 (`layersRef`, `baseImageRef`)
  - `renderFrame` at 463–492
  - the engine init effect at 495–549
  - the ants effect at 597–614
  - the eyedropper at ~2164
  - export at 2599–2609
  - the thumbnail at 2264–2276

**Interfaces:**
- Consumes:
  - `editorStore` and `useEditor` (Task 3)
  - `createRenderScheduler` (Task 2)
  - `engine.composite`, `engine.present`, `engine.sampleCompositeColor` (Task 4)
- Produces, inside `App`:
  - `schedulerRef: React.MutableRefObject<RenderScheduler | null>`
  - `requestComposite(): void`, which replaces every `renderFrame(false)` call
  - `renderForCapture(): void`, which runs `present({...forExport: true})` after `flushSync()`, for synchronous canvas reads

- [ ] **Step 1: Replace the `useState` pairs** for every `DocumentSlice`/`ViewSlice` field with `useEditor` selectors plus setters. The setter names and signatures are unchanged, so call sites stay the same.
  - Replace `layersRef.current` and `baseImageRef.current` with `editorStore.getState().layers` and `.baseImage`, and delete the mirroring effects.
  - Import `starterSamples` from `appStore.ts`.

- [ ] **Step 2: Create the scheduler in the engine init effect.**
  - Its `FrameSource.composite` reads `editorStore.getState()` and calls `engine.composite`.
  - Its `present(t)` calls `engine.present` with the current view state and `activeLayer` (the layer matching `activeLayerId`).
  - Dispose the scheduler in the effect's cleanup.

- [ ] **Step 3: Subscribe the scheduler to the store** with one `editorStore.subscribe((s, prev) => …)`:
  - Any changed `DOCUMENT_KEYS` field calls `invalidateComposite()`.
  - Otherwise, any changed `VIEW_KEYS` field calls `invalidatePresent()`.

- [ ] **Step 4: Remove `renderFrame` and the render-on-every-change effect.**
  - Every former `renderFrame(false)` after a mask, paint or asset upload becomes `requestComposite()`.
  - The ants effect becomes `scheduler.setAnimating(shouldAnimate)`, with the same `shouldAnimate` expression as line 602.

- [ ] **Step 5: Export and thumbnail.**
  - Call `renderForCapture()`, read `canvasRef.current` synchronously in the same task (`toDataURL` / `drawImage`), then call `invalidatePresent()`.
  - The eyedropper calls `engine.sampleCompositeColor(pt.x, pt.y)`.

- [ ] **Step 6: Run `npm run build` and `npm test`.** Expected: both PASS.

- [ ] **Step 7: Check in the browser.**
  1. Painting a mask, moving sliders, zooming and panning all update the canvas.
  2. The ants animate.
  3. With an effect slider idle and ants on, a Performance recording shows only the display pass running per frame (no layer passes).
  4. Export PNG and the dashboard thumbnail contain the image without the ants or the compare split.
  5. **Review Focus 3:** turn on Compare and the mask tint, then use the eyedropper on the right half. It returns the composited color, matching what Export shows at that pixel.

- [ ] **Step 8: Commit.**

```powershell
git add -A
git commit -m "feat: editor store, composite/present split, frame scheduler, composite eyedropper"
```

---

### Task 6: GPU texture and thumbnail URL lifecycle

**Files:**
- Modify: `src/App.tsx`:
  - `handleDeleteLayer` at 1937–1958
  - the base-image sync effect at 563–585
  - `resetProjectCanvases` at 2360
  - `handleOpenSavedProject` and `handleCreateProjectFromAsset`
- Create: `src/editor/assets.ts`
- Test: `src/editor/assets.test.ts`

**Interfaces:**
- Produces:
  - `releaseAssetUrl(asset: ImageAsset, revoke?: (url: string) => void): void`. It revokes `asset.thumbnailUrl` only when it starts with `blob:`.
  - `texturesForLayer(layer: EffectLayer, allLayers: EffectLayer[]): { maskId: string; imageIds: string[] }`. `imageIds` contains:
    - `layer.id` for paint layers
    - `layer.sourceImageId` for image layers, only when no *other* layer in `allLayers` uses it

- [ ] **Step 1: Write the failing tests.**

```ts
it('revokes blob thumbnails only', () => {
  const revoked: string[] = [];
  releaseAssetUrl({ ...asset, thumbnailUrl: 'blob:x' }, (u) => revoked.push(u));
  releaseAssetUrl({ ...asset, thumbnailUrl: 'data:image/png;base64,AA' }, (u) => revoked.push(u));
  expect(revoked).toEqual(['blob:x']);
});
it('keeps a shared image texture while a duplicate still uses it', () => {
  expect(texturesForLayer(imgA, [imgA, imgADuplicate]).imageIds).toEqual([]);
  expect(texturesForLayer(imgA, [imgA]).imageIds).toEqual(['asset-1']);
});
it('a paint layer owns its texture', () => {
  expect(texturesForLayer(paint, [paint]).imageIds).toEqual([paint.id]);
});
```

- [ ] **Step 2: Run `npm test`.** Expected: FAIL.

- [ ] **Step 3: Implement both helpers.**

- [ ] **Step 4: Use them in `App.tsx`.**
  - **`handleDeleteLayer`:** delete the textures `texturesForLayer` returns (`deleteMask(maskId)`, then `deleteImage(id)` for each image id), instead of today's `deleteImage(id)`.
    - Do **not** remove the asset from `layerAssets` or revoke its URL. Undo must be able to restore the layer (Task 8).
  - **Base image sync effect:** keep the previous base id in a ref, and call `engine.deleteImage(prevId)` when the id changes.
  - **Project switch and new project:** before replacing state, call `releaseAssetUrl` on the old base image and every old `layerAssets` entry.

- [ ] **Step 5: Run `npm test` and `npm run build`.** Expected: PASS.

- [ ] **Step 6: Commit.**

```powershell
git add -A
git commit -m "fix: delete textures by owner, drop old base texture, revoke blob thumbnails"
```

---

### Task 7: History module

**Files:**
- Create: `src/editor/history/history.ts`
- Test: `src/editor/history/history.test.ts`

**Interfaces:**
- Produces:

```ts
export interface Snapshot { payload: unknown; bytes: number }
export interface SnapshotHandler {
  capture(target: string): Snapshot | null;   // null = target gone, entry is skipped
  apply(target: string, payload: unknown): void;
}
export interface HistoryOptions {
  budgetBytes: number;                         // 268_435_456 in the app
  handlers: Record<string, SnapshotHandler>;   // keyed by entry kind
  onChange?: (info: { canUndo: boolean; canRedo: boolean; pushed: boolean }) => void;
  now?: () => number;
}
export interface History {
  push(kind: string, target: string): void;                          // capture "before" now; clears redo
  pushCoalesced(kind: string, target: string, windowMs: number): void; // no-op if the newest undo entry has same kind+target and is younger than windowMs
  undo(): { kind: string; target: string } | null;  // captures current state for redo, applies the entry
  redo(): { kind: string; target: string } | null;
  canUndo(): boolean; canRedo(): boolean;
  totalBytes(): number;
  clear(): void;
}
export function createHistory(opts: HistoryOptions): History;
```

The budget counts undo and redo entries together. When it is over budget, drop the oldest undo entries first, then the oldest redo entries, but **never the newest undo entry**.

- [ ] **Step 1: Write the failing tests.** Use a fake handler over an in-memory `Map<string, number>` with `bytes: 10`.

```ts
it('undo restores the before-state and redo re-applies the after-state', () => {
  h.push('val', 'a'); state.set('a', 2);
  expect(h.undo()).toEqual({ kind: 'val', target: 'a' }); expect(state.get('a')).toBe(1);
  h.redo(); expect(state.get('a')).toBe(2);
});
it('a new push clears redo', () => { h.push('val','a'); state.set('a',2); h.undo(); h.push('val','a'); expect(h.canRedo()).toBe(false); });
it('undo order is strictly last-in-first-out across targets', () => {
  h.push('val','a'); state.set('a',2); h.push('val','b'); state.set('b',9);
  h.undo(); expect(state.get('b')).toBe(0); expect(state.get('a')).toBe(2);
});
it('pushCoalesced skips a same kind+target push inside the window', () => {
  h.pushCoalesced('val','a',650); nowMs += 100; h.pushCoalesced('val','a',650);
  h.undo(); expect(h.canUndo()).toBe(false);
});
it('drops the oldest entries when over budget', () => { /* budget 25, three pushes of 10 → 2 remain */ });
it('keeps the newest entry even when it alone exceeds the budget', () => {
  /* budget 25, handler returns bytes 100 → canUndo() true, totalBytes() 100, older entries gone */
});
it('skips entries whose target is gone', () => { /* capture returns null on undo → entry discarded, next one undone */ });
it('onChange reports pushed=true only for push, not undo/redo', () => { /* … */ });
```

- [ ] **Step 2: Run `npm test`.** Expected: FAIL.

- [ ] **Step 3: Implement `createHistory`.**

- [ ] **Step 4: Run `npm test`.** Expected: PASS.

- [ ] **Step 5: Commit.**

```powershell
git add src/editor/history
git commit -m "feat: document-wide snapshot-swap undo/redo history with byte budget"
```

---

### Task 8: Use the history in `App.tsx`, and add redo

**Files:**
- Modify: `src/App.tsx`:
  - types at 87–108
  - refs 332–335
  - 616–720 (undo depth and `push*Undo`)
  - `handleUndo` at 747–849
  - crop at 1960–2050
  - layer add/duplicate/delete/move handlers
  - `resetProjectCanvases`
  - keyboard at ~2643
- Create: `src/editor/history/appHandlers.ts`
- Modify: `src/components/LeftPanel.tsx` (add a redo button next to undo)

**Interfaces:**
- Consumes: `createHistory` (Task 7), `editorStore` (Task 3).
- Produces:

```ts
// appHandlers.ts — builds the SnapshotHandler map from App's refs
export interface AppHistoryDeps {
  store: StoreApi<EditorState>;
  maskCanvases: Map<string, HTMLCanvasElement>;
  maskItemCanvases: Map<string, HTMLCanvasElement>;
  paintCanvases: Map<string, HTMLCanvasElement>;
  getEngine(): ChromaWebGLEngine | null;
  requestComposite(): void;
  rebakeLayerMask(layerId: string, stack: MaskComponent[]): void;
  bumpProjectLoadNonce(): void;          // crop restore re-initialises textures
}
export const HISTORY_KINDS: { mask: 'mask'; maskStack: 'maskStack'; paint: 'paint';
  transform: 'transform'; effects: 'effects'; layerList: 'layerList'; crop: 'crop' };
export function createAppHistoryHandlers(deps: AppHistoryDeps): Record<string, SnapshotHandler>;
```

**What each kind captures** (target is a layer id, except `layerList` and `crop`, whose target is `'document'`):

| Kind | Captures |
|---|---|
| `mask` | mask canvas `ImageData` |
| `maskStack` | `maskStack`, `maskEnabled`, `invertMask`, plus `ImageData` of its paint components (today's `pushMaskUndo` branch) |
| `paint` | paint canvas `ImageData` |
| `transform` | `{...transform}` |
| `effects` | `effects`, `blendMode`, `solidColor` |
| `layerList` | layers array, `activeLayerId`, and **references** (not copies) to every layer's mask, mask-item and paint canvases. Bytes = 4·w·h per referenced canvas. On apply, put the canvases back into the maps and re-upload every mask and paint texture, plus the image textures of restored image layers, from `layerAssets`. |
| `crop` | today's `CropUndoEntry` contents (base image, layers, all canvases as `ImageData`) |

Applying any snapshot with a layer target also calls `setActiveLayerId(target)`.

- [ ] **Step 1: Implement `createAppHistoryHandlers`.**
  - Move the restore code from `handleUndo` (757–847) into the matching `apply` functions.
  - The `capture` functions read the same fields the old `push*` helpers snapshot (642–720).

- [ ] **Step 2: Create one `History` per document in `App`.**
  - Settings: `budgetBytes: 268_435_456`, `onChange` sets `canUndo`/`canRedo` state, and calls `markDirty()` when `pushed` is true.
  - Call `history.clear()` in `resetProjectCanvases`.
  - Delete `undoStackRef`, `cropUndoStackRef`, `undoDepth`, `cropUndoDepth` and the `UndoEntry`/`CropUndoEntry` types.

- [ ] **Step 3: Point the existing push helpers at the history.** Every call site stays the same.

| Helper | Becomes |
|---|---|
| `pushMaskUndo(id)` | `history.push('maskStack' \| 'mask', id)` |
| `pushMaskStackUndoDebounced` | `history.pushCoalesced('maskStack', id, 650)`, or `push` when forced |
| `pushPaintUndo` | `push('paint', id)` |
| `pushTransformUndo` | `push('transform', id)` |
| `pushEffectsUndo` | `pushCoalesced('effects', id, 700)`, or `push` when forced |
| Crop apply | `push('crop', 'document')` before mutating |

- [ ] **Step 4: Make layer structure undoable.** Call `history.push('layerList', 'document')` before the mutation in:
  - add effect layer
  - add image layer
  - add solid layer
  - add paint layer
  - duplicate
  - delete
  - move

- [ ] **Step 5: Undo and redo controls.**
  - `handleUndo` becomes `history.undo()`; add `handleRedo` as `history.redo()`.
  - Keyboard:
    - Ctrl/Cmd+Z: undo
    - Ctrl/Cmd+Shift+Z: redo
    - Ctrl+Y: redo
    - The existing text-input guard stays.
  - LeftPanel gets `onRedo` and `canRedo` props, and a redo button using lucide `Redo2` next to undo.

- [ ] **Step 6: Run `npm run build` and `npm test`.** Expected: PASS.

- [ ] **Step 7: Check in the browser.**
  1. Paint on layer A, change an effect on layer B, then undo twice: B's effect reverts first, then A's paint. Each undo selects that layer.
  2. Redo twice re-applies both.
  3. Crop, then undo: the full pre-crop state comes back. Redo crops again.
  4. Pen strokes on a paint layer undo and redo.
  5. **Review Focus 2:** add an image layer, duplicate it, delete the original, then undo. Both layers render, and the restored layer's mask and thumbnail are intact. Redo deletes it again.

- [ ] **Step 8: Commit.**

```powershell
git add -A
git commit -m "feat: unified undo/redo across layers and crop, undoable layer add/delete/move"
```

---

### Task 9: Persistence layer: DB v2, metadata store, Blob canvases

**Files:**
- Modify: `src/storage/projectStore.ts` (rewrite)
- Modify: `src/types.ts:242-259` (`SavedProjectRecord`)
- Test: `src/storage/projectStore.test.ts`

**Interfaces:**
- Produces:

```ts
// types.ts
export type ImageRef = string | Blob;          // string = data URL (pre-v2 records and JSON files)
export interface SavedProjectRecord {          // field names unchanged for back-compat
  /* … */ baseImageDataUrl: ImageRef;
  masks: Record<string, ImageRef>; maskItemPaints?: Record<string, ImageRef>;
  paints: Record<string, ImageRef>;
  assets: Record<string, { name: string; width: number; height: number; dataUrl: ImageRef }>;
  thumbnailDataUrl: string;                    // stays a small JPEG data URL
}
export interface ProjectMeta { id: string; name: string; updatedAt: number; width: number; height: number; thumbnailDataUrl: string }

// projectStore.ts
export const DB_VERSION = 2;                   // stores: 'projects' (keyPath id), 'projectMeta' (keyPath id)
export function openDb(): Promise<IDBDatabase>;            // one cached connection; reopens if closed/versionchange
export function resetDbConnectionForTests(): void;
export function toMeta(r: SavedProjectRecord): ProjectMeta;
export function listProjectMeta(): Promise<ProjectMeta[]>; // newest first, reads only 'projectMeta'
export function getProject(id: string): Promise<SavedProjectRecord | undefined>;
export function saveProjectRecord(r: SavedProjectRecord): Promise<void>;   // one readwrite tx over both stores
export function deleteProjectRecord(id: string): Promise<void>;            // both stores
export function toPortableRecord(r: SavedProjectRecord): Promise<SavedProjectRecord>; // every Blob → data URL
export function loadImageRef(ref: ImageRef): Promise<HTMLImageElement>;    // Blob via object URL, revoked after load
// sourceToDataUrl stays; listProjects is removed
```

**Upgrade from v1:** in `onupgradeneeded`, when `oldVersion < 2`, create `projectMeta` and use the upgrade transaction's cursor over `projects` to write `toMeta(record)` for each one.

- [ ] **Step 1: Write the failing tests.** Start the file with `import 'fake-indexeddb/auto'`. In `beforeEach`, call `resetDbConnectionForTests()` and `indexedDB.deleteDatabase('chromalab_projects_db')`.

```ts
it('upgrades a v1 database and lists its projects from the meta store', async () => {
  await seedV1([recordOld, recordNew]);              // raw indexedDB.open(name, 1) + put
  const meta = await listProjectMeta();
  expect(meta.map((m) => m.id)).toEqual([recordNew.id, recordOld.id]);
  expect(meta[0]).not.toHaveProperty('layers');
});
it('save writes record and meta; get returns Blobs intact', async () => {
  await saveProjectRecord(withBlobMask);
  const got = await getProject(withBlobMask.id);
  expect(got!.masks['l1']).toBeInstanceOf(Blob);
  expect((await listProjectMeta())[0].name).toBe(withBlobMask.name);
});
it('delete removes record and meta', async () => { /* … */ });
it('toPortableRecord turns every Blob into a data URL and leaves strings alone', async () => {
  const p = await toPortableRecord(withBlobMask);
  expect(p.masks['l1']).toMatch(/^data:image\/png;base64,/);
  expect(p.baseImageDataUrl).toBe(withBlobMask.baseImageDataUrl as string);
});
it('reuses one connection across calls', async () => { expect(await openDb()).toBe(await openDb()); });
```

- [ ] **Step 2: Run `npm test`.** Expected: FAIL.

- [ ] **Step 3: Implement the module.** `toPortableRecord` encodes base64 from `blob.arrayBuffer()` in chunks, and uses the Blob's `type` (or `image/png`) in the data URL.

- [ ] **Step 4: Run `npm test`.** Expected: PASS.

- [ ] **Step 5: Run `npm run build`.**
  - Expected: FAIL only in `App.tsx` and `ProjectsDashboard.tsx`, where they use `listProjects`, `SavedProjectRecord[]` and string-only refs.
  - Fix those in Task 10, which commits both tasks together.

---

### Task 10: Save pipeline, autosave controller, dashboard on metadata

**Files:**
- Create: `src/editor/persistence/autosave.ts`
- Create: `src/editor/persistence/encodeCache.ts`
- Test: `src/editor/persistence/autosave.test.ts`
- Test: `src/editor/persistence/encodeCache.test.ts`
- Modify: `src/App.tsx`:
  - `markDirty` at 345
  - `saveCurrentProject` at 2260–2347
  - the autosave effect at 2352
  - open, import and export at 2418–2596
  - `beforeunload` at 2612
  - the stroke/pen/transform start and end props at ~3070–3085
  - the canvas upload helpers
- Modify: `src/components/ProjectsDashboard.tsx`. Props change:
  - `projects: ProjectMeta[]`
  - `onOpenProject(id: string)`
  - `onExportProjectJson(id: string)`

**Interfaces:**
- Consumes: Task 9's API, `history` `onChange` (Task 8).
- Produces:

```ts
// autosave.ts
export interface AutosaveOptions {
  delayMs: number;                        // 1500
  isBusy(): boolean;                      // true while a gesture is in progress
  save(): Promise<void>;                  // throws on failure
  onStatus?(s: 'idle' | 'saving' | 'saved' | 'error'): void;
  setTimeout?: typeof setTimeout; clearTimeout?: typeof clearTimeout;
}
export interface Autosave {
  notifyEdit(): void;                     // bumps edit version, (re)starts the delay
  saveNow(): Promise<void>;               // manual save (Ctrl+S); same bookkeeping
  hasUnsaved(): boolean;
  dispose(): void;
}
export function createAutosave(o: AutosaveOptions): Autosave;

// encodeCache.ts
export interface EncodeCache {
  get(key: string, version: number, encode: () => Promise<Blob>): Promise<Blob>; // re-encodes only when version changed
  bump(key: string): number;              // increments and returns the key's version
  version(key: string): number;
  clear(): void;
}
export function createEncodeCache(): EncodeCache;
```

**Autosave rules:**
- When the timer fires while `isBusy()`, re-arm the timer for another `delayMs`.
- `hasUnsaved()` is true until a save *that started at the current edit version* succeeds. An edit made during a save keeps it true and schedules another save.
- A failed save reports `'error'` and stays unsaved.

- [ ] **Step 1: Write the failing autosave tests** (Vitest fake timers).

```ts
it('saves once, 1.5 s after the last of several edits', async () => {
  a.notifyEdit(); vi.advanceTimersByTime(1000); a.notifyEdit(); vi.advanceTimersByTime(1499);
  expect(save).not.toHaveBeenCalled(); await vi.advanceTimersByTimeAsync(1); expect(save).toHaveBeenCalledTimes(1);
});
it('waits while a gesture is in progress', async () => {
  busy = true; a.notifyEdit(); await vi.advanceTimersByTimeAsync(4000); expect(save).not.toHaveBeenCalled();
  busy = false; await vi.advanceTimersByTimeAsync(1500); expect(save).toHaveBeenCalledTimes(1);
});
it('an edit made during a save keeps the document unsaved and saves again', async () => { /* … */ });
it('a failed save reports error and stays unsaved', async () => {
  save.mockRejectedValueOnce(new Error('QuotaExceededError')); a.notifyEdit();
  await vi.advanceTimersByTimeAsync(1500);
  expect(status).toContain('error'); expect(a.hasUnsaved()).toBe(true);
});
it('does not save when nothing changed', async () => { await vi.advanceTimersByTimeAsync(5000); expect(save).not.toHaveBeenCalled(); });
```

- [ ] **Step 2: Write the failing encode-cache tests.**

```ts
it('re-encodes only after bump', async () => {
  await c.get('m1', c.version('m1'), enc); await c.get('m1', c.version('m1'), enc); expect(enc).toHaveBeenCalledTimes(1);
  c.bump('m1'); await c.get('m1', c.version('m1'), enc); expect(enc).toHaveBeenCalledTimes(2);
});
```

- [ ] **Step 3: Run `npm test`.** Expected: FAIL.

- [ ] **Step 4: Implement `autosave.ts` and `encodeCache.ts`.** Run `npm test`. Expected: PASS.

- [ ] **Step 5: Wire saving in `App.tsx`.**
  - **Encode cache:**
    - One `EncodeCache` per document, cleared on project switch.
    - Every mask, mask-item or paint upload to the GPU calls `encodeCache.bump(canvasKey)`, with keys `mask:<layerId>`, `item:<compId>` and `paint:<layerId>`.
    - History snapshot `apply` bumps the keys it restores.
  - **`saveCurrentProject`:**
    - Builds the record with `encodeCache.get(key, version, () => canvasToBlob(canvas))`.
    - The base image and assets use keys `base:<id>` and `asset:<id>` at version 0, so they are encoded once per id.
    - The thumbnail uses `renderForCapture()` (Task 5).
    - It throws on failure instead of swallowing the error.
  - **Autosave instance:**
    - `createAutosave({ delayMs: 1500, isBusy: () => gestureActiveRef.current, save: saveCurrentProject, onStatus: setSaveFeedback })`.
    - `markDirty()` becomes `autosave.notifyEdit()`.
    - Delete the `dirtyTick`/`hasUserEditedRef` autosave effect. `beforeunload` uses `autosave.hasUnsaved()`. Ctrl+S calls `autosave.saveNow()`.
    - Map the `'error'` status to a visible "Save failed" state wherever `saveFeedback` is shown today.
  - **Gestures:**
    - `gestureActiveRef` is set true in `onStrokeStart`, `onPenStart` and `onTransformStart`.
    - It is set false in `onStrokeEnd`, `onPenEnd` and on transform pointer-up.
    - Each of those end handlers also calls `autosave.notifyEdit()`.

- [ ] **Step 6: Wire loading and the dashboard.**
  - `savedProjects` becomes `ProjectMeta[]`, from `listProjectMeta()`.
  - Opening a project means `getProject(id)` and then the existing open logic, with every `loadDataUrlAsImage(x)` on a record field becoming `loadImageRef(x)`.
  - Export JSON means `getProject(id)`, then `toPortableRecord`, then the existing download.
  - Import JSON is unchanged: it saves data-URL strings, which are valid `ImageRef`s.
  - Auto-restore looks up `LAST_PROJECT_KEY` in the meta list, then calls `getProject`.

- [ ] **Step 7: Run `npm run build` and `npm test`.** Expected: both PASS.

- [ ] **Step 8: Check in the browser.** Use a profile that already has projects saved by the `main` branch.
  1. **Review Focus 1:** the dashboard lists them. Open each one: masks, paint layers, image layers and mask stacks look the same as on `main`. Reload: auto-restore opens the last project.
  2. Paint one long stroke lasting more than 3 s. No "autosaved" flash appears mid-stroke. One autosave follows about 1.5 s after release. Reload: the whole stroke is there.
  3. Change only an effect slider and let it autosave. In DevTools IndexedDB, the record's `baseImageDataUrl` is a Blob, and the save took noticeably less time than on `main` (no base re-encode).
  4. Export JSON from the dashboard. The file contains `data:` URLs only. Import it: it opens identically.
  5. With unsaved edits, closing the tab triggers the browser's leave-page warning. After the autosave, it doesn't.

- [ ] **Step 9: Commit.**

```powershell
git add -A
git commit -m "feat: Blob storage, metadata project list, incremental encoding, gesture-aware autosave"
```

---

### Task 11: Wrap-up

**Files:**
- Modify: `CLAUDE.md` (Architecture: State ownership, Undo, Persistence)

- [ ] **Step 1: Update `CLAUDE.md`.**
  - Document/view state lives in `src/editor/store.ts` / `appStore.ts`.
  - Rendering goes through `RenderScheduler` (`composite` on document change, `present` on view change).
  - Undo is the document-wide `History` (`src/editor/history`), with handler kinds and the 256 MB budget.
  - Persistence is DB v2 (`projectMeta` store, Blob canvases, `EncodeCache`, `createAutosave`).
  - Remove the old per-layer undo and `dirtyTick` text.

- [ ] **Step 2: Run the full check.** Run `npm run build` and `npm test`: both PASS. Then do one end-to-end pass:
  - new project from a sample
  - layers
  - mask paint
  - effects
  - crop
  - undo/redo
  - reload (auto-restore)
  - export PNG

- [ ] **Step 3: Commit.**

```powershell
git add CLAUDE.md
git commit -m "docs: update CLAUDE.md for store, scheduler, history and persistence"
```
