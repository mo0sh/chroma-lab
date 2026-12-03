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
`ChromaWebGLEngine` owns a WebGL2 context and three programs whose GLSL lives inline as template strings in the same file:
1. **Base pass** (`BASE_FRAG_SRC`): base image + global `BaseToneParams` → FBO 0.
2. **Layer passes** (`LAYER_FRAG_SRC`): each visible `EffectLayer`, bottom-to-top, ping-pongs between two FBOs. A layer's source is either the accumulated result so far (`sourceImageId === null`), its own uploaded texture (image/paint layers), or a solid color. Effects, transform, mask (texture unit 2) and blend mode are all applied in this one shader.
3. **Display pass** (`DISPLAY_FRAG_SRC`): to the screen canvas, adding before/after split compare, zoom, and the active-layer mask overlay / marching-ants outline (all suppressed when `forExport`).

Textures are keyed by string id: `uploadImage(id, …)` for the base image, uploaded assets and paint-layer canvases; `uploadMask(layerId, canvas)` for each layer's composited mask. Missing masks fall back to a 1×1 white texture.

**Adding/changing an effect parameter touches several places in lockstep:** `EffectParams` + `DEFAULT_EFFECTS` in `src/types.ts`, the uniform declaration and logic in `LAYER_FRAG_SRC`, the `gl.uniform*` call in `render()` (plus a `*_MAP` table for enum-like params), and the UI control in `src/components/RightPanel.tsx`. Presets in `src/presets.ts` are `Partial<EffectParams>` merged onto defaults via `mergePresetEffects`. Newer fields are read with `?? default` in `render()` so older saved projects without them still load — keep that pattern.

### Masks — CPU-side, then uploaded
Masks are composed on 2D canvases, not on the GPU:
- Each layer may have a `maskStack: MaskComponent[]` (discriminated union in `types.ts`: `paint`, `luma`, `gradient`, `shape`, `bezier`, `color`), each with a combine op (`add`/`subtract`/`intersect`), invert, feather and opacity. Geometry is stored in **normalized 0..1 image coordinates**.
- `compositeMaskStack()` in `src/engine/maskStack.ts` flattens the stack into the layer's mask canvas; the result is then pushed to the GPU with `engine.uploadMask`. Any change to a stack must recomposite and re-upload.
- Only `paint` components hold pixels; those live in `maskItemCanvasesRef` keyed by component id. Everything else is regenerated from parameters.
- `src/engine/maskUtils.ts` has the raster primitives (brush/lasso/shape painting, luminance and color-range masks, pixel sampling).
- `src/engine/aiRefine.ts` performs "AI isolate": crops around the user's loose preselection, runs MediaPipe Interactive Segmenter (WASM + model loaded from CDN at runtime, GPU delegate with CPU fallback), and multiplies the result by the preselection.
- Crop (`cropCanvasRegion`, `remapMaskStackForCrop`) rewrites the base image, all canvases, and normalized mask geometry.

### State ownership — `src/App.tsx`
`App.tsx` (~3k lines) is the single state owner and orchestrator; the components are mostly presentational and receive state + callbacks via props:
- `LeftPanel` — layers list, tools, mask stack editing.
- `RightPanel` — per-layer effect controls and presets.
- `CanvasStage` — the WebGL canvas plus all pointer interaction and SVG overlays (brush, lasso, shapes, bezier editing, gradient handles, transform gizmo, crop).
- `ProjectsDashboard` — swapped in when `viewMode === 'dashboard'`.

React state holds the serializable model (`layers`, `baseTone`, `baseImage`, …). Mutable pixel data lives in refs, not state: `maskCanvasesRef` (layerId → mask), `maskItemCanvasesRef` (componentId → paint mask), `paintCanvasesRef` (layerId → paint layer), and `engineRef`. `layersRef` / `baseImageRef` mirror state for use inside callbacks. Rendering is triggered from effects calling `renderFrame`; a rAF loop runs only while the marching-ants outline is animating. `projectLoadNonce` is bumped on project load to force canvas/texture re-initialisation.

**Undo** is per-layer (`undoStackRef: Map<layerId, UndoEntry[]>`) with entry kinds `mask`, `maskStack`, `paint`, `transform`, `effects`; slider-driven pushes are debounced (~650–700 ms). Crop has its own separate full-snapshot stack (`cropUndoStackRef`).

### Persistence
- Projects are saved to **IndexedDB** (`src/storage/projectStore.ts`, db `chromalab_projects_db`) as `SavedProjectRecord`: layers JSON plus every canvas (masks, paint-mask components, paint layers, assets, base image) serialized as PNG data URLs.
- Autosave runs 1.5 s after an edit (driven by `dirtyTick` + `hasUserEditedRef`); the last project id in `localStorage` is used to auto-restore on load. A `beforeunload` guard warns while unsaved edits exist.
- `localStorage` also holds custom presets and recent colors (keys `chromalab.*.v1`).
- Projects can also be exported/imported as JSON from the dashboard.

When adding fields to `EffectLayer`, `MaskComponent`, or `SavedProjectRecord`, make them optional or default them on load: existing IndexedDB/JSON projects won't have them.
