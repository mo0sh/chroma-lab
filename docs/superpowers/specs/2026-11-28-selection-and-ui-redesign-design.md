# Selections, masks and UI redesign

Project 1 of 3 for CHROMA//LAB. Project 2 covers color tools: a weighted channel mixer, a multi-stop color ramp, and the tone-range module. Project 3 covers the remaining performance fixes. Each project gets its own design.

## Why

CHROMA//LAB is the owner's tool for doing in the browser what they do in Photoshop: invert RGB channels, mix channels, shift hue, add colors, and use blend modes, with shader effects on top. The work is always **isolate an element first, then decide how to color it**: a blend with the layer below, a channel mix, a color ramp, or effects.

Today this is hard in four ways:

- **Selecting is painful.** Masks are non-destructive stacks of components that have to be managed one by one. The owner wants Photoshop behavior: add, subtract and intersect into one baked mask, and fix mistakes with undo/redo.
- **"AI isolate" works backwards.** It segments whatever sits inside a loose preselection. The owner wants to *point at* the element.
- **The UI is crowded.** The left column holds tools, layers and the mask stack. Shapes are labeled with text instead of icons.
- **It is slow while editing.** Every brush move re-composites the whole mask stack at full resolution and re-renders the entire React tree, because `App.tsx` (about 3.1k lines) owns all state.

It is an experimental personal tool, deployed on Vercel. Beta dependencies are acceptable.

## Goals

1. **Selection model like Photoshop's**
   - One document-wide selection, built with add, subtract and intersect.
   - Applied to layers as a single baked mask per layer.
2. **Selection tools**
   - AI select by pointing (click or scribble).
   - Shapes, with icons.
   - Lasso.
   - Bezier pen.
   - Tone range: shadows, midtones and highlights, with real control.
   - Color range.
   - Gradient.
   - Holding Space while placing a shape, lasso or bezier moves it, as in Photoshop.
3. **Reusable shapes.** Bezier and shape geometry can be saved as named **paths** and turned back into a selection later.
4. **Isolate, then color.** With a selection active, a floating "Selection →" bar creates a new layer masked to the selection, set up for Channel Mix, Color Ramp, Solid, Blend or Effects.
5. **Fast isolation while working.** Toggle layer visibility, plus solo: Alt-click the eye, or long-press it on a tablet.
6. **Layout A**
   - The top bar holds project, undo/redo, view toggles (Outline / Tint / Compare), zoom and Export.
   - A tool row and a context options bar sit above the canvas.
   - One right column has Layers on top and Properties below.
   - Icons are used everywhere a label isn't needed.
7. **Android tablet with stylus**
   - Pressure controls brush size and opacity.
   - Two-finger pan and pinch zoom.
   - Palm rejection.
   - Long-press stands in for modifier keys.
8. **Speed while editing**
   - Brush and selection edits cost work in proportion to the area changed, not the image size.
   - A slider drag re-renders only Properties and the canvas.
9. **Existing projects keep loading.** Old mask stacks are flattened into baked masks on load.

## Non-goals

- New color math: the weighted channel mixer, multi-stop ramp, and histogram-driven tone module. That is project 2. In this project the "Selection →" actions open the *existing* channel-swap and 3-color gradient-map modules. Project 2 swaps in the new ones.
- Shader performance (halation, blur combined with RGB shift), image-size caps, and preview-resolution rendering. That is project 3.
- Quick Mask mode, which would mean painting the selection itself with the brush. The brush paints layer masks or paint-layer pixels. *(My call; easy to add later.)*
- Non-destructive mask stacks. These are deliberately removed.
- Multi-user use, a backend, or accounts.

## Anti-goals (fails even if it "works")

- Any selection step that leaves the user managing a list of sub-masks.
- Editing that feels slower than today on a 2200 px image.
- An existing saved project that won't open, or opens with a visibly different mask.
- AI select needing an API key or a server. It stays fully in-browser; only the model and WASM load from a CDN.

## Constraints

