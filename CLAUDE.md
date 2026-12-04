# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project

CHROMA//LAB is a client-only, in-browser image editor (React 19 + TypeScript + Vite) for layered WebGL2 shader effects, composable masks, and negative-film looks. There is no backend: everything (rendering, AI segmentation, persistence) runs in the browser.

## Commands

```powershell
npm install
npm run dev       # Vite dev server on :5173 (falls back to next free port)
npm test          # vitest run (pure modules only)
npm run build     # tsc type-check (noEmit) + vite build → dist/
npm run preview   # serve the production build
```

`npm test` runs Vitest (`src/**/*.test.ts`, node environment, pure modules only — no DOM/WebGL). No linter is configured. `npm run build` (specifically its `tsc` step, `strict: true`) is the type check — run it after changes.

## Architecture

### Rendering pipeline — `src/engine/webglEngine.ts`
`ChromaWebGLEngine` owns a WebGL2 context (`preserveDrawingBuffer: false`) and three programs whose GLSL lives inline as template strings in the same file. Rendering is split in two public calls:
- **`composite()`** runs the base pass and the layer passes into FBOs and keeps the result (`hasComposite()`).
  1. **Base pass** (`BASE_FRAG_SRC`): base image + global `BaseToneParams` → FBO 0.
  2. **Layer passes** (`LAYER_FRAG_SRC`): each visible `EffectLayer`, bottom-to-top, ping-pongs between two FBOs. A layer's source is either the accumulated result so far (`sourceImageId === null`), its own uploaded texture (image/paint layers), or a solid color. Effects, transform, mask (texture unit 2) and blend mode are all applied in this one shader.
- **`present()`** runs the display pass (`DISPLAY_FRAG_SRC`) only: the stored composite → screen canvas, adding before/after split compare, zoom, and the active-layer mask overlay / marching-ants outline (all suppressed when `forExport`). It is a no-op before the first composite.

`sampleCompositeColor(x, y)` reads the pre-display composite (eyedropper). Because the drawing buffer is not preserved, App's `renderForCapture()` does `flushSync()` + `present({forExport: true})` so the canvas can be read in the same task (export, thumbnail); callers must `invalidatePresent()` afterwards.

Textures are keyed by string id: `uploadImage(id, …)` for the base image, uploaded assets and paint-layer canvases; `uploadMask(layerId, canvas)` for each layer's composited mask. Missing masks fall back to a 1×1 white texture. `hasImage(id)` tells whether an image texture exists. `engine.onUpload(kind, id)` fires after every upload; App uses it to bump `EncodeCache` keys (see Persistence), so always upload through the engine. Asset textures are uploaded only for assets a current layer uses (`sourceImageId`); an asset kept only by the undo history is uploaded by the `layerList` apply when its layer comes back.

**Scheduling** — `src/editor/render/scheduler.ts` (`createRenderScheduler`) coalesces work into one rAF per frame: `invalidateComposite()` (document change; implies a present) and `invalidatePresent()` (view change). `setAnimating(true)` presents every frame (marching ants, time uniform) and composites only if invalidated; `flushSync()` runs pending work immediately. App subscribes to `editorStore` and calls `invalidateComposite` when any `COMPOSITE_KEYS` entry changed (`baseImage`, `layerAssets`, `baseTone`, `layers`), else `invalidatePresent` when any `PRESENT_KEYS` entry changed (`VIEW_KEYS` plus `activeLayerId`, which only drives the mask overlay / outline). `NON_RENDER_KEYS` (`projectId`, `projectName`) never render.

**Adding/changing an effect parameter touches several places in lockstep:** `EffectParams` + `DEFAULT_EFFECTS` in `src/types.ts`, the uniform declaration and logic in `LAYER_FRAG_SRC`, the `gl.uniform*` call in `composite()` (plus a `*_MAP` table for enum-like params), and the UI control in `src/components/RightPanel.tsx`. Presets in `src/presets.ts` are `Partial<EffectParams>` merged onto defaults via `mergePresetEffects`. Newer fields are read with `?? default` in `composite()` so older saved projects without them still load — keep that pattern.