- React + TypeScript + Vite, client only. **Upgrade to React 19 first** (phase 0), because `@ui-sdk/react` (0.1.0-beta.19) requires `react >=19` and `@types/react >=19.2.10`. *(My call. It's a small change for an app this size, and it's needed for the UI SDK the owner asked for.)* `npm run build` (`tsc`, strict) must pass at the end of every phase.
- WebGL2 engine (`src/engine/webglEngine.ts`): keep its three passes (base → layer ping-pong → display) and the inline GLSL.
- Persistence stays in IndexedDB (`chromalab_projects_db`) and localStorage (`chromalab.*.v1`).
  - New fields are optional or defaulted on load.
  - JSON export/import keeps working, including JSON files exported before this change.
- Features that must survive the rewrite:
  - layer kinds effect / image / paint / solid
  - transform gizmo with movable pivot
  - crop
  - eyedropper and recent colors
  - presets, including custom ones
  - projects dashboard, autosave and auto-restore, the `beforeunload` guard
  - PNG export
  - before/after compare
  - copy and paste of masks (now: load a mask as a selection)
- UI SDK (`@ui-sdk/react` + `@ui-sdk/core`, vercel-labs/ui) is **headless**. It supplies behavior (focus, keyboard, ARIA, popups) but no visual styling, so all styling is our own CSS. It is in beta: pin an exact version.

## Approaches considered

1. **Rework in place.** Keep `App.tsx` as the single state owner and swap the mask stack and panels. Fastest to show results, but it builds new features on the part that makes every slider tick re-render everything.
2. **Move state out first, then build the new UI on it. (Chosen.)** A store with selector subscriptions, plus separate selection, history, layers and persistence modules. The existing engine is reused with cheap fixes. Layout A is built on top. It fixes the main performance problems as part of the work, at the cost of more work before the new UI is visible. It is done on a branch.
3. **A new editor built next to the old one.** Write a fresh `editor/` and reuse only the engine and MediaPipe. The old app keeps working, but there are two editors until the switch, and crop, transform and persistence all have to be redone before the old one can be deleted.

The owner picked 2, because the selection model rewrites undo, saving and rendering anyway, and those are exactly the parts the performance review flagged.

## Design

### Architecture

The new code lives in `src/editor/`. Each module has one job:

| Module | Owns |
|---|---|
| `store` | Zustand store with slices: **document** (layers, baseTone, base image meta, paths, selection meta), **tools** (active tool, per-tool options), **view** (zoom, pan, outline/tint/compare, solo). Components subscribe with selectors. |
| `raster` | `MaskBuffer`: a single-channel `Uint8Array` at image resolution, with `width`/`height`, a dirty-rect accumulator, and helpers to combine, stamp, fill and blur within a rect. Selections and layer masks both use it. |
| `selection` | The document selection (`MaskBuffer`), the combine modes, and the operations select all / deselect / invert / feather / expand / contract. It also turns tool output into a selection change. |
| `tools` | One module per tool: AI, shape, lasso, bezier, tone range, color range, gradient, brush, eraser, paint, crop, transform, pan. Each takes normalized pointer input and produces either a `MaskBuffer` patch for the selection or an edit on the target. |
| `history` | A single document-wide undo/redo stack (details below). |
| `persistence` | IndexedDB access, autosave, project list, migration of old projects, JSON import/export. |
| `input` | Normalizes Pointer Events: mouse, pen with pressure, touch gestures, palm rejection, long-press, coalesced events. |
| `render` | Glue between the store and `ChromaWebGLEngine`: schedules frames, uploads dirty rects. |

React state holds only the serializable model. Pixel buffers live in the modules, keyed by id, as they do in refs today. `App.tsx` shrinks to the shell that composes the layout.

### Selection model

- There is **one selection per document**, a `MaskBuffer` with soft values from 0 to 255. "No selection" is a flag, not an all-white buffer.
- **Combine mode** comes from the options bar (New / Add / Subtract / Intersect) or from modifiers at the start of a gesture: Shift adds, Alt subtracts, Shift+Alt intersects. On a tablet, the options-bar mode is what applies.
- Each tool produces a soft mask for its region and its bounding rect. Only that rect is combined into the selection:
  - add = max
  - subtract = a × (1 − b)
  - intersect = min
  - new = replace
- Feather (options bar) applies to the tool's result before combining, and only within the rect plus the feather radius.
- **Selection menu / shortcuts**:
  - Select All: Ctrl+A
  - Deselect: Ctrl+D
  - Invert: Ctrl+Shift+I
  - Feather…, Expand…, Contract…
  - Load selection from a layer mask: Ctrl-click the mask thumbnail, or long-press it and choose "Load as selection"
  - Save selection as path: only for vector-made selections (see Paths)