### Masks — CPU-side, then uploaded
Masks are composed on 2D canvases, not on the GPU:
- Each layer may have a `maskStack: MaskComponent[]` (discriminated union in `types.ts`: `paint`, `luma`, `gradient`, `shape`, `bezier`, `color`), each with a combine op (`add`/`subtract`/`intersect`), invert, feather and opacity. Geometry is stored in **normalized 0..1 image coordinates**.
- `compositeMaskStack()` in `src/engine/maskStack.ts` flattens the stack into the layer's mask canvas; the result is then pushed to the GPU with `engine.uploadMask`. Any change to a stack must recomposite and re-upload.
- Only `paint` components hold pixels; those live in `maskItemCanvasesRef` keyed by component id. Everything else is regenerated from parameters.
- `src/engine/maskUtils.ts` has the raster primitives (brush/lasso/shape painting, luminance and color-range masks, pixel sampling).
- `src/engine/aiRefine.ts` performs "AI isolate": crops around the user's loose preselection, runs MediaPipe Interactive Segmenter (WASM + model loaded from CDN at runtime, GPU delegate with CPU fallback), and multiplies the result by the preselection.
- Crop (`cropCanvasRegion`, `remapMaskStackForCrop`) rewrites the base image, all canvases, and normalized mask geometry.

### State ownership — `src/App.tsx` + `src/editor/`
`App.tsx` (~3k lines) is the orchestrator; the components are mostly presentational and receive state + callbacks via props:
- `LeftPanel` — layers list, tools, mask stack editing.
- `RightPanel` — per-layer effect controls and presets.
- `CanvasStage` — the WebGL canvas plus all pointer interaction and SVG overlays (brush, lasso, shapes, bezier editing, gradient handles, transform gizmo, crop).
- `ProjectsDashboard` — swapped in when `viewMode === 'dashboard'`.

The serializable model lives in a Zustand vanilla store (`src/editor/store.ts`, singleton `editorStore` + `useEditor(selector)` in `src/editor/appStore.ts`). It has a **document slice** (`projectId`, `projectName`, `baseImage`, `layerAssets`, `baseTone`, `layers`, `activeLayerId`; listed in `DOCUMENT_KEYS`) and a **view slice** (`viewMode`, `zoom`, `pan`, `showMaskOverlay`, `showMaskOutline`, `compareEnabled`, `splitX`; `VIEW_KEYS`). Setters take a value or an updater function like `useState`. A new store field must be added to its slice list (`DOCUMENT_KEYS`/`VIEW_KEYS`) and to exactly one render bucket (`COMPOSITE_KEYS`, `PRESENT_KEYS` or `NON_RENDER_KEYS`; `store.test.ts` checks both), or it will not trigger rendering. Non-model UI state (tool, brush, dialogs, …) is still React state in `App.tsx`. Dialogs go through the shared `ConfirmModal` (`confirmDialog` state): `defaultFocus: 'cancel'` for prompts where confirming loses work, `variant: 'notice'` (via `showNotice`) for single-button error feedback.

Mutable pixel data lives in refs, not the store: `maskCanvasesRef` (layerId → mask), `maskItemCanvasesRef` (componentId → paint mask), `paintCanvasesRef` (layerId → paint layer), and `engineRef` / `schedulerRef`. Read current model state in callbacks with `editorStore.getState()`. `projectLoadNonce` is bumped on project load (and crop restore) to force canvas/texture re-initialisation. `src/editor/assets.ts` has `texturesForLayer` (which GPU textures a deleted layer frees) and `releaseAssetUrl` (revokes `blob:` thumbnail URLs only).