- **Sample source** (AI select, color range and tone range): the options bar has a **Visible / Original** toggle, shared by these tools and remembered between sessions. The default is **Visible**.
  - **Visible** reads the composite of all visible layers with their effects, without the display overlays. It is read back from the composite FBO once when the tool starts its gesture (or opens its popover), and cached until the document changes.
  - **Original** reads the untouched base image. `baseTone` is not applied.
- Marching ants are drawn by the display pass from the selection texture, as today.
- **Persistence:** as in Photoshop, selection changes are undo steps, but they **don't mark the document dirty** and **the selection isn't saved** with the project. Saved paths cover reuse. *(My call.)*

### Layer masks

- Each layer has **at most one baked mask**, a `MaskBuffer` (`maskEnabled` and `invertMask` stay).
- A selection becomes a mask in one of two ways:
  - **New layer from selection.** Used by the "Selection →" bar. The mask is a copy of the selection.
  - **Apply selection to the active layer's mask**, with Replace / Add / Subtract / Intersect.
- Brush and eraser paint the **target**. For a paint layer, the target is its pixels or its mask; for other layers, it is the mask.
  - Clicking the layer thumbnail or the mask thumbnail picks the target, as in Photoshop.
  - The targeted thumbnail is outlined.
- `maskFeather` stays as a live, non-destructive per-layer softness, because the shader already supports it.

### Tools

Tool row, left to right: **Move** | **AI select, Shape, Lasso, Bezier, Tone range, Color range, Gradient** | **Brush, Eraser, Paint** | **Crop, Pan**.

Keyboard shortcuts:

| Key | Tool |
|---|---|
| V | Move |
| W | AI select |
| M | Shape |
| L | Lasso |
| P | Bezier |
| B | Brush |
| E | Eraser |
| C | Crop |
| H, or hold Space | Pan |

`[` and `]` change brush size.

The options bar shows only the active tool's options.

#### AI select

The user points at the element; there is no preselection.

- **Input:**
  - Click → one keypoint.
  - Drag → a scribble. MediaPipe `InteractiveSegmenter` supports both through `RegionOfInterest.keypoint` and `.scribble`.
- **Combining:** the result goes into the selection with the current combine mode. To refine, Shift-click adds a part and Alt-click removes one.
- **Input region:** the segmenter runs on the sample source, cropped to the **part of the image currently visible on screen**, capped at 1024 px on the long side. Zooming in gives small elements more model resolution. The result is mapped back to image coordinates, and anything outside the viewport stays at 0. *(My call; it replaces the old "crop to preselection" trick.)*
- **Preview:** a translucent preview shows while the model runs. A threshold slider in the options bar sets how soft or hard the edge is (today this is hard-coded at 0.2–0.8).
- **Loading:** WASM loads from the version that matches the installed `@mediapipe/tasks-vision`, not `@latest`. The GPU delegate falls back to CPU, as now.

#### Shape

- Shapes: rect, ellipse, triangle, diamond, trapezoid, star.
- Picked with **icons** in the options bar (lucide where an icon exists, a small custom SVG otherwise).
- Drag to size. Shift constrains the proportions, Alt draws from the center.
- **Hold Space while dragging** to move the shape instead of resizing it. Releasing Space goes back to sizing. This works the same in Lasso and Bezier.
- On a tablet, a floating "Hold to move" button on the canvas does the same.

#### Lasso

- Freehand.
- Alt+click points for polygon segments, while the gesture is in progress.
- Space moves the lasso while drawing.

#### Bezier

- Same interaction as the current editor: click a node, drag out handles, toggle a node between smooth and corner, delete a node.
- Close the path, then commit with Enter or the options-bar button to make it a selection.
- "Save as path" stores it.
- Space moves the whole path while it is being edited.

#### Tone range

- The options bar opens a popover with the luminance **histogram** of the sample source.
- Two draggable range handles, plus a softness handle on each side.
- Presets: Shadows / Midtones / Highlights.
- The selection previews live while dragging, and is committed with the combine mode.
- *Project 2 may build on this; here it only produces a selection.*

#### Color range

- Click to sample a color. Fuzziness slider.
- Shift-click adds a sample, Alt-click removes one.
- Live preview, committed with the combine mode.

#### Gradient

- Linear or radial, set by drag handles.
- Produces a soft selection.

#### Brush / Eraser / Paint

- Brush and eraser paint the target mask. Paint paints color onto paint layers (today's Pen).
- **Pressure** maps to size and to opacity. Each mapping has its own toggle in the options bar, with a minimum-percentage setting.
- Stamping uses coalesced events, so fast strokes stay smooth.

#### Crop / Transform

Same behavior as now. Ported to the new store and to history.

### "Selection →" bar

- A floating bar near the bottom of the canvas, shown while a selection exists.
- Its actions: **Channel Mix · Color Ramp · Solid · Blend · Effects**.
- Each action creates a new effect layer (or a solid layer, for Solid) above the active one.
  - The layer gets the selection as its mask and gets selected.
  - Properties scrolls to the matching module.
  - Blend opens the layer's blend-mode menu.
- Every action is one history step.
- *Layers stay one kind with modules. The action only decides which module opens; it does not create a special layer type.*

### Paths

- A **Paths** section in the right column, collapsed by default, under Layers.
- Lists saved bezier and shape geometry in normalized coordinates, with a name and a thumbnail.
- Actions: Load as selection (uses the current combine mode), Edit (opens it in the Bezier tool), Rename, Delete.
- Paths are stored on the document (`paths?: SavedPath[]`).

### Layers panel

- **Row:** eye, layer thumbnail, mask thumbnail, name, `blend · opacity`.
- **Eye:**
  - Click toggles visibility.
  - Alt-click (or long-press) solos the layer. Solo is a view state: it isn't saved and isn't put in history. Clicking again restores the previous visibility.
- **Reordering:** drag rows.
- **Other actions:** duplicate, delete (with the existing confirm modal), add layer menu (effect / image file / paint / solid).
- **Mask thumbnail:**
  - Click targets it.
  - Ctrl-click (or long-press menu) loads it as a selection.
  - Shift-click disables the mask, as in Photoshop.

### Properties panel

- Shows the active layer's controls: blend mode, opacity, mask (enable / invert / feather), then the effect modules from today's `RightPanel` as collapsible sections.
- Presets sit at the top as a compact picker.
- Only the layer and module being edited re-render while a slider is dragged.

### Undo / redo

- **One document-wide stack** replaces the per-layer stacks and the separate crop stack. Undo is Ctrl+Z, redo is Ctrl+Shift+Z or Ctrl+Y. There are buttons in the top bar.
- **Entry kinds:**
  - raster patch: buffer id, rect, before and after bytes
  - model patch: before/after snapshot of the changed layer or document fields
  - composite: crop, which snapshots everything it rewrites
- **Grouping:** one gesture is one entry. Slider drags are grouped per drag (pointer down to pointer up, or a debounce for keyboard input).
- **Memory:** byte budget of 256 MB *(my call)*. The oldest entries are dropped first.
- Saving does not clear history.

### Persistence

- **Masks:** store `MaskBuffer`s as PNG **Blobs**, not base64 strings. (A grayscale PNG made through a canvas is fine.)
- **Base image and assets** are re-encoded only when they change (dirty flags), not on every autosave.
- **Project list** reads a light metadata record (id, name, updatedAt, thumbnail) without loading the full payloads. Use a separate object store, or a metadata record per project.
- **One cached DB connection.**
- **Autosave:**
  - Every edit that goes through history marks the document dirty. That fixes today's bug where brush strokes never mark the document dirty.
  - Autosave waits until no gesture is in progress, then debounces 1.5 s.
- **Migration on load** for records and JSON files without the new fields:
  - If a layer has `maskStack`, composite it with the existing `compositeMaskStack()` into that layer's baked mask.
  - Turn its `bezier` and `shape` components into saved paths named after the component.
  - Drop the stack.
  - Old per-layer `masks` PNGs load straight into `MaskBuffer`s (red channel).
  - The migrated record is written back on the next save. The original is kept, because a load never writes on its own.
- JSON export/import uses the same record shape plus base64, for portability.

### Rendering

These engine changes are part of this project:

- **Split `render()` into `composite()` and `present()`.**
  - `composite()` runs the base and layer passes into an FBO, only when the document changes.
  - `present()` runs only the display pass: zoom, compare, ants, tint.
  - The marching-ants animation and zoom/pan call `present()` only.
- **Cache uniform locations** per program.
- **Masks and the selection as `R8` textures**, updated with `texSubImage2D` over dirty rects (`UNPACK_ALIGNMENT` 1). Shaders keep reading `.r`.
- **Eyedropper** reads from the composite FBO, not the screen. Then `preserveDrawingBuffer` can be dropped.
- **Fix texture leaks:**
  - delete image-layer textures by `sourceImageId`
  - delete the old base texture on crop and on project switch
  - delete a layer's mask texture when the layer is deleted
  - revoke blob thumbnail URLs
- **Frame scheduling:** at most one `composite()` and one `present()` per animation frame, coalesced from store changes.

### Tablet and stylus input

- The canvas uses `touch-action: none`. Pointer Events are used throughout, with `getCoalescedEvents()` for strokes.
- **Pen:**
  - Pressure feeds the brush.
  - A pen hovering shows the brush cursor.
  - The barrel button acts as Alt (subtract) when the browser reports it (`buttons & 2`).
- **Touch:**
  - Two fingers pan and pinch-zoom.
  - A two-finger tap undoes. *(My call.)*
  - While a pen is in contact, or was within the last 500 ms, touch never draws. That is the palm rejection.
- **Long-press** (500 ms) on the eye, a thumbnail, or a layer row opens what the modifier would do (solo, load as selection, menu).
- Buttons and handles are at least 32 px, so they work with a finger.

### UI SDK usage

| UI part | UI SDK component |
|---|---|
| Tool row | `toolbar` (roving focus, arrow keys) |
| Combine mode, shape picker, blend quick-pick | `segmented-control` / `toggle` |
| Numbers | `slider` and `number-input` |
| Colors | `color-picker` in a `popover` |
| Menus | `menu` / `menubar` (Selection menu, layer menus) |
| Property modules | `accordion` / `collapsible` |
| Layers/Properties split | `resizable` |
| Confirms | `dialog` / `alert-dialog` |
| AI-select errors and save status | `toast` |
| Keyboard map | `shortcuts` |

Styling uses CSS variables in a dark theme matching the current look. Lucide icons (already a dependency) are used throughout.

### Testing

- Add **Vitest** for the pure modules *(my call; there is no test runner today)*:
  - `MaskBuffer` combine/stamp/blur within rects
  - selection combine modes
  - history byte budget and grouping
  - project migration, checked against a fixture project with a mask stack
- UI and rendering are checked by hand in the browser at the end of each phase.

### Phasing (on branch `redesign/selection-ui`)

0. **React 19 upgrade** (with `@types/react` 19, lucide-react and the new deps checked). Build passes, app unchanged.
1. **Store and modules behind the current UI.**
   - Move state into the store. The existing panels read from it.
   - Engine fixes: composite/present split, uniform cache, leaks, eyedropper.
   - The app behaves the same, faster.
2. **History and persistence.**
   - Unified undo/redo, Blob storage, metadata list, autosave fix, migration.
3. **Selection and baked masks.**
   - `MaskBuffer` and the selection module.
   - Existing tools ported to produce selections.
   - Mask stack removed.
4. **New shell (layout A).**
   - Top bar, tool row, options bar, right column, "Selection →" bar, Paths.
   - New tools: AI select by pointing, tone range, Space-to-move.
5. **Tablet input.** Pressure, gestures, palm rejection, long-press.
6. **Clean-up.**
   - Delete `LeftPanel`, the old `RightPanel` layout, and the old mask-stack code.
   - Update `CLAUDE.md`.

At the end of every phase, `npm run build` passes and the app is usable.

## Left to the builder

- Internal file layout inside `src/editor/` and how the store slices are split.
- How brush dabs are stamped into `MaskBuffer` (soft round dab, spacing).
- How shapes, lasso and bezier are rasterized (e.g. `OffscreenCanvas` path fill, then read back just the rect).
- How undo entries are stored (compression is optional).
- Exact pixel sizes and spacing of the new layout, within layout A as mocked up.
- Which UI SDK parts to compose versus small custom components, where a part doesn't fit (e.g. the canvas toolbar overlay).