### Undo/redo — `src/editor/history/`
One **document-wide** `History` (`history.ts`, `createHistory`) of snapshot swaps: `push(kind, target)` captures the current state through a handler, and `undo`/`redo` capture the current state into the opposite stack and `apply` the stored one. Handlers (`appHandlers.ts`, `createAppHistoryHandlers`, kinds in `HISTORY_KINDS`): `mask`, `maskStack`, `paint`, `transform`, `effects`, `layerList` (add/delete/reorder layers; holds references to canvases), `crop` (full snapshot incl. base image). Slider-driven pushes use `pushCoalesced(kind, target, windowMs)` (650 ms for `maskStack`, 700 ms for `effects`); it never coalesces while redo is possible or into an entry captured by an undo/redo swap, so an edit after undo/redo is always recorded and clears redo. The history has a 256 MiB byte budget (`HISTORY_BUDGET_BYTES` in `App.tsx`): oldest entries are dropped first but the newest undo and newest redo entry are always kept; handlers with `measure` (e.g. `layerList`) are re-measured on every push/undo/redo so shared live canvases are not double-counted. Shortcuts: Ctrl/Cmd+Z undo, Ctrl/Cmd+Shift+Z and Ctrl+Y redo. The history is cleared on project switch.

### Persistence
- Projects are saved to **IndexedDB** (`src/storage/projectStore.ts`, db `chromalab_projects_db`, **version 2**) with two object stores: `projects` (the full `SavedProjectRecord`: layers JSON plus every canvas — masks, paint-mask components, paint layers, assets, base image) and `projectMeta` (small `ProjectMeta` rows for the dashboard list, written in the same transaction by `saveProjectRecord`/`deleteProjectRecord`). The v1→v2 upgrade builds `projectMeta` from existing records. `listProjectMeta()` reads only the meta store. If another tab holds the v1 database open, the upgrade is blocked and every call waits; `subscribeDbBlocked(cb)` reports that and App shows a banner ("Close other CHROMA//LAB tabs…") until the open succeeds.
- Canvases are stored as `ImageRef = string | Blob`: new saves write PNG **Blobs**; old v1 records and JSON imports hold data-URL **strings**. Load through `loadImageRef`. JSON export goes through `toPortableRecord` (every Blob → data URL).
- Saves are incremental: `EncodeCache` (`src/editor/persistence/encodeCache.ts`) caches encoded Blobs per key (`mask:<layerId>`, `item:<compId>`, `paint:<layerId>`, `base:<id>`, `asset:<id>`) and version; whoever changes a canvas must `bump(key)`. The engine `onUpload` hook does this for GPU uploads: a mask upload bumps `mask:<id>` and its paint items (`bumpMaskKeys`); **every** image-kind upload bumps `paint:<id>` (for base/asset ids that key is unused). `base:<id>` and `asset:<id>` are never bumped: images are immutable per id, so changing one (e.g. crop) needs a new id. Cleared on project switch.
- Autosave is `createAutosave` (`src/editor/persistence/autosave.ts`): `notifyEdit()` arms a 1.5 s timer. It is called by App's `markDirty` (edits, history pushes via `onChange({pushed})`, and successful undo/redo via `afterHistoryStep`) and by `endGesture`; it never saves while `isBusy()` (a gesture between `beginGesture`/`endGesture`, or a project load) and never overlaps saves; `saveNow()` is Ctrl+S (ignored, like the Save and Projects buttons, while a project is loading); `hasUnsaved()` drives the `beforeunload` guard and the leave-editor prompt. The last project id in `localStorage` is used to auto-restore on load.
- Opening (`openProjectRecord`, used by dashboard Open, auto-restore and JSON import) decodes everything into local maps first and replaces the current document only after every await succeeded, in one synchronous commit (`resetProjectCanvases`, then copy into the existing ref Maps — the history handlers hold them by identity — then seed the encode cache and set the store). Each open takes a generation token (`openSeqRef`, bumped at the click and by new-project creation); an open, or an AI isolate, whose token is stale after an await discards its work. A failed open leaves the current project untouched, revokes its object URLs and shows a notice; a failed import also deletes the record it stored.
- `localStorage` also holds custom presets and recent colors (keys `chromalab.*.v1`).
- Projects can also be exported/imported as JSON from the dashboard.

When adding fields to `EffectLayer`, `MaskComponent`, or `SavedProjectRecord`, make them optional or default them on load: existing v1 IndexedDB records and JSON imports (whose canvases are data-URL strings, not Blobs) won't have them.
