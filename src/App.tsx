import React, { useEffect, useMemo, useRef, useState, useCallback } from 'react';
import {
  Download,
  SplitSquareHorizontal,
  ZoomIn,
  ZoomOut,
  Maximize2,
  Eye,
  FolderKanban,
  Save,
  Check,
  Scan,
  Crop,
  AlertTriangle,
} from 'lucide-react';
import {
  BezierNode,
  CropRect,
  DEFAULT_BASE_TONE,
  DEFAULT_EFFECTS,
  DEFAULT_TRANSFORM,
  EffectLayer,
  EffectParams,
  EyedropperTarget,
  GradientMaskType,
  ImageAsset,
  LayerTransform,
  LumaMaskMode,
  MaskCombineOp,
  MaskComponent,
  MaskTool,
  Preset,
  ProjectMeta,
  SavedProjectRecord,
  ShapeKind,
} from './types';
import { PRESETS, mergePresetEffects } from './presets';
import { ChromaWebGLEngine, type PresentOptions } from './engine/webglEngine';
import { createRenderScheduler, type RenderScheduler } from './editor/render/scheduler';
import { editorStore, useEditor, starterSamples, INITIAL_MASK_ITEM_ID } from './editor/appStore';
import { COMPOSITE_KEYS, PRESENT_KEYS } from './editor/store';
import { releaseAssetUrl, texturesForLayer } from './editor/assets';
import { createHistory, type History } from './editor/history/history';
import { cloneMaskStack, createAppHistoryHandlers, HISTORY_KINDS } from './editor/history/appHandlers';
import { createAutosave, type Autosave, type AutosaveStatus } from './editor/persistence/autosave';
import { createEncodeCache, type EncodeCache } from './editor/persistence/encodeCache';
import {
  clearPaintCanvas,
  copyMaskCanvas,
  createMaskCanvas,
  createPaintCanvas,
  fillMaskCanvas,
  invertMaskCanvas,
  isMaskCanvasEmpty,
  paintBrushDab,
  paintBrushSegment,
  paintColorPenDab,
  paintColorPenSegment,
  paintDemoSpotlightMask,
  paintLassoMask,
  pasteMaskCanvas,
  resizeMaskCanvas,
  samplePixelColor,
} from './engine/maskUtils';
import {
  compositeMaskStack,
  createPresetBezierNodes,
  cropCanvasRegion,
  makeBezierNodeId,
  makeMaskComponentId,
  remapMaskStackForCrop,
  toggleBezierNodeSmooth,
} from './engine/maskStack';
import {
  canvasToPngBlob,
  deleteProjectRecord,
  getProject,
  listProjectMeta,
  loadDataUrlAsImage,
  loadImageRef,
  makeThumbnailDataUrl,
  saveProjectRecord,
  sourceToPngBlob,
  subscribeDbBlocked,
  toPortableRecord,
} from './storage/projectStore';
import { isolateObjectInPreselection } from './engine/aiRefine';
import { CanvasStage } from './components/CanvasStage';
import { LeftPanel } from './components/LeftPanel';
import { RightPanel } from './components/RightPanel';
import { ProjectsDashboard } from './components/ProjectsDashboard';
import { ConfirmModal } from './components/ConfirmModal';

const CUSTOM_PRESETS_KEY = 'chromalab.customPresets.v1';
const LAST_PROJECT_KEY = 'chromalab.lastProjectId.v1';
const RECENT_COLORS_KEY = 'chromalab.recentColors.v1';
const DEFAULT_CROP_RECT: CropRect = { x: 0.08, y: 0.08, w: 0.84, h: 0.84 };

/** Budget for the document-wide undo/redo history (256 MiB of snapshot bytes). */
const HISTORY_BUDGET_BYTES = 268_435_456;

interface ConfirmDialogState {
  title: string;
  message: string;
  confirmLabel: string;
  cancelLabel?: string;
  /** Focused button; defaults to 'confirm'. Use 'cancel' when confirming loses work. */
  defaultFocus?: 'cancel' | 'confirm';
  /** 'notice': a single OK button (error feedback). */
  variant?: 'confirm' | 'notice';
  onConfirm: () => void;
}

/** Display-pass options for the current view state, read fresh from the store. */
function presentOptionsFromStore(time: number, forExport: boolean): PresentOptions {
  const s = editorStore.getState();
  return {
    baseImageId: s.baseImage.id,
    activeLayer: s.activeLayerId ? s.layers.find((l) => l.id === s.activeLayerId) : undefined,
    showMaskOverlay: s.showMaskOverlay,
    showMaskOutline: s.showMaskOutline,
    compareEnabled: s.compareEnabled,
    splitX: s.splitX,
    zoom: s.zoom,
    time,
    forExport,
  };
}

function makeLayerId(): string {
  return `layer-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

function loadStoredCustomPresets(): Preset[] {
  try {
    const raw = localStorage.getItem(CUSTOM_PRESETS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function loadStoredRecentColors(): string[] {
  try {
    const raw = localStorage.getItem(RECENT_COLORS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((c) => typeof c === 'string').slice(0, 8) : [];
  } catch {
    return [];
  }
}

/**
 * Loads an uploaded image file (including PNG, JPEG, WebP, and SVG).
 * SVGs are rasterized crisply at targetMaxDim preserving full transparency.
 */
async function loadFileAsImageAsset(
  file: File,
  targetMaxDim = 2000
): Promise<ImageAsset> {
  const isSvg = file.type === 'image/svg+xml' || file.name.toLowerCase().endsWith('.svg');
  const cleanName = file.name.replace(/\.[^.]+$/, '');

  if (isSvg) {
    const svgText = await file.text();
    const blob = new Blob([svgText], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const img = await loadDataUrlAsImage(url);
    URL.revokeObjectURL(url);

    const natW = img.naturalWidth || 1024;
    const natH = img.naturalHeight || 1024;
    const scale = Math.min(targetMaxDim / Math.max(natW, natH), 2.5);
    const w = Math.max(64, Math.round(natW * scale));
    const h = Math.max(64, Math.round(natH * scale));

    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    canvas.getContext('2d')!.drawImage(img, 0, 0, w, h);

    return {
      id: `asset-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: cleanName,
      width: w,
      height: h,
      source: canvas,
      thumbnailUrl: canvas.toDataURL('image/png'),
    };
  }

  const url = URL.createObjectURL(file);
  const img = await loadDataUrlAsImage(url);
  let w = img.naturalWidth;
  let h = img.naturalHeight;
  let source: HTMLImageElement | HTMLCanvasElement = img;

  if (w > targetMaxDim || h > targetMaxDim) {
    const scale = targetMaxDim / Math.max(w, h);
    w = Math.round(w * scale);
    h = Math.round(h * scale);
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    c.getContext('2d')!.drawImage(img, 0, 0, w, h);
    source = c;
  }

  return {
    id: `asset-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    name: cleanName,
    width: w,
    height: h,
    source,
    thumbnailUrl: url,
  };
}

export const App: React.FC = () => {
  // Document & view state live in the editor store (src/editor/appStore.ts)
  const viewMode = useEditor((s) => s.viewMode);
  const setViewMode = useEditor((s) => s.setViewMode);
  const projectId = useEditor((s) => s.projectId);
  const setProjectId = useEditor((s) => s.setProjectId);
  const projectName = useEditor((s) => s.projectName);
  const setProjectName = useEditor((s) => s.setProjectName);
  const baseImage = useEditor((s) => s.baseImage);
  const setBaseImage = useEditor((s) => s.setBaseImage);
  const layerAssets = useEditor((s) => s.layerAssets);
  const setLayerAssets = useEditor((s) => s.setLayerAssets);
  const baseTone = useEditor((s) => s.baseTone);
  const setBaseTone = useEditor((s) => s.setBaseTone);
  const layers = useEditor((s) => s.layers);
  const setLayers = useEditor((s) => s.setLayers);
  // null means Base Photo is selected for Base Tone & Vibrance adjustments
  const activeLayerId = useEditor((s) => s.activeLayerId);
  const setActiveLayerId = useEditor((s) => s.setActiveLayerId);
  const showMaskOverlay = useEditor((s) => s.showMaskOverlay);
  const setShowMaskOverlay = useEditor((s) => s.setShowMaskOverlay);
  const showMaskOutline = useEditor((s) => s.showMaskOutline); // Soft dotted mask outline ON by default
  const setShowMaskOutline = useEditor((s) => s.setShowMaskOutline);
  const compareEnabled = useEditor((s) => s.compareEnabled);
  const setCompareEnabled = useEditor((s) => s.setCompareEnabled);
  const splitX = useEditor((s) => s.splitX);
  const setSplitX = useEditor((s) => s.setSplitX);
  const zoom = useEditor((s) => s.zoom);
  const setZoom = useEditor((s) => s.setZoom);
  const pan = useEditor((s) => s.pan);
  const setPan = useEditor((s) => s.setPan);

  const [savedProjects, setSavedProjects] = useState<ProjectMeta[]>([]);
  // 'error' is sticky (until the next save starts) so a failed save stays visible.
  const [saveFeedback, setSaveFeedback] = useState<'idle' | 'saving' | 'saved' | 'autosaved' | 'error'>(
    'idle'
  );
  const [projectLoadNonce, setProjectLoadNonce] = useState(0);
  const [confirmDialog, setConfirmDialog] = useState<ConfirmDialogState | null>(null);
  // True while IndexedDB cannot open because another tab blocks the v1 -> v2 upgrade.
  const [storageBlocked, setStorageBlocked] = useState(false);

  /** Shows an error notice (single OK button) through the shared modal. */
  const showNotice = useCallback((title: string, message: string) => {
    setConfirmDialog({
      title,
      message,
      confirmLabel: 'OK',
      variant: 'notice',
      onConfirm: () => setConfirmDialog(null),
    });
  }, []);

  const [customPresets, setCustomPresets] = useState<Preset[]>(() => loadStoredCustomPresets());
  const allPresets = useMemo(() => [...PRESETS, ...customPresets], [customPresets]);

  const [activeMaskItemId, setActiveMaskItemId] = useState<string | null>(INITIAL_MASK_ITEM_ID);
  const [selectedBezierNodeId, setSelectedBezierNodeId] = useState<string | null>(null);

  // Tool & Viewport State
  const [tool, setTool] = useState<MaskTool>('brush');
  const [shapeKind, setShapeKind] = useState<ShapeKind>('rect');
  const [shapeOp, setShapeOp] = useState<MaskCombineOp>('add');
  const [gradientDrawType, setGradientDrawType] = useState<GradientMaskType>('linear');
  const [gradientOp, setGradientOp] = useState<MaskCombineOp>('add');
  const [bezierOp, setBezierOp] = useState<MaskCombineOp>('add');
  const [brushSize, setBrushSize] = useState(54);
  const [brushHardness, setBrushHardness] = useState(0.55);

  // Crop Tool state
  const [cropRect, setCropRect] = useState<CropRect>({ ...DEFAULT_CROP_RECT });
  const [cropAspect, setCropAspect] = useState<number | null>(null);

  // Color Pen tool state
  const [penColor, setPenColor] = useState('#ff006e');
  const [penSize, setPenSize] = useState(18);
  const [penOpacity, setPenOpacity] = useState(1);
  const [penHardness, setPenHardness] = useState(0.8);
  const [penErase, setPenErase] = useState(false);

  // Recent Colors & Canvas Eyedropper state
  const [recentColors, setRecentColors] = useState<string[]>(() => loadStoredRecentColors());
  const [eyedropperTarget, setEyedropperTarget] = useState<EyedropperTarget | null>(null);

  // Color Range (Magic Wand) state
  const [colorRangeTolerance, setColorRangeTolerance] = useState(0.24);
  const [colorRangeMode, setColorRangeMode] = useState<'replace' | 'add' | 'subtract'>('replace');
  const [sampledColor, setSampledColor] = useState<{
    r: number;
    g: number;
    b: number;
    hex: string;
  } | null>(null);

  const [spaceHeld, setSpaceHeld] = useState(false);
  const [canUndo, setCanUndo] = useState(false);
  const [canRedo, setCanRedo] = useState(false);
  const [hasCopiedMask, setHasCopiedMask] = useState(false);
  const [activeMaskEmpty, setActiveMaskEmpty] = useState(false);

  // Local In-Browser AI Mask Refinement state
  const [aiRefining, setAiRefining] = useState(false);
  const [aiStatus, setAiStatus] = useState<{ type: 'ok' | 'error'; text: string } | null>(null);

  // Refs for WebGL engine, mask canvases, paint canvases, clipboard, and unified undo
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const engineRef = useRef<ChromaWebGLEngine | null>(null);
  const schedulerRef = useRef<RenderScheduler | null>(null);
  const maskCanvasesRef = useRef<Map<string, HTMLCanvasElement>>(new Map());
  const maskItemCanvasesRef = useRef<Map<string, HTMLCanvasElement>>(new Map());
  const paintCanvasesRef = useRef<Map<string, HTMLCanvasElement>>(new Map());
  const activeStrokePaintRef = useRef<{ compId: string; erasePixels: boolean } | null>(null);
  const activePenLayerIdRef = useRef<string | null>(null);
  const previousToolRef = useRef<MaskTool>('brush');
  const historyRef = useRef<History | null>(null);
  const saveFeedbackTimerRef = useRef<number | null>(null);
  const copiedMaskRef = useRef<HTMLCanvasElement | null>(null);
  const imageLayerUploadInputRef = useRef<HTMLInputElement>(null);

  // Save pipeline: one encode cache and one autosave controller per document (both replaced in
  // resetProjectCanvases on project switch). Autosave waits while a gesture or a load is running.
  const gestureActiveRef = useRef(false);
  const loadingProjectsRef = useRef(0); // opens in progress (a counter: StrictMode can overlap two)
  // Open generation: bumped when an open starts and when a new project is created. An open (or an
  // AI isolate) that finds it changed after an await was superseded and must not commit.
  const openSeqRef = useRef(0);
  const manualSaveRef = useRef(false);
  const encodeCacheRef = useRef<EncodeCache>(createEncodeCache());
  const saveImplRef = useRef<() => Promise<void>>(() => Promise.resolve());
  const onSaveStatusRef = useRef<(s: AutosaveStatus) => void>(() => {});
  const autosaveRef = useRef<Autosave | null>(null);
  const makeAutosave = (): Autosave =>
    createAutosave({
      delayMs: 1500,
      isBusy: () => gestureActiveRef.current || loadingProjectsRef.current > 0,
      save: () => saveImplRef.current(),
      onStatus: (st) => onSaveStatusRef.current(st),
    });
  if (!autosaveRef.current) autosaveRef.current = makeAutosave();

  /** Records a document edit: (re)starts the autosave delay and marks the document unsaved. */
  const markDirty = useCallback(() => {
    autosaveRef.current?.notifyEdit();
  }, []);

  /** Gesture start/end (stroke, pen, canvas transform drag): autosave waits until the end. */
  const beginGesture = useCallback(() => {
    gestureActiveRef.current = true;
  }, []);
  const endGesture = useCallback(() => {
    if (!gestureActiveRef.current) return;
    gestureActiveRef.current = false;
    autosaveRef.current?.notifyEdit();
  }, []);

  /** Every GPU upload of a mask / paint canvas marks its encoded PNG stale (see saveCurrentProject). */
  const bumpMaskKeys = useCallback((layerId: string, stack?: MaskComponent[]) => {
    const cache = encodeCacheRef.current;
    cache.bump(`mask:${layerId}`);
    const storeStack = editorStore.getState().layers.find((l) => l.id === layerId)?.maskStack;
    for (const item of [...(storeStack ?? []), ...(stack ?? [])]) {
      if (item.kind === 'paint') cache.bump(`item:${item.id}`);
    }
  }, []);

  // Latest rebakeLayerMask (it closes over activeLayerId), for the history handlers.
  const rebakeRef = useRef<(layerId: string, stack: MaskComponent[]) => void>(() => {});

  // One document-wide undo/redo history; cleared in resetProjectCanvases on project switch.
  if (!historyRef.current) {
    historyRef.current = createHistory({
      budgetBytes: HISTORY_BUDGET_BYTES,
      handlers: createAppHistoryHandlers({
        store: editorStore,
        maskCanvases: maskCanvasesRef.current,
        maskItemCanvases: maskItemCanvasesRef.current,
        paintCanvases: paintCanvasesRef.current,
        getEngine: () => engineRef.current,
        requestComposite: () => schedulerRef.current?.invalidateComposite(),
        rebakeLayerMask: (layerId, stack) => rebakeRef.current(layerId, stack),
        bumpProjectLoadNonce: () => setProjectLoadNonce((n) => n + 1),
      }),
      onChange: ({ canUndo: u, canRedo: r, pushed }) => {
        setCanUndo(u);
        setCanRedo(r);
        if (pushed) markDirty();
      },
    });
  }
  const docHistory = historyRef.current;

  const activeLayer = useMemo(
    () => (activeLayerId ? layers.find((l) => l.id === activeLayerId) : undefined),
    [layers, activeLayerId]
  );

  const activeMaskItem = useMemo(() => {
    const stack = activeLayer?.maskStack;
    if (!stack || stack.length === 0) return null;
    return stack.find((m) => m.id === activeMaskItemId) ?? stack[stack.length - 1];
  }, [activeLayer, activeMaskItemId]);

  const activeGradientItem = useMemo(() => {
    if (!activeLayer?.maskStack?.length) return null;
    if (activeMaskItem?.kind === 'gradient') return activeMaskItem;
    const rev = [...activeLayer.maskStack].reverse().find((m) => m.kind === 'gradient');
    return rev && rev.kind === 'gradient' ? rev : null;
  }, [activeLayer, activeMaskItem]);

  const activeBezierItem = useMemo(() => {
    if (!activeLayer?.maskStack?.length) return null;
    if (activeMaskItem?.kind === 'bezier') return activeMaskItem;
    const rev = [...activeLayer.maskStack].reverse().find((m) => m.kind === 'bezier');
    return rev && rev.kind === 'bezier' ? rev : null;
  }, [activeLayer, activeMaskItem]);

  const handleSelectTool = useCallback(
    (next: MaskTool) => {
      if (next !== 'crop' && tool !== 'crop') {
        previousToolRef.current = next;
      } else if (next === 'crop' && tool !== 'crop') {
        previousToolRef.current = tool;
        setCropRect({ ...DEFAULT_CROP_RECT });
      }
      setTool(next);
    },
    [tool]
  );

  // Persist custom presets & recent colors to localStorage
  useEffect(() => {
    try {
      localStorage.setItem(CUSTOM_PRESETS_KEY, JSON.stringify(customPresets));
    } catch {
      // ignore storage errors
    }
  }, [customPresets]);

  useEffect(() => {
    try {
      localStorage.setItem(RECENT_COLORS_KEY, JSON.stringify(recentColors));
    } catch {
      // ignore storage errors
    }
  }, [recentColors]);

  const recordRecentColor = useCallback((hex: string) => {
    const clean = hex.trim().toLowerCase();
    if (!/^#[0-9a-f]{6}$/i.test(clean)) return;
    setRecentColors((prev) => [clean, ...prev.filter((c) => c.toLowerCase() !== clean)].slice(0, 8));
  }, []);

  const ensureMaskCanvas = useCallback(
    (layerId: string, w: number, h: number, initDemo = false): HTMLCanvasElement => {
      let existing = maskCanvasesRef.current.get(layerId);
      if (!existing) {
        existing = createMaskCanvas(w, h, false);
        if (initDemo) {
          paintDemoSpotlightMask(existing);
        } else {
          fillMaskCanvas(existing, 'black');
        }
        maskCanvasesRef.current.set(layerId, existing);
      } else if (existing.width !== w || existing.height !== h) {
        existing = resizeMaskCanvas(existing, w, h);
        maskCanvasesRef.current.set(layerId, existing);
      }
      return existing;
    },
    []
  );

  const ensureMaskItemCanvas = useCallback(
    (compId: string, w: number, h: number, initDemo = false): HTMLCanvasElement => {
      let existing = maskItemCanvasesRef.current.get(compId);
      if (!existing) {
        existing = createMaskCanvas(w, h, false);
        if (initDemo) {
          paintDemoSpotlightMask(existing);
        } else {
          fillMaskCanvas(existing, 'black');
        }
        maskItemCanvasesRef.current.set(compId, existing);
      } else if (existing.width !== w || existing.height !== h) {
        existing = resizeMaskCanvas(existing, w, h);
        maskItemCanvasesRef.current.set(compId, existing);
      }
      return existing;
    },
    []
  );

  const ensurePaintCanvas = useCallback((layerId: string, w: number, h: number): HTMLCanvasElement => {
    let existing = paintCanvasesRef.current.get(layerId);
    if (!existing) {
      existing = createPaintCanvas(w, h);
      paintCanvasesRef.current.set(layerId, existing);
    } else if (existing.width !== w || existing.height !== h) {
      existing = resizeMaskCanvas(existing, w, h);
      paintCanvasesRef.current.set(layerId, existing);
    }
    return existing;
  }, []);

  /** Marks the composite stale; the scheduler re-composites and presents on the next frame. */
  const requestComposite = useCallback(() => {
    schedulerRef.current?.invalidateComposite();
  }, []);

  /**
   * Synchronously composites (if stale) and presents a clean frame (no compare/overlay/ants)
   * so the canvas can be read in the same task. Returns false if nothing could be drawn.
   * Callers must invalidatePresent() after reading the canvas.
   */
  const renderForCapture = useCallback((): boolean => {
    const engine = engineRef.current;
    const scheduler = schedulerRef.current;
    if (!engine || !scheduler) return false;
    scheduler.flushSync();
    if (!engine.hasComposite()) return false;
    engine.present(presentOptionsFromStore(0, true));
    return true;
  }, []);

  // Initialize / re-initialize WebGL2 engine whenever editor view mounts
  useEffect(() => {
    if (viewMode !== 'editor') return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const engine = new ChromaWebGLEngine(canvas);
    engineRef.current = engine;
    // Every texture upload (here, in handlers, and in history restores) marks the canvas changed.
    engine.onUpload = (kind, id) => {
      if (kind === 'mask') bumpMaskKeys(id);
      else encodeCacheRef.current.bump(`paint:${id}`);
    };

    engine.resize(baseImage.width, baseImage.height);
    engine.uploadImage(baseImage.id, baseImage.source);

    // Upload the PNG/SVG assets current layers use. An asset kept only for undo (its image layer
    // was deleted) is uploaded by the layerList history apply when that layer comes back.
    const usedAssetIds = new Set(layers.map((l) => l.sourceImageId));
    Object.values(layerAssets).forEach((asset) => {
      if (usedAssetIds.has(asset.id)) engine.uploadImage(asset.id, asset.source);
    });

    // Upload masks & paint canvases for all current layers
    for (const layer of layers) {
      const isDemoInit = layer.id === 'layer-1' && !maskCanvasesRef.current.has('layer-1');
      if (isDemoInit && !maskItemCanvasesRef.current.has(INITIAL_MASK_ITEM_ID)) {
        ensureMaskItemCanvas(INITIAL_MASK_ITEM_ID, baseImage.width, baseImage.height, true);
      }
      const mc = ensureMaskCanvas(layer.id, baseImage.width, baseImage.height, isDemoInit);
      if (layer.maskStack && layer.maskStack.length > 0) {
        for (const item of layer.maskStack) {
          if (item.kind === 'paint') {
            ensureMaskItemCanvas(item.id, baseImage.width, baseImage.height);
          }
        }
        compositeMaskStack(mc, layer.maskStack, maskItemCanvasesRef.current, baseImage.source);
      }
      engine.uploadMask(layer.id, mc);

      if (layer.kind === 'paint') {
        const pc = ensurePaintCanvas(layer.id, baseImage.width, baseImage.height);
        engine.uploadImage(layer.id, pc);
      }
    }

    const scheduler = createRenderScheduler({
      composite: () => {
        const s = editorStore.getState();
        engine.composite({ baseImageId: s.baseImage.id, baseTone: s.baseTone, layers: s.layers });
      },
      present: (t) => engine.present(presentOptionsFromStore(t, false)),
    });
    schedulerRef.current = scheduler;

    // Pixel-affecting changes re-composite; display-only changes (view, active layer's overlay /
    // outline) just re-present; projectId / projectName never render.
    const unsubscribe = editorStore.subscribe((s, prev) => {
      if (COMPOSITE_KEYS.some((k) => s[k] !== prev[k])) scheduler.invalidateComposite();
      else if (PRESENT_KEYS.some((k) => s[k] !== prev[k])) scheduler.invalidatePresent();
    });

    scheduler.invalidateComposite();

    return () => {
      unsubscribe();
      scheduler.dispose();
      schedulerRef.current = null;
      engine.dispose();
      engineRef.current = null;
    };
  }, [viewMode]);

  const fitToViewport = useCallback(
    (w = baseImage.width, h = baseImage.height) => {
      const availW = Math.max(300, window.innerWidth - 640);
      const availH = Math.max(300, window.innerHeight - 120);
      const fit = Math.min(availW / w, availH / h, 1.0);
      setZoom(Number(Math.max(0.2, fit).toFixed(3)));
      setPan({ x: 0, y: 0 });
    },
    [baseImage.width, baseImage.height]
  );

  const prevBaseIdRef = useRef<string | null>(null);
  // Sync base image to WebGL when switching/loading a project
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine || viewMode !== 'editor') return;
    engine.resize(baseImage.width, baseImage.height);
    const prevBaseId = prevBaseIdRef.current;
    if (prevBaseId && prevBaseId !== baseImage.id) engine.deleteImage(prevBaseId);
    prevBaseIdRef.current = baseImage.id;
    engine.uploadImage(baseImage.id, baseImage.source);
    for (const layer of layers) {
      const mc = ensureMaskCanvas(layer.id, baseImage.width, baseImage.height);
      if (layer.maskStack && layer.maskStack.length > 0) {
        for (const item of layer.maskStack) {
          if (item.kind === 'paint') {
            ensureMaskItemCanvas(item.id, baseImage.width, baseImage.height);
          }
        }
        compositeMaskStack(mc, layer.maskStack, maskItemCanvasesRef.current, baseImage.source);
      }
      engine.uploadMask(layer.id, mc);
      if (layer.kind === 'paint') {
        const pc = ensurePaintCanvas(layer.id, baseImage.width, baseImage.height);
        engine.uploadImage(layer.id, pc);
      }
    }
    requestComposite();
    fitToViewport(baseImage.width, baseImage.height);
  }, [baseImage.id, baseImage.width, baseImage.height, viewMode, projectLoadNonce]);

  // Upload PNG/SVG assets that a current layer uses but that have no texture yet (e.g. after a
  // project opens in the editor). Assets are immutable per id, so an existing texture is current;
  // assets only the undo history references are left to the layerList history apply.
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine || viewMode !== 'editor') return;
    const usedAssetIds = new Set(editorStore.getState().layers.map((l) => l.sourceImageId));
    let uploaded = false;
    Object.values(layerAssets).forEach((asset) => {
      if (!usedAssetIds.has(asset.id) || engine.hasImage(asset.id)) return;
      engine.uploadImage(asset.id, asset.source);
      uploaded = true;
    });
    if (uploaded) requestComposite();
  }, [layerAssets, viewMode]);

  // Subtle marching-ants animation only when an active non-empty mask outline is visible.
  // Declared after the engine init effect so a re-created scheduler (viewMode) gets the flag.
  useEffect(() => {
    if (viewMode !== 'editor') return;
    const shouldAnimate =
      showMaskOutline && Boolean(activeLayer?.maskEnabled) && (!activeMaskEmpty || Boolean(activeLayer?.invertMask));
    schedulerRef.current?.setAnimating(shouldAnimate);
  }, [viewMode, showMaskOutline, activeLayer?.maskEnabled, activeLayer?.invertMask, activeMaskEmpty]);

  const refreshActiveMaskEmpty = useCallback((layerId: string | null) => {
    if (layerId) {
      const mc = maskCanvasesRef.current.get(layerId);
      setActiveMaskEmpty(mc ? isMaskCanvasEmpty(mc) : true);
    } else {
      setActiveMaskEmpty(false);
    }
  }, []);

  useEffect(() => {
    refreshActiveMaskEmpty(activeLayerId);
  }, [activeLayerId, refreshActiveMaskEmpty]);

  const pushMaskUndo = useCallback(
    (layerId: string) => {
      const exists = editorStore.getState().layers.some((l) => l.id === layerId);
      docHistory.push(exists ? HISTORY_KINDS.maskStack : HISTORY_KINDS.mask, layerId);
    },
    [docHistory]
  );

  const pushMaskStackUndoDebounced = useCallback(
    (layerId: string, force = false) => {
      if (force) pushMaskUndo(layerId);
      else docHistory.pushCoalesced(HISTORY_KINDS.maskStack, layerId, 650);
    },
    [docHistory, pushMaskUndo]
  );

  const pushPaintUndo = useCallback(
    (layerId: string) => {
      docHistory.push(HISTORY_KINDS.paint, layerId);
    },
    [docHistory]
  );

  const pushTransformUndo = useCallback(
    (layerId: string) => {
      docHistory.push(HISTORY_KINDS.transform, layerId);
    },
    [docHistory]
  );

  const pushEffectsUndo = useCallback(
    (layerId: string, force = false) => {
      if (force) docHistory.push(HISTORY_KINDS.effects, layerId);
      else docHistory.pushCoalesced(HISTORY_KINDS.effects, layerId, 700);
    },
    [docHistory]
  );

  const pushLayerListUndo = useCallback(() => {
    docHistory.push(HISTORY_KINDS.layerList, 'document');
  }, [docHistory]);

  const rebakeLayerMask = useCallback(
    (layerId: string, stack: MaskComponent[], upload = true) => {
      const bi = editorStore.getState().baseImage;
      const mc = ensureMaskCanvas(layerId, bi.width, bi.height);
      if (stack.length > 0) {
        for (const item of stack) {
          if (item.kind === 'paint') {
            ensureMaskItemCanvas(item.id, bi.width, bi.height);
          }
        }
        compositeMaskStack(mc, stack, maskItemCanvasesRef.current, bi.source);
      } else {
        fillMaskCanvas(mc, 'black');
      }
      if (upload) {
        engineRef.current?.uploadMask(layerId, mc);
        // The store may not hold `stack` yet; bump its paint items explicitly too.
        bumpMaskKeys(layerId, stack);
        if (layerId === activeLayerId) {
          setActiveMaskEmpty(isMaskCanvasEmpty(mc));
        }
        requestComposite();
      }
    },
    [ensureMaskCanvas, ensureMaskItemCanvas, activeLayerId, requestComposite, bumpMaskKeys]
  );
  rebakeRef.current = (layerId, stack) => rebakeLayerMask(layerId, stack, true);

  /** UI follow-up after an undo/redo step was applied: tool, selection and mask-empty state. */
  const afterHistoryStep = useCallback(
    (step: { kind: string; target: string }, prevActiveLayerId: string | null) => {
      if (step.kind === HISTORY_KINDS.crop) {
        setTool((cur) => (cur === 'crop' ? previousToolRef.current : cur));
      }
      const s = editorStore.getState();
      const activeId = s.activeLayerId;
      if (activeId !== prevActiveLayerId) {
        const nextLayer = activeId ? s.layers.find((l) => l.id === activeId) : undefined;
        const lastItem = nextLayer?.maskStack?.[nextLayer.maskStack.length - 1];
        setActiveMaskItemId(lastItem?.id ?? null);
        setSelectedBezierNodeId(null);
      }
      refreshActiveMaskEmpty(activeId);
      markDirty();
    },
    [refreshActiveMaskEmpty, markDirty]
  );

  const handleUndo = useCallback(() => {
    const prevActive = editorStore.getState().activeLayerId;
    const step = docHistory.undo();
    if (step) afterHistoryStep(step, prevActive);
  }, [docHistory, afterHistoryStep]);

  const handleRedo = useCallback(() => {
    const prevActive = editorStore.getState().activeLayerId;
    const step = docHistory.redo();
    if (step) afterHistoryStep(step, prevActive);
  }, [docHistory, afterHistoryStep]);

  const syncMaskToGpu = useCallback(
    (layerId: string) => {
      const mc = maskCanvasesRef.current.get(layerId);
      if (!mc) return;
      engineRef.current?.uploadMask(layerId, mc);
      if (layerId === activeLayerId) {
        setActiveMaskEmpty(isMaskCanvasEmpty(mc));
      }
      markDirty();
      requestComposite();
    },
    [requestComposite, activeLayerId, markDirty]
  );

  // Helper to get or auto-select a valid layer for mask tools if Base Photo was selected
  const getTargetMaskLayer = useCallback((): EffectLayer | undefined => {
    if (activeLayer) return activeLayer;
    if (layers.length > 0) {
      const top = layers[layers.length - 1];
      setActiveLayerId(top.id);
      return top;
    }
    return undefined;
  }, [activeLayer, layers]);

  // Mask Brush / Eraser handlers (integrated cleanly with Mask Stack)
  const handleStrokeStart = useCallback(
    (pt: { x: number; y: number }) => {
      beginGesture(); // ended by onStrokeEnd (or the window pointerup backstop)
      const target = getTargetMaskLayer();
      if (!target) return;
      pushMaskUndo(target.id);

      const stack = target.maskStack ?? [];
      let paintItemId: string | null = null;
      let erasePixels = tool === 'eraser';
      let nextStack = stack;

      const selectedItem = stack.find((m) => m.id === activeMaskItemId);
      const lastItem = stack[stack.length - 1];

      if (tool === 'eraser') {
        if (selectedItem?.kind === 'paint' && selectedItem.op === 'subtract') {
          paintItemId = selectedItem.id;
          erasePixels = false;
        } else if (lastItem?.kind === 'paint' && lastItem.op === 'subtract') {
          paintItemId = lastItem.id;
          erasePixels = false;
        } else if (lastItem?.kind === 'paint' && stack.length === 1 && lastItem.op === 'add') {
          paintItemId = lastItem.id;
          erasePixels = true;
        } else if (stack.length > 0) {
          const newComp: MaskComponent = {
            id: makeMaskComponentId(),
            name: 'Erase Paint',
            kind: 'paint',
            op: 'subtract',
            enabled: true,
            invert: false,
            feather: 0,
            opacity: 1,
          };
          paintItemId = newComp.id;
          erasePixels = false;
          nextStack = [...stack, newComp];
        } else {
          const newComp: MaskComponent = {
            id: makeMaskComponentId(),
            name: 'Brush Paint',
            kind: 'paint',
            op: 'add',
            enabled: true,
            invert: false,
            feather: 0,
            opacity: 1,
          };
          paintItemId = newComp.id;
          erasePixels = true;
          nextStack = [newComp];
        }
      } else {
        if (selectedItem?.kind === 'paint' && selectedItem.op === 'add') {
          paintItemId = selectedItem.id;
        } else if (lastItem?.kind === 'paint' && lastItem.op === 'add') {
          paintItemId = lastItem.id;
        } else {
          const newComp: MaskComponent = {
            id: makeMaskComponentId(),
            name: 'Brush Paint',
            kind: 'paint',
            op: 'add',
            enabled: true,
            invert: false,
            feather: 0,
            opacity: 1,
          };
          paintItemId = newComp.id;
          nextStack = [...stack, newComp];
        }
        erasePixels = false;
      }

      const ipc = ensureMaskItemCanvas(paintItemId, baseImage.width, baseImage.height);
      paintBrushDab(ipc, pt.x, pt.y, brushSize, brushHardness, erasePixels);
      activeStrokePaintRef.current = { compId: paintItemId, erasePixels };
      setActiveMaskItemId(paintItemId);

      setLayers((prev) =>
        prev.map((l) =>
          l.id === target.id ? { ...l, maskEnabled: true, maskStack: nextStack } : l
        )
      );
      rebakeLayerMask(target.id, nextStack, true);
      markDirty();
    },
    [
      getTargetMaskLayer,
      pushMaskUndo,
      tool,
      activeMaskItemId,
      ensureMaskItemCanvas,
      baseImage.width,
      baseImage.height,
      brushSize,
      brushHardness,
      rebakeLayerMask,
      markDirty,
      beginGesture,
    ]
  );

  const handleStrokeMove = useCallback(
    (from: { x: number; y: number }, to: { x: number; y: number }) => {
      const id = activeLayerId ?? layers[layers.length - 1]?.id;
      const stroke = activeStrokePaintRef.current;
      if (!id || !stroke) return;
      const target = editorStore.getState().layers.find((l) => l.id === id);
      const ipc = maskItemCanvasesRef.current.get(stroke.compId);
      if (!target || !ipc) return;
      paintBrushSegment(
        ipc,
        from.x,
        from.y,
        to.x,
        to.y,
        brushSize,
        brushHardness,
        stroke.erasePixels
      );
      rebakeLayerMask(id, target.maskStack ?? [], true);
    },
    [activeLayerId, layers, brushSize, brushHardness, rebakeLayerMask]
  );

  // Color Pen Drawing handlers (auto-creates a new Paint Layer if active layer isn't 'paint')
  const handlePenStart = useCallback(
    (pt: { x: number; y: number }) => {
      // Before the auto-layer's history push, so the whole pen gesture (layer add + stroke) is one.
      beginGesture();
      let targetId: string;
      if (activeLayer && activeLayer.kind === 'paint') {
        targetId = activeLayer.id;
      } else {
        pushLayerListUndo();
        targetId = makeLayerId();
        const mc = createMaskCanvas(baseImage.width, baseImage.height, true);
        maskCanvasesRef.current.set(targetId, mc);
        engineRef.current?.uploadMask(targetId, mc);

        const pc = createPaintCanvas(baseImage.width, baseImage.height);
        paintCanvasesRef.current.set(targetId, pc);
        engineRef.current?.uploadImage(targetId, pc);

        const paintLayer: EffectLayer = {
          id: targetId,
          name: `Pen Drawing ${layers.length + 1}`,
          kind: 'paint',
          visible: true,
          opacity: 1,
          blendMode: 'normal',
          maskEnabled: false,
          invertMask: false,
          maskFeather: 0,
          sourceImageId: targetId,
          transform: { ...DEFAULT_TRANSFORM },
          effects: { ...DEFAULT_EFFECTS },
        };
        setLayers((prev) => [...prev, paintLayer]);
        setActiveLayerId(targetId);
      }

      activePenLayerIdRef.current = targetId;
      const pc = ensurePaintCanvas(targetId, baseImage.width, baseImage.height);
      pushPaintUndo(targetId);
      paintColorPenDab(pc, pt.x, pt.y, penSize, penColor, penOpacity, penHardness, penErase);
      engineRef.current?.uploadImage(targetId, pc);
      markDirty();
      requestComposite();
    },
    [
      activeLayer,
      layers.length,
      baseImage.width,
      baseImage.height,
      ensurePaintCanvas,
      pushLayerListUndo,
      pushPaintUndo,
      penSize,
      penColor,
      penOpacity,
      penHardness,
      penErase,
      markDirty,
      requestComposite,
      beginGesture,
    ]
  );

  const handlePenMove = useCallback(
    (from: { x: number; y: number }, to: { x: number; y: number }) => {
      const targetId = activePenLayerIdRef.current;
      if (!targetId) return;
      const pc = paintCanvasesRef.current.get(targetId);
      if (!pc) return;
      paintColorPenSegment(
        pc,
        from.x,
        from.y,
        to.x,
        to.y,
        penSize,
        penColor,
        penOpacity,
        penHardness,
        penErase
      );
      engineRef.current?.uploadImage(targetId, pc);
      markDirty();
      requestComposite();
    },
    [penSize, penColor, penOpacity, penHardness, penErase, markDirty, requestComposite]
  );

  const handleClearPaintLayer = useCallback(() => {
    if (!activeLayer || activeLayer.kind !== 'paint') return;
    const pc = paintCanvasesRef.current.get(activeLayer.id);
    if (!pc) return;
    pushPaintUndo(activeLayer.id);
    clearPaintCanvas(pc);
    engineRef.current?.uploadImage(activeLayer.id, pc);
    markDirty();
    requestComposite();
  }, [activeLayer, pushPaintUndo, markDirty, requestComposite]);

  // Shape / Lasso completion (stacks editable shape or paint component into maskStack)
  const handleShapeComplete = useCallback(
    (
      mode: 'shape' | 'lasso',
      start: { x: number; y: number },
      end: { x: number; y: number },
      lassoPts: Array<{ x: number; y: number }>
    ) => {
      const target = getTargetMaskLayer();
      if (!target) return;
      pushMaskUndo(target.id);
      const stack = target.maskStack ?? [];

      if (mode === 'shape') {
        const labelMap: Record<ShapeKind, string> = {
          rect: 'Rect',
          ellipse: 'Circle',
          triangle: 'Triangle',
          diamond: 'Diamond',
          trapezoid: 'Trapezoid',
          star: 'Star',
        };
        const newShape: MaskComponent = {
          id: makeMaskComponentId(),
          name: `${labelMap[shapeKind]} Shape`,
          kind: 'shape',
          op: shapeOp,
          enabled: true,
          invert: false,
          feather: 0,
          opacity: 1,
          shapeKind,
          x0: start.x / baseImage.width,
          y0: start.y / baseImage.height,
          x1: end.x / baseImage.width,
          y1: end.y / baseImage.height,
        };
        const nextStack = [...stack, newShape];
        setActiveMaskItemId(newShape.id);
        setLayers((prev) =>
          prev.map((l) =>
            l.id === target.id ? { ...l, maskEnabled: true, maskStack: nextStack } : l
          )
        );
        rebakeLayerMask(target.id, nextStack, true);
        markDirty();
        return;
      }

      // Lasso -> paint into matching op Paint component
      const last = stack[stack.length - 1];
      let paintCompId: string;
      let nextStack = stack;
      if (last?.kind === 'paint' && last.op === shapeOp) {
        paintCompId = last.id;
      } else {
        const newPaint: MaskComponent = {
          id: makeMaskComponentId(),
          name: shapeOp === 'subtract' ? 'Lasso Subtract' : 'Lasso Paint',
          kind: 'paint',
          op: shapeOp,
          enabled: true,
          invert: false,
          feather: 0,
          opacity: 1,
        };
        paintCompId = newPaint.id;
        nextStack = [...stack, newPaint];
      }
      const ipc = ensureMaskItemCanvas(paintCompId, baseImage.width, baseImage.height);
      paintLassoMask(ipc, lassoPts, false);
      setActiveMaskItemId(paintCompId);
      setLayers((prev) =>
        prev.map((l) =>
          l.id === target.id ? { ...l, maskEnabled: true, maskStack: nextStack } : l
        )
      );
      rebakeLayerMask(target.id, nextStack, true);
      markDirty();
    },
    [
      getTargetMaskLayer,
      pushMaskUndo,
      shapeKind,
      shapeOp,
      baseImage.width,
      baseImage.height,
      rebakeLayerMask,
      ensureMaskItemCanvas,
      markDirty,
    ]
  );

  // Color Range (Magic Wand) pick & reapply inside Mask Stack
  const handleColorRangePick = useCallback(
    (pt: { x: number; y: number }) => {
      const target = getTargetMaskLayer();
      if (!target) return;
      const sampleSrc =
        (target.sourceImageId && layerAssets[target.sourceImageId]?.source) || baseImage.source;
      const picked = samplePixelColor(sampleSrc, baseImage.width, baseImage.height, pt.x, pt.y);
      setSampledColor(picked);

      pushMaskUndo(target.id);
      const stack = target.maskStack ?? [];
      const op: MaskCombineOp =
        colorRangeMode === 'subtract'
          ? 'subtract'
          : colorRangeMode === 'add'
            ? 'add'
            : 'add';
      const newComp: MaskComponent = {
        id: makeMaskComponentId(),
        name: `Color ${picked.hex.toUpperCase()}`,
        kind: 'color',
        op,
        enabled: true,
        invert: false,
        feather: 0,
        opacity: 1,
        r: picked.r,
        g: picked.g,
        b: picked.b,
        hex: picked.hex,
        tolerance: colorRangeTolerance,
      };
      const nextStack = colorRangeMode === 'replace' ? [newComp] : [...stack, newComp];
      setActiveMaskItemId(newComp.id);
      setLayers((prev) =>
        prev.map((l) =>
          l.id === target.id ? { ...l, maskEnabled: true, maskStack: nextStack } : l
        )
      );
      rebakeLayerMask(target.id, nextStack, true);
      markDirty();
    },
    [
      getTargetMaskLayer,
      layerAssets,
      baseImage,
      pushMaskUndo,
      colorRangeMode,
      colorRangeTolerance,
      rebakeLayerMask,
      markDirty,
    ]
  );

  const handleReapplyColorRange = useCallback(() => {
    const target = getTargetMaskLayer();
    if (!target || !sampledColor) return;
    pushMaskUndo(target.id);
    const stack = target.maskStack ?? [];
    const existingColor = [...stack].reverse().find((m) => m.kind === 'color');
    let nextStack: MaskComponent[];
    if (existingColor) {
      nextStack = stack.map((m) =>
        m.id === existingColor.id && m.kind === 'color'
          ? {
              ...m,
              r: sampledColor.r,
              g: sampledColor.g,
              b: sampledColor.b,
              hex: sampledColor.hex,
              tolerance: colorRangeTolerance,
            }
          : m
      );
      setActiveMaskItemId(existingColor.id);
    } else {
      const op: MaskCombineOp = colorRangeMode === 'subtract' ? 'subtract' : 'add';
      const newComp: MaskComponent = {
        id: makeMaskComponentId(),
        name: `Color ${sampledColor.hex.toUpperCase()}`,
        kind: 'color',
        op,
        enabled: true,
        invert: false,
        feather: 0,
        opacity: 1,
        r: sampledColor.r,
        g: sampledColor.g,
        b: sampledColor.b,
        hex: sampledColor.hex,
        tolerance: colorRangeTolerance,
      };
      nextStack = colorRangeMode === 'replace' ? [newComp] : [...stack, newComp];
      setActiveMaskItemId(newComp.id);
    }
    setLayers((prev) =>
      prev.map((l) =>
        l.id === target.id ? { ...l, maskEnabled: true, maskStack: nextStack } : l
      )
    );
    rebakeLayerMask(target.id, nextStack, true);
    markDirty();
  }, [
    getTargetMaskLayer,
    sampledColor,
    pushMaskUndo,
    colorRangeTolerance,
    colorRangeMode,
    rebakeLayerMask,
    markDirty,
  ]);

  // Mask quick operations + Copy / Paste Mask + Composable Mask Stack CRUD
  const handleMaskFill = useCallback(
    (val: 'white' | 'black') => {
      if (!activeLayer) return;
      pushMaskUndo(activeLayer.id);
      if (val === 'black') {
        const nextStack: MaskComponent[] = [];
        setActiveMaskItemId(null);
        setLayers((prev) =>
          prev.map((l) => (l.id === activeLayer.id ? { ...l, maskStack: nextStack } : l))
        );
        rebakeLayerMask(activeLayer.id, nextStack, true);
      } else {
        const compId = makeMaskComponentId();
        const ipc = ensureMaskItemCanvas(compId, baseImage.width, baseImage.height);
        fillMaskCanvas(ipc, 'white');
        const nextStack: MaskComponent[] = [
          {
            id: compId,
            name: 'Full White Paint',
            kind: 'paint',
            op: 'add',
            enabled: true,
            invert: false,
            feather: 0,
            opacity: 1,
          },
        ];
        setActiveMaskItemId(compId);
        setLayers((prev) =>
          prev.map((l) =>
            l.id === activeLayer.id ? { ...l, maskEnabled: true, maskStack: nextStack } : l
          )
        );
        rebakeLayerMask(activeLayer.id, nextStack, true);
      }
      markDirty();
    },
    [activeLayer, pushMaskUndo, ensureMaskItemCanvas, baseImage.width, baseImage.height, rebakeLayerMask, markDirty]
  );

  const handleMaskInvertPixels = useCallback(() => {
    if (!activeLayer) return;
    pushMaskUndo(activeLayer.id);
    const stack = activeLayer.maskStack ?? [];
    if (stack.length > 0 && activeMaskItem?.kind === 'paint') {
      const ipc = ensureMaskItemCanvas(activeMaskItem.id, baseImage.width, baseImage.height);
      invertMaskCanvas(ipc);
      rebakeLayerMask(activeLayer.id, stack, true);
      markDirty();
    } else if (stack.length > 0) {
      setLayers((prev) =>
        prev.map((l) => (l.id === activeLayer.id ? { ...l, invertMask: !l.invertMask } : l))
      );
      markDirty();
    } else {
      const mc = ensureMaskCanvas(activeLayer.id, baseImage.width, baseImage.height);
      invertMaskCanvas(mc);
      syncMaskToGpu(activeLayer.id);
    }
  }, [
    activeLayer,
    activeMaskItem,
    pushMaskUndo,
    ensureMaskItemCanvas,
    ensureMaskCanvas,
    baseImage.width,
    baseImage.height,
    rebakeLayerMask,
    syncMaskToGpu,
    markDirty,
  ]);

  const handleMaskAutoLuma = useCallback(
    (mode: LumaMaskMode) => {
      if (!activeLayer) return;
      pushMaskUndo(activeLayer.id);
      const labelMap: Record<LumaMaskMode, string> = {
        highlights: 'Highlights',
        midtones: 'Midtones',
        shadows: 'Shadows',
      };
      const newComp: MaskComponent = {
        id: makeMaskComponentId(),
        name: `${labelMap[mode]} Tone`,
        kind: 'luma',
        op: 'add',
        enabled: true,
        invert: false,
        feather: 0,
        opacity: 1,
        mode,
        threshold: mode === 'highlights' ? 0.65 : mode === 'shadows' ? 0.35 : 0.5,
        spread: 0.24,
      };
      const nextStack = [...(activeLayer.maskStack ?? []), newComp];
      setActiveMaskItemId(newComp.id);
      setLayers((prev) =>
        prev.map((l) =>
          l.id === activeLayer.id ? { ...l, maskEnabled: true, maskStack: nextStack } : l
        )
      );
      rebakeLayerMask(activeLayer.id, nextStack, true);
      markDirty();
    },
    [activeLayer, pushMaskUndo, rebakeLayerMask, markDirty]
  );

  const handleAddMaskComponent = useCallback(
    (kind: 'luma' | 'gradient' | 'shape' | 'bezier' | 'paint', subPreset?: 'oval' | 'roundedRect' | 'arch') => {
      const target = getTargetMaskLayer();
      if (!target) return;
      pushMaskUndo(target.id);
      let newComp: MaskComponent;
      if (kind === 'luma') {
        newComp = {
          id: makeMaskComponentId(),
          name: 'Midtones Tone',
          kind: 'luma',
          op: 'add',
          enabled: true,
          invert: false,
          feather: 0,
          opacity: 1,
          mode: 'midtones',
          threshold: 0.5,
          spread: 0.24,
        };
      } else if (kind === 'gradient') {
        newComp = {
          id: makeMaskComponentId(),
          name: gradientDrawType === 'radial' ? 'Radial Gradient' : 'Linear Gradient',
          kind: 'gradient',
          op: gradientOp,
          enabled: true,
          invert: false,
          feather: 0,
          opacity: 1,
          gradientType: gradientDrawType,
          startX: gradientDrawType === 'radial' ? 0.5 : 0.2,
          startY: 0.5,
          endX: 0.85,
          endY: 0.5,
          midpoint: 0.5,
          reverse: false,
        };
        setTool('gradient');
      } else if (kind === 'shape') {
        newComp = {
          id: makeMaskComponentId(),
          name: `${shapeKind} Shape`,
          kind: 'shape',
          op: shapeOp,
          enabled: true,
          invert: false,
          feather: 0,
          opacity: 1,
          shapeKind,
          x0: 0.25,
          y0: 0.25,
          x1: 0.75,
          y1: 0.75,
        };
      } else if (kind === 'bezier') {
        const preset = subPreset ?? 'oval';
        const nodes = subPreset ? createPresetBezierNodes(preset) : [];
        newComp = {
          id: makeMaskComponentId(),
          name: subPreset ? `Bezier ${preset}` : 'Bezier Curve',
          kind: 'bezier',
          op: bezierOp,
          enabled: true,
          invert: false,
          feather: 0,
          opacity: 1,
          nodes,
          closed: Boolean(subPreset),
        };
        setSelectedBezierNodeId(nodes[0]?.id ?? null);
        setTool('bezier');
      } else {
        const id = makeMaskComponentId();
        ensureMaskItemCanvas(id, baseImage.width, baseImage.height);
        newComp = {
          id,
          name: 'Paint Mask',
          kind: 'paint',
          op: 'add',
          enabled: true,
          invert: false,
          feather: 0,
          opacity: 1,
        };
        setTool('brush');
      }
      const nextStack = [...(target.maskStack ?? []), newComp];
      setActiveMaskItemId(newComp.id);
      setLayers((prev) =>
        prev.map((l) =>
          l.id === target.id ? { ...l, maskEnabled: true, maskStack: nextStack } : l
        )
      );
      rebakeLayerMask(target.id, nextStack, true);
      markDirty();
    },
    [
      getTargetMaskLayer,
      pushMaskUndo,
      gradientDrawType,
      gradientOp,
      shapeKind,
      shapeOp,
      bezierOp,
      ensureMaskItemCanvas,
      baseImage.width,
      baseImage.height,
      rebakeLayerMask,
      markDirty,
    ]
  );

  const handleUpdateMaskComponent = useCallback(
    (compId: string, patch: Record<string, unknown>, recordUndo = true) => {
      if (!activeLayer) return;
      if (recordUndo) pushMaskStackUndoDebounced(activeLayer.id, false);
      const nextStack = (activeLayer.maskStack ?? []).map((m) =>
        m.id === compId ? ({ ...m, ...patch } as MaskComponent) : m
      );
      setLayers((prev) =>
        prev.map((l) => (l.id === activeLayer.id ? { ...l, maskStack: nextStack } : l))
      );
      rebakeLayerMask(activeLayer.id, nextStack, true);
      markDirty();
    },
    [activeLayer, pushMaskStackUndoDebounced, rebakeLayerMask, markDirty]
  );

  const handleDeleteMaskComponent = useCallback(
    (compId: string) => {
      if (!activeLayer) return;
      pushMaskUndo(activeLayer.id);
      const nextStack = (activeLayer.maskStack ?? []).filter((m) => m.id !== compId);
      setLayers((prev) =>
        prev.map((l) => (l.id === activeLayer.id ? { ...l, maskStack: nextStack } : l))
      );
      if (activeMaskItemId === compId) {
        setActiveMaskItemId(nextStack[nextStack.length - 1]?.id ?? null);
      }
      rebakeLayerMask(activeLayer.id, nextStack, true);
      markDirty();
    },
    [activeLayer, pushMaskUndo, activeMaskItemId, rebakeLayerMask, markDirty]
  );

  const handleMoveMaskComponent = useCallback(
    (compId: string, dir: 'up' | 'down') => {
      if (!activeLayer) return;
      const stack = activeLayer.maskStack ?? [];
      const idx = stack.findIndex((m) => m.id === compId);
      if (idx === -1) return;
      const targetIdx = dir === 'up' ? idx + 1 : idx - 1;
      if (targetIdx < 0 || targetIdx >= stack.length) return;
      pushMaskUndo(activeLayer.id);
      const nextStack = [...stack];
      const [item] = nextStack.splice(idx, 1);
      nextStack.splice(targetIdx, 0, item);
      setLayers((prev) =>
        prev.map((l) => (l.id === activeLayer.id ? { ...l, maskStack: nextStack } : l))
      );
      rebakeLayerMask(activeLayer.id, nextStack, true);
      markDirty();
    },
    [activeLayer, pushMaskUndo, rebakeLayerMask, markDirty]
  );

  const handleCreateGradient = useCallback(
    (startX: number, startY: number, endX: number, endY: number) => {
      const target = getTargetMaskLayer();
      if (!target) return;
      pushMaskUndo(target.id);
      const newGrad: MaskComponent = {
        id: makeMaskComponentId(),
        name: gradientDrawType === 'radial' ? 'Radial Gradient' : 'Linear Gradient',
        kind: 'gradient',
        op: gradientOp,
        enabled: true,
        invert: false,
        feather: 0,
        opacity: 1,
        gradientType: gradientDrawType,
        startX,
        startY,
        endX,
        endY,
        midpoint: 0.5,
        reverse: false,
      };
      const nextStack = [...(target.maskStack ?? []), newGrad];
      setActiveMaskItemId(newGrad.id);
      setLayers((prev) =>
        prev.map((l) =>
          l.id === target.id ? { ...l, maskEnabled: true, maskStack: nextStack } : l
        )
      );
      rebakeLayerMask(target.id, nextStack, true);
      markDirty();
    },
    [getTargetMaskLayer, pushMaskUndo, gradientDrawType, gradientOp, rebakeLayerMask, markDirty]
  );

  const handleStartOrUpdateBezier = useCallback(
    (nodes: BezierNode[], closed: boolean, createIfMissing = false) => {
      const target = getTargetMaskLayer();
      if (!target) return;
      const stack = target.maskStack ?? [];
      const cur =
        (activeBezierItem && stack.some((m) => m.id === activeBezierItem.id)
          ? activeBezierItem
          : null);

      if (cur && !createIfMissing) {
        const nextStack = stack.map((m) =>
          m.id === cur.id && m.kind === 'bezier' ? { ...m, nodes, closed } : m
        );
        setLayers((prev) =>
          prev.map((l) =>
            l.id === target.id ? { ...l, maskEnabled: true, maskStack: nextStack } : l
          )
        );
        rebakeLayerMask(target.id, nextStack, true);
        markDirty();
      } else {
        pushMaskUndo(target.id);
        const newBez: MaskComponent = {
          id: makeMaskComponentId(),
          name: 'Bezier Curve',
          kind: 'bezier',
          op: bezierOp,
          enabled: true,
          invert: false,
          feather: 0,
          opacity: 1,
          nodes,
          closed,
        };
        const nextStack = [...stack, newBez];
        setActiveMaskItemId(newBez.id);
        setLayers((prev) =>
          prev.map((l) =>
            l.id === target.id ? { ...l, maskEnabled: true, maskStack: nextStack } : l
          )
        );
        rebakeLayerMask(target.id, nextStack, true);
        markDirty();
      }
    },
    [getTargetMaskLayer, activeBezierItem, pushMaskUndo, bezierOp, rebakeLayerMask, markDirty]
  );

  const handleDeleteSelectedBezierNode = useCallback(() => {
    if (!activeLayer || !activeBezierItem || !selectedBezierNodeId) return;
    if (activeBezierItem.nodes.length <= 1) return;
    pushMaskUndo(activeLayer.id);
    const nextNodes = activeBezierItem.nodes.filter((n) => n.id !== selectedBezierNodeId);
    const nextClosed = activeBezierItem.closed && nextNodes.length >= 3;
    setSelectedBezierNodeId(nextNodes[nextNodes.length - 1]?.id ?? null);
    handleStartOrUpdateBezier(nextNodes, nextClosed, false);
  }, [activeLayer, activeBezierItem, selectedBezierNodeId, pushMaskUndo, handleStartOrUpdateBezier]);

  const handleToggleSelectedBezierSmooth = useCallback(() => {
    if (!activeLayer || !activeBezierItem || !selectedBezierNodeId) return;
    pushMaskUndo(activeLayer.id);
    const nextNodes = toggleBezierNodeSmooth(
      activeBezierItem.nodes,
      selectedBezierNodeId,
      activeBezierItem.closed
    );
    handleStartOrUpdateBezier(nextNodes, activeBezierItem.closed, false);
  }, [activeLayer, activeBezierItem, selectedBezierNodeId, pushMaskUndo, handleStartOrUpdateBezier]);

  const handleCopyMask = useCallback(() => {
    if (!activeLayer) return;
    const mc = ensureMaskCanvas(activeLayer.id, baseImage.width, baseImage.height);
    copiedMaskRef.current = copyMaskCanvas(mc);
    setHasCopiedMask(true);
  }, [activeLayer, baseImage.width, baseImage.height, ensureMaskCanvas]);

  const handlePasteMask = useCallback(() => {
    if (!activeLayer || !copiedMaskRef.current) return;
    pushMaskUndo(activeLayer.id);
    const compId = makeMaskComponentId();
    const ipc = ensureMaskItemCanvas(compId, baseImage.width, baseImage.height);
    pasteMaskCanvas(ipc, copiedMaskRef.current);
    const pastedComp: MaskComponent = {
      id: compId,
      name: 'Pasted Mask',
      kind: 'paint',
      op: 'add',
      enabled: true,
      invert: false,
      feather: 0,
      opacity: 1,
    };
    const nextStack = [...(activeLayer.maskStack ?? []), pastedComp];
    setActiveMaskItemId(compId);
    setLayers((prev) =>
      prev.map((l) =>
        l.id === activeLayer.id ? { ...l, maskEnabled: true, maskStack: nextStack } : l
      )
    );
    rebakeLayerMask(activeLayer.id, nextStack, true);
    markDirty();
  }, [
    activeLayer,
    pushMaskUndo,
    ensureMaskItemCanvas,
    baseImage.width,
    baseImage.height,
    rebakeLayerMask,
    markDirty,
  ]);

  const handleIsolateObject = useCallback(async () => {
    if (!activeLayer) return;
    const layerId = activeLayer.id;
    const mc = ensureMaskCanvas(layerId, baseImage.width, baseImage.height);
    // The segmenter (seconds: model download) writes its result into the canvas it is given. Run
    // it on a copy and touch the document only if it is still the one we started on.
    const work = copyMaskCanvas(mc);
    const seq = openSeqRef.current;
    const startProjectId = editorStore.getState().projectId;
    setAiRefining(true);
    setAiStatus(null);
    try {
      await isolateObjectInPreselection(baseImage.source, work);
      const st = editorStore.getState();
      if (
        openSeqRef.current !== seq ||
        st.projectId !== startProjectId ||
        !st.layers.some((l) => l.id === layerId) ||
        maskCanvasesRef.current.get(layerId) !== mc
      ) {
        setAiStatus({ type: 'error', text: 'The document changed while isolating; the result was discarded.' });
        return;
      }
      pushMaskUndo(layerId);
      const compId = makeMaskComponentId();
      const ipc = ensureMaskItemCanvas(compId, mc.width, mc.height);
      pasteMaskCanvas(ipc, work);
      const nextStack: MaskComponent[] = [
        {
          id: compId,
          name: 'Isolated Object',
          kind: 'paint',
          op: 'add',
          enabled: true,
          invert: false,
          feather: 0,
          opacity: 1,
        },
      ];
      if (editorStore.getState().activeLayerId === layerId) setActiveMaskItemId(compId);
      setLayers((prev) =>
        prev.map((l) => (l.id === layerId ? { ...l, maskEnabled: true, maskStack: nextStack } : l))
      );
      rebakeRef.current(layerId, nextStack); // latest closure: the active layer may have changed
      markDirty();
      setAiStatus({
        type: 'ok',
        text: 'Object isolated inside your selection! (Ctrl+Z to undo)',
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Object isolation failed.';
      setAiStatus({ type: 'error', text: msg });
    } finally {
      setAiRefining(false);
    }
  }, [activeLayer, baseImage, ensureMaskCanvas, ensureMaskItemCanvas, pushMaskUndo, markDirty]);

  // Layer management (creates a clean, empty FX layer with no random effects)
  const handleAddLayer = useCallback(() => {
    pushLayerListUndo();
    const id = makeLayerId();
    const mc = createMaskCanvas(baseImage.width, baseImage.height, false);
    maskCanvasesRef.current.set(id, mc);
    engineRef.current?.uploadMask(id, mc);

    const newLayer: EffectLayer = {
      id,
      name: `FX Layer ${layers.length + 1}`,
      kind: 'effect',
      visible: true,
      opacity: 1,
      blendMode: 'normal',
      maskEnabled: false,
      invertMask: false,
      maskFeather: 4,
      sourceImageId: null,
      maskStack: [],
      transform: { ...DEFAULT_TRANSFORM },
      effects: { ...DEFAULT_EFFECTS },
    };
    setLayers((prev) => [...prev, newLayer]);
    setActiveLayerId(id);
    setActiveMaskItemId(null);
    markDirty();
  }, [baseImage.width, baseImage.height, layers.length, pushLayerListUndo, markDirty]);

  const handleAddSolidLayer = useCallback(
    (initialColor = '#ff006e') => {
      pushLayerListUndo();
      const id = makeLayerId();
      const mc = createMaskCanvas(baseImage.width, baseImage.height, true);
      maskCanvasesRef.current.set(id, mc);
      engineRef.current?.uploadMask(id, mc);

      const newLayer: EffectLayer = {
        id,
        name: `Color Fill ${layers.length + 1}`,
        kind: 'solid',
        visible: true,
        opacity: 0.85,
        blendMode: 'multiply',
        maskEnabled: false,
        invertMask: false,
        maskFeather: 0,
        sourceImageId: null,
        solidColor: initialColor,
        maskStack: [],
        transform: { ...DEFAULT_TRANSFORM },
        effects: { ...DEFAULT_EFFECTS },
      };
      setLayers((prev) => [...prev, newLayer]);
      setActiveLayerId(id);
      setActiveMaskItemId(null);
      markDirty();
    },
    [baseImage.width, baseImage.height, layers.length, pushLayerListUndo, markDirty]
  );

  const handleUpdateSolidColor = useCallback(
    (layerId: string, solidColor: string) => {
      pushEffectsUndo(layerId, false);
      setLayers((prev) =>
        prev.map((l) => (l.id === layerId ? { ...l, solidColor } : l))
      );
      markDirty();
    },
    [pushEffectsUndo, markDirty]
  );

  const handleAddImageFileAsLayer = useCallback(
    async (file: File) => {
      const asset = await loadFileAsImageAsset(file, Math.max(baseImage.width, baseImage.height, 1800));
      pushLayerListUndo();
      engineRef.current?.uploadImage(asset.id, asset.source);
      setLayerAssets((prev) => ({ ...prev, [asset.id]: asset }));

      const newLayerId = makeLayerId();
      const mc = createMaskCanvas(baseImage.width, baseImage.height, true);
      maskCanvasesRef.current.set(newLayerId, mc);
      engineRef.current?.uploadMask(newLayerId, mc);

      const imgLayer: EffectLayer = {
        id: newLayerId,
        name: asset.name,
        kind: 'image',
        visible: true,
        opacity: 1,
        blendMode: 'normal',
        maskEnabled: false,
        invertMask: false,
        maskFeather: 0,
        sourceImageId: asset.id,
        maskStack: [],
        transform: { ...DEFAULT_TRANSFORM },
        effects: { ...DEFAULT_EFFECTS },
      };
      setLayers((prev) => [...prev, imgLayer]);
      setActiveLayerId(newLayerId);
      setActiveMaskItemId(null);
      handleSelectTool('transform');
      markDirty();
    },
    [baseImage.width, baseImage.height, handleSelectTool, pushLayerListUndo, markDirty]
  );

  const handleDuplicateLayer = useCallback(
    (id: string) => {
      const target = layers.find((l) => l.id === id);
      if (!target) return;
      pushLayerListUndo();
      const newId = makeLayerId();
      const srcMask = maskCanvasesRef.current.get(id);
      const dupMask = createMaskCanvas(baseImage.width, baseImage.height, false);
      if (srcMask) dupMask.getContext('2d')!.drawImage(srcMask, 0, 0);
      maskCanvasesRef.current.set(newId, dupMask);
      engineRef.current?.uploadMask(newId, dupMask);

      let sourceImageId = target.sourceImageId;
      if (target.kind === 'paint') {
        const srcPaint = paintCanvasesRef.current.get(id);
        const dupPaint = createPaintCanvas(baseImage.width, baseImage.height);
        if (srcPaint) dupPaint.getContext('2d')!.drawImage(srcPaint, 0, 0);
        paintCanvasesRef.current.set(newId, dupPaint);
        engineRef.current?.uploadImage(newId, dupPaint);
        sourceImageId = newId;
      }

      const dupMaskStack = (target.maskStack ?? []).map((item) => {
        const nextCompId = makeMaskComponentId();
        if (item.kind === 'paint') {
          const srcItem = maskItemCanvasesRef.current.get(item.id);
          const dupItem = createMaskCanvas(baseImage.width, baseImage.height, false);
          if (srcItem) dupItem.getContext('2d')!.drawImage(srcItem, 0, 0);
          maskItemCanvasesRef.current.set(nextCompId, dupItem);
        }
        return item.kind === 'bezier'
          ? {
              ...item,
              id: nextCompId,
              nodes: item.nodes.map((n) => ({ ...n, id: makeBezierNodeId() })),
            }
          : { ...item, id: nextCompId };
      });

      const copy: EffectLayer = {
        ...target,
        id: newId,
        name: `${target.name} Copy`,
        sourceImageId,
        maskStack: dupMaskStack,
        transform: { ...target.transform },
        effects: { ...target.effects },
      };
      setLayers((prev) => [...prev, copy]);
      setActiveLayerId(newId);
      setActiveMaskItemId(dupMaskStack[dupMaskStack.length - 1]?.id ?? null);
      markDirty();
    },
    [layers, baseImage.width, baseImage.height, pushLayerListUndo, markDirty]
  );

  const handleDeleteLayer = useCallback(
    (id: string) => {
      const target = editorStore.getState().layers.find((l) => l.id === id);
      if (!target) return;
      // Capture before the canvases leave the maps: the snapshot holds references to them.
      pushLayerListUndo();
      for (const item of target.maskStack ?? []) {
        if (item.kind === 'paint') maskItemCanvasesRef.current.delete(item.id);
      }
      maskCanvasesRef.current.delete(id);
      paintCanvasesRef.current.delete(id);
      // Free GPU textures only; keep the asset + its URL so undo can restore the layer.
      const tex = texturesForLayer(target, editorStore.getState().layers);
      engineRef.current?.deleteMask(tex.maskId);
      for (const imageId of tex.imageIds) engineRef.current?.deleteImage(imageId);
      setLayers((prev) => {
        const next = prev.filter((l) => l.id !== id);
        if (activeLayerId === id) {
          setActiveLayerId(next.length > 0 ? next[next.length - 1].id : null);
        }
        return next;
      });
      markDirty();
    },
    [activeLayerId, pushLayerListUndo, markDirty]
  );

  const handleApplyCrop = useCallback(() => {
    const oldW = baseImage.width;
    const oldH = baseImage.height;
    const cx = Math.max(0, Math.min(oldW - 32, Math.round(cropRect.x * oldW)));
    const cy = Math.max(0, Math.min(oldH - 32, Math.round(cropRect.y * oldH)));
    const cw = Math.max(32, Math.min(oldW - cx, Math.round(cropRect.w * oldW)));
    const ch = Math.max(32, Math.min(oldH - cy, Math.round(cropRect.h * oldH)));
    if (cw >= oldW && ch >= oldH) {
      setTool(previousToolRef.current === 'crop' ? 'brush' : previousToolRef.current);
      return;
    }

    docHistory.push(HISTORY_KINDS.crop, 'document');

    const croppedBaseCanvas = cropCanvasRegion(baseImage.source, cx, cy, cw, ch);
    const nextBase: ImageAsset = {
      id: `base-crop-${Date.now()}`,
      name: baseImage.name,
      width: cw,
      height: ch,
      source: croppedBaseCanvas,
      thumbnailUrl: croppedBaseCanvas.toDataURL('image/jpeg', 0.8),
    };

    maskCanvasesRef.current.forEach((mc, id) => {
      maskCanvasesRef.current.set(id, cropCanvasRegion(mc, cx, cy, cw, ch, '#000000'));
    });
    maskItemCanvasesRef.current.forEach((ipc, id) => {
      maskItemCanvasesRef.current.set(id, cropCanvasRegion(ipc, cx, cy, cw, ch, '#000000'));
    });
    paintCanvasesRef.current.forEach((pc, id) => {
      paintCanvasesRef.current.set(id, cropCanvasRegion(pc, cx, cy, cw, ch));
    });

    const normCrop: CropRect = { x: cx / oldW, y: cy / oldH, w: cw / oldW, h: ch / oldH };
    const updatedLayers = editorStore.getState().layers.map((l) => {
      const remappedStack = remapMaskStackForCrop(l.maskStack, normCrop);
      let nextTransform = l.transform;
      if (l.kind === 'image' && l.sourceImageId && layerAssets[l.sourceImageId]) {
        const asset = layerAssets[l.sourceImageId];
        const oldFit = Math.min(oldW / asset.width, oldH / asset.height);
        const newFit = Math.min(cw / asset.width, ch / asset.height);
        nextTransform = {
          ...l.transform,
          scale: Number((l.transform.scale * (oldFit / Math.max(newFit, 0.0001))).toFixed(3)),
          offsetX: Number((l.transform.offsetX * (oldW / cw)).toFixed(4)),
          offsetY: Number((l.transform.offsetY * (oldH / ch)).toFixed(4)),
          pivotX: Number((((l.transform.pivotX ?? 0.5) * oldW - cx) / cw).toFixed(4)),
          pivotY: Number((((l.transform.pivotY ?? 0.5) * oldH - cy) / ch).toFixed(4)),
        };
      }
      return { ...l, maskStack: remappedStack, transform: nextTransform };
    });

    setBaseImage(nextBase);
    setLayers(updatedLayers);
    setProjectLoadNonce((n) => n + 1);
    setCropRect({ ...DEFAULT_CROP_RECT });
    setTool(previousToolRef.current === 'crop' ? 'brush' : previousToolRef.current);
    markDirty();
  }, [baseImage, cropRect, layerAssets, docHistory, markDirty]);

  const handleCancelCrop = useCallback(() => {
    setCropRect({ ...DEFAULT_CROP_RECT });
    setTool(previousToolRef.current === 'crop' ? 'brush' : previousToolRef.current);
  }, []);

  const handleCancelBezier = useCallback(() => {
    if (activeLayer && activeBezierItem && !activeBezierItem.closed) {
      pushMaskUndo(activeLayer.id);
      const nextStack = (activeLayer.maskStack ?? []).filter((m) => m.id !== activeBezierItem.id);
      setLayers((prev) =>
        prev.map((l) => (l.id === activeLayer.id ? { ...l, maskStack: nextStack } : l))
      );
      if (activeMaskItemId === activeBezierItem.id) {
        setActiveMaskItemId(nextStack[nextStack.length - 1]?.id ?? null);
      }
      setSelectedBezierNodeId(null);
      rebakeLayerMask(activeLayer.id, nextStack, true);
      markDirty();
      return;
    }
    if (selectedBezierNodeId) {
      setSelectedBezierNodeId(null);
      return;
    }
    setTool(previousToolRef.current === 'bezier' ? 'brush' : previousToolRef.current);
  }, [
    activeLayer,
    activeBezierItem,
    activeMaskItemId,
    selectedBezierNodeId,
    pushMaskUndo,
    rebakeLayerMask,
    markDirty,
  ]);

  const handleSetCropAspect = useCallback(
    (aspect: number | null) => {
      setCropAspect(aspect);
      if (!aspect || aspect <= 0) return;
      const cx = cropRect.x + cropRect.w / 2;
      const cy = cropRect.y + cropRect.h / 2;
      let pxW = cropRect.w * baseImage.width;
      let pxH = pxW / aspect;
      if (pxH > baseImage.height * 0.92) {
        pxH = baseImage.height * 0.84;
        pxW = pxH * aspect;
      }
      if (pxW > baseImage.width * 0.92) {
        pxW = baseImage.width * 0.84;
        pxH = pxW / aspect;
      }
      const nw = Math.max(0.08, Math.min(1, pxW / baseImage.width));
      const nh = Math.max(0.08, Math.min(1, pxH / baseImage.height));
      setCropRect({
        x: Math.max(0, Math.min(1 - nw, cx - nw / 2)),
        y: Math.max(0, Math.min(1 - nh, cy - nh / 2)),
        w: nw,
        h: nh,
      });
    },
    [cropRect, baseImage.width, baseImage.height]
  );

  const handleMoveLayer = useCallback(
    (id: string, dir: 'up' | 'down') => {
      const current = editorStore.getState().layers;
      const idx = current.findIndex((l) => l.id === id);
      if (idx === -1) return;
      const targetIdx = dir === 'up' ? idx + 1 : idx - 1;
      if (targetIdx < 0 || targetIdx >= current.length) return;
      pushLayerListUndo();
      const next = [...current];
      const [item] = next.splice(idx, 1);
      next.splice(targetIdx, 0, item);
      setLayers(next);
      markDirty();
    },
    [pushLayerListUndo, markDirty]
  );

  const handleUpdateLayer = useCallback(
    (id: string, patch: Partial<EffectLayer>) => {
      setLayers((prev) => prev.map((l) => (l.id === id ? { ...l, ...patch } : l)));
      markDirty();
    },
    [markDirty]
  );

  const handleUpdateLayerTransform = useCallback(
    (id: string, patch: Partial<LayerTransform>) => {
      setLayers((prev) =>
        prev.map((l) => (l.id === id ? { ...l, transform: { ...l.transform, ...patch } } : l))
      );
      markDirty();
    },
    [markDirty]
  );

  const handleUpdateEffects = useCallback(
    (patch: Partial<EffectParams>) => {
      if (!activeLayerId) return;
      pushEffectsUndo(activeLayerId, false);
      setLayers((prev) =>
        prev.map((l) =>
          l.id === activeLayerId ? { ...l, effects: { ...l.effects, ...patch } } : l
        )
      );
      markDirty();
    },
    [activeLayerId, pushEffectsUndo, markDirty]
  );

  const handleSampleCanvasColor = useCallback(
    (pt: { x: number; y: number }): string | null => {
      const engine = engineRef.current;
      if (engine) {
        // Sample the composited result (not the screen), so compare split and mask
        // tint/ants never leak into the picked color. Flush any pending composite first.
        schedulerRef.current?.flushSync();
        if (engine.hasComposite()) return engine.sampleCompositeColor(pt.x, pt.y).hex;
      }
      return samplePixelColor(baseImage.source, baseImage.width, baseImage.height, pt.x, pt.y).hex;
    },
    [baseImage]
  );

  const handleEyedropperPick = useCallback(
    (pt: { x: number; y: number }) => {
      if (!eyedropperTarget) return;
      const hex = handleSampleCanvasColor(pt);
      if (!hex) return;
      if (eyedropperTarget.kind === 'solid') {
        handleUpdateSolidColor(eyedropperTarget.layerId, hex);
      } else if (eyedropperTarget.kind === 'pen') {
        setPenColor(hex);
        setPenErase(false);
      } else if (eyedropperTarget.kind === 'halation') {
        handleUpdateEffects({ halationColor: hex });
      }
      recordRecentColor(hex);
      setEyedropperTarget(null);
    },
    [
      eyedropperTarget,
      handleSampleCanvasColor,
      handleUpdateSolidColor,
      handleUpdateEffects,
      recordRecentColor,
    ]
  );

  const handleApplyPreset = useCallback(
    (preset: Preset) => {
      if (!activeLayerId) return;
      pushEffectsUndo(activeLayerId, true);
      setLayers((prev) =>
        prev.map((l) =>
          l.id === activeLayerId
            ? {
                ...l,
                blendMode: preset.blendMode,
                effects: mergePresetEffects(preset.effects),
              }
            : l
        )
      );
      markDirty();
    },
    [activeLayerId, pushEffectsUndo, markDirty]
  );

  const handleSaveCustomPreset = useCallback(
    (name: string) => {
      if (!activeLayer) return;
      const fx = activeLayer.effects;
      const swatch: [string, string, string] =
        fx.gradientMapAmount > 0.1
          ? [fx.colorShadow, fx.colorMid, fx.colorHighlight]
          : [
              fx.invertR ? '#00f5d4' : '#ff2a5f',
              fx.invertG ? '#ff006e' : '#ccff00',
              fx.invertB ? '#ffbe0b' : '#3a86ff',
            ];
      const created: Preset = {
        id: `custom-${Date.now()}`,
        name,
        tagline: `Custom preset (${activeLayer.blendMode})`,
        swatch,
        blendMode: activeLayer.blendMode,
        effects: { ...fx },
        isCustom: true,
      };
      setCustomPresets((prev) => [...prev, created]);
    },
    [activeLayer]
  );

  const handleDeleteCustomPreset = useCallback(
    (id: string) => {
      const target = customPresets.find((p) => p.id === id);
      if (!target) return;
      setConfirmDialog({
        title: 'Delete Custom Preset?',
        message: `Are you sure you want to delete "${target.name}"? This cannot be undone.`,
        confirmLabel: 'Delete Preset',
        onConfirm: () => {
          setCustomPresets((prev) => prev.filter((p) => p.id !== id));
          setConfirmDialog(null);
        },
      });
    },
    [customPresets]
  );

  // Project Save / Autosave / Open / Create / Delete (IndexedDB)

  /**
   * Saves the current document. Reads everything from the store and refs (never a render
   * closure), captures the thumbnail and starts every PNG encode synchronously, so the record is
   * one consistent snapshot. Unchanged canvases reuse their cached Blob. Throws on failure.
   */
  const saveCurrentProject = useCallback(async (): Promise<void> => {
    const s = editorStore.getState();
    const cache = encodeCacheRef.current;
    const { projectId: id, baseImage: base, layers: docLayers, layerAssets: assets } = s;

    // Thumbnail: capture must stay synchronous (the drawing buffer is not preserved).
    let thumbUrl: string | null = null;
    const canvas = canvasRef.current;
    if (canvas && renderForCapture()) {
      thumbUrl = makeThumbnailDataUrl(canvas);
      schedulerRef.current?.invalidatePresent();
    }
    if (!thumbUrl) {
      thumbUrl = base.thumbnailUrl.startsWith('data:')
        ? base.thumbnailUrl
        : makeThumbnailDataUrl(base.source);
    }

    const encode = (key: string, version: number, c: HTMLCanvasElement) =>
      cache.get(key, version, () => canvasToPngBlob(c));
    const maskJobs: Array<[string, Promise<Blob>]> = [];
    const itemJobs: Array<[string, Promise<Blob>]> = [];
    const paintJobs: Array<[string, Promise<Blob>]> = [];
    const assetJobs: Array<[string, Promise<Blob>]> = [];
    for (const layer of docLayers) {
      const mc = maskCanvasesRef.current.get(layer.id);
      const mKey = `mask:${layer.id}`;
      if (mc) maskJobs.push([layer.id, encode(mKey, cache.version(mKey), mc)]);
      for (const item of layer.maskStack ?? []) {
        if (item.kind !== 'paint') continue;
        const ipc = maskItemCanvasesRef.current.get(item.id);
        const iKey = `item:${item.id}`;
        if (ipc) itemJobs.push([item.id, encode(iKey, cache.version(iKey), ipc)]);
      }
      if (layer.kind === 'paint') {
        const pc = paintCanvasesRef.current.get(layer.id);
        const pKey = `paint:${layer.id}`;
        if (pc) paintJobs.push([layer.id, encode(pKey, cache.version(pKey), pc)]);
      }
      if (layer.kind === 'image' && layer.sourceImageId && assets[layer.sourceImageId]) {
        const a = assets[layer.sourceImageId];
        if (!assetJobs.some(([aid]) => aid === a.id)) {
          // Assets never change in place: encoded once per id.
          assetJobs.push([a.id, cache.get(`asset:${a.id}`, 0, () => sourceToPngBlob(a.source))]);
        }
      }
    }
    // The base image never changes in place either (crop makes a new id): encoded once per id.
    const baseJob = cache.get(`base:${base.id}`, 0, () => sourceToPngBlob(base.source));

    // Promise.all over every job, so one failed encode can't leave the others' rejections unhandled.
    const collect = async (jobs: Array<[string, Promise<Blob>]>): Promise<Record<string, Blob>> =>
      Object.fromEntries(await Promise.all(jobs.map(async ([k, p]) => [k, await p] as const)));
    const [masks, maskItemPaints, paints, assetBlobs, baseBlob] = await Promise.all([
      collect(maskJobs),
      collect(itemJobs),
      collect(paintJobs),
      collect(assetJobs),
      baseJob,
    ]);

    const serializedAssets: SavedProjectRecord['assets'] = {};
    for (const [aid, blob] of Object.entries(assetBlobs)) {
      const a = assets[aid];
      serializedAssets[aid] = { name: a.name, width: a.width, height: a.height, dataUrl: blob };
    }

    const record: SavedProjectRecord = {
      id,
      name: s.projectName.trim() || 'Untitled Project',
      updatedAt: Date.now(),
      width: base.width,
      height: base.height,
      thumbnailDataUrl: thumbUrl,
      baseImageDataUrl: baseBlob,
      baseTone: { ...s.baseTone },
      layers: docLayers,
      masks,
      maskItemPaints,
      paints,
      assets: serializedAssets,
    };

    await saveProjectRecord(record); // throws on failure (e.g. QuotaExceededError)
    try {
      // Only if this is still the open document (another project may have opened meanwhile).
      if (editorStore.getState().projectId === id) localStorage.setItem(LAST_PROJECT_KEY, id);
    } catch {
      // ignore
    }
    try {
      setSavedProjects(await listProjectMeta());
    } catch (err) {
      console.error('[projects] could not refresh the project list', err);
    }
  }, [renderForCapture]);
  saveImplRef.current = saveCurrentProject;

  onSaveStatusRef.current = (st: AutosaveStatus) => {
    if (saveFeedbackTimerRef.current) {
      window.clearTimeout(saveFeedbackTimerRef.current);
      saveFeedbackTimerRef.current = null;
    }
    if (st === 'saved') {
      setSaveFeedback(manualSaveRef.current ? 'saved' : 'autosaved');
      saveFeedbackTimerRef.current = window.setTimeout(() => {
        setSaveFeedback('idle');
        saveFeedbackTimerRef.current = null;
      }, 1800);
    } else {
      setSaveFeedback(st); // 'error' stays until the next save starts
    }
  };

  /**
   * Manual save (Save button, Ctrl+S): saves even with nothing dirty. Never rejects. Ignored
   * while a project is loading (the document is about to be replaced).
   */
  const handleSaveProject = useCallback(async () => {
    if (loadingProjectsRef.current > 0) return;
    manualSaveRef.current = true;
    try {
      await autosaveRef.current?.saveNow();
    } finally {
      manualSaveRef.current = false;
    }
  }, []);

  // Window-level backstop: a gesture whose end handler did not run must not block autosave forever.
  useEffect(() => {
    const onUp = () => endGesture();
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
  }, [endGesture]);

  /** Revoke blob thumbnail URLs of the current project's assets, except any object reused by the incoming project. */
  const releaseCurrentAssetUrls = (nextBase: ImageAsset, nextAssets: Record<string, ImageAsset>) => {
    const st = editorStore.getState();
    const keep = new Set<ImageAsset>([nextBase, ...Object.values(nextAssets)]);
    for (const a of [st.baseImage, ...Object.values(st.layerAssets)]) {
      if (!keep.has(a)) releaseAssetUrl(a);
    }
  };

  const resetProjectCanvases = () => {
    maskCanvasesRef.current.clear();
    maskItemCanvasesRef.current.clear();
    paintCanvasesRef.current.clear();
    historyRef.current?.clear();
    // New document: fresh encode cache and a fresh (clean) autosave controller. A save already in
    // flight finishes for the old project; its late encodes are dropped by the cache's clear().
    encodeCacheRef.current.clear();
    autosaveRef.current?.dispose();
    autosaveRef.current = makeAutosave();
    gestureActiveRef.current = false;
    setSampledColor(null);
    setActiveMaskItemId(null);
    setSelectedBezierNodeId(null);
  };

  const handleCreateProjectFromAsset = useCallback((asset: ImageAsset) => {
    openSeqRef.current++; // supersedes any open still loading
    resetProjectCanvases();
    const newProjId = `proj-${Date.now()}`;
    const firstLayerId = makeLayerId();

    const mc = createMaskCanvas(asset.width, asset.height, false);
    maskCanvasesRef.current.set(firstLayerId, mc);

    releaseCurrentAssetUrls(asset, {});
    setProjectId(newProjId);
    setProjectName(asset.name);
    setBaseImage(asset);
    setLayerAssets({});
    setBaseTone({ ...DEFAULT_BASE_TONE });
    setLayers([
      {
        id: firstLayerId,
        name: 'FX Layer 1',
        kind: 'effect',
        visible: true,
        opacity: 1,
        blendMode: 'normal',
        maskEnabled: false,
        invertMask: false,
        maskFeather: 4,
        sourceImageId: null,
        maskStack: [],
        transform: { ...DEFAULT_TRANSFORM },
        effects: { ...DEFAULT_EFFECTS },
      },
    ]);
    setActiveLayerId(firstLayerId);
    setProjectLoadNonce((n) => n + 1);
    setViewMode('editor');
    // A new project is unsaved until its first autosave.
    markDirty();
  }, []);

  const handleCreateProjectFromFile = useCallback(
    async (file: File) => {
      let asset: ImageAsset;
      try {
        asset = await loadFileAsImageAsset(file, 2200);
      } catch (err) {
        console.error('[projects] could not load image file', err);
        showNotice('Could Not Load Image', `"${file.name}" could not be read as an image.`);
        return;
      }
      handleCreateProjectFromAsset(asset);
    },
    [handleCreateProjectFromAsset, showNotice]
  );

  /**
   * Opens a full record (from IndexedDB or an imported JSON). Image refs may be Blobs or data URLs.
   * Everything is decoded into local canvases first; the current document is replaced only after
   * every await succeeded and only if `seq` is still the latest open (openSeqRef). Returns false
   * when superseded. Throws on failure, leaving the current document untouched.
   */
  const openProjectRecord = useCallback(async (record: SavedProjectRecord, seq: number): Promise<boolean> => {
    const createdUrls: string[] = []; // object URLs made here; revoked unless the open commits
    let committed = false;
    loadingProjectsRef.current++;
    try {
      const baseImgEl = await loadImageRef(record.baseImageDataUrl);
      const loadedBase: ImageAsset = {
        id: `base-${record.id}`,
        name: record.name,
        width: record.width,
        height: record.height,
        source: baseImgEl,
        thumbnailUrl: record.thumbnailDataUrl,
      };

      const loadedAssets: Record<string, ImageAsset> = {};
      for (const [assetId, info] of Object.entries(record.assets || {})) {
        const imgEl = await loadImageRef(info.dataUrl);
        let thumbnailUrl: string;
        if (typeof info.dataUrl === 'string') {
          thumbnailUrl = info.dataUrl;
        } else {
          // A Blob gets its own object URL (loadImageRef revokes its temporary one); it is revoked
          // by releaseCurrentAssetUrls on the next project switch.
          thumbnailUrl = URL.createObjectURL(info.dataUrl);
          createdUrls.push(thumbnailUrl);
        }
        loadedAssets[assetId] = {
          id: assetId,
          name: info.name,
          width: info.width,
          height: info.height,
          source: imgEl,
          thumbnailUrl,
        };
      }

      const masks = new Map<string, HTMLCanvasElement>();
      const maskItems = new Map<string, HTMLCanvasElement>();
      const paints = new Map<string, HTMLCanvasElement>();
      const migratedLayers: EffectLayer[] = [];
      for (const layer of record.layers) {
        const mc = createMaskCanvas(record.width, record.height, false);
        const maskRef = record.masks?.[layer.id];
        if (maskRef) {
          const mImg = await loadImageRef(maskRef);
          mc.getContext('2d')!.drawImage(mImg, 0, 0, record.width, record.height);
        }
        masks.set(layer.id, mc);

        let maskStack = layer.maskStack ? cloneMaskStack(layer.maskStack) : undefined;
        if (maskStack) {
          for (const item of maskStack) {
            if (item.kind === 'paint') {
              const ipc = createMaskCanvas(record.width, record.height, false);
              const itemRef = record.maskItemPaints?.[item.id];
              if (itemRef) {
                const pImg = await loadImageRef(itemRef);
                ipc.getContext('2d')!.drawImage(pImg, 0, 0, record.width, record.height);
              }
              maskItems.set(item.id, ipc);
            }
          }
          if (maskStack.length > 0) {
            compositeMaskStack(mc, maskStack, maskItems, baseImgEl);
          }
        } else if (maskRef && !isMaskCanvasEmpty(mc)) {
          const compId = makeMaskComponentId();
          const ipc = copyMaskCanvas(mc);
          maskItems.set(compId, ipc);
          maskStack = [
            {
              id: compId,
              name: 'Painted Mask',
              kind: 'paint',
              op: 'add',
              enabled: true,
              invert: false,
              feather: 0,
              opacity: 1,
            },
          ];
        } else {
          maskStack = [];
        }

        if (layer.kind === 'paint') {
          const pc = createPaintCanvas(record.width, record.height);
          const paintRef = record.paints?.[layer.id];
          if (paintRef) {
            const pImg = await loadImageRef(paintRef);
            pc.getContext('2d')!.drawImage(pImg, 0, 0, record.width, record.height);
          }
          paints.set(layer.id, pc);
        }

        migratedLayers.push({
          ...layer,
          maskStack,
          transform: { ...DEFAULT_TRANSFORM, ...layer.transform },
          effects: { ...DEFAULT_EFFECTS, ...layer.effects },
        });
      }

      // A later open (or a new project) started meanwhile: drop this one.
      if (seq !== openSeqRef.current) return false;

      // Commit (synchronous from here on). Copy into the existing Maps: the history handlers
      // hold these Map objects by identity.
      resetProjectCanvases();
      masks.forEach((c, id) => maskCanvasesRef.current.set(id, c));
      maskItems.forEach((c, id) => maskItemCanvasesRef.current.set(id, c));
      paints.forEach((c, id) => paintCanvasesRef.current.set(id, c));

      // Seed the (just cleared) encode cache with the stored base / asset Blobs so the next save
      // re-uses them.
      const cache = encodeCacheRef.current;
      const base = record.baseImageDataUrl;
      if (base instanceof Blob) void cache.get(`base:${loadedBase.id}`, 0, () => Promise.resolve(base));
      for (const [assetId, info] of Object.entries(record.assets || {})) {
        const ref = info.dataUrl;
        if (ref instanceof Blob) void cache.get(`asset:${assetId}`, 0, () => Promise.resolve(ref));
      }

      releaseCurrentAssetUrls(loadedBase, loadedAssets);
      try {
        localStorage.setItem(LAST_PROJECT_KEY, record.id);
      } catch {
        // ignore
      }
      setProjectId(record.id);
      setProjectName(record.name);
      setBaseImage(loadedBase);
      setLayerAssets(loadedAssets);
      setBaseTone({ ...DEFAULT_BASE_TONE, ...record.baseTone });
      setLayers(migratedLayers);
      const topLayer = migratedLayers.length > 0 ? migratedLayers[migratedLayers.length - 1] : null;
      setActiveLayerId(topLayer?.id ?? null);
      setActiveMaskItemId(topLayer?.maskStack?.[topLayer.maskStack.length - 1]?.id ?? null);
      setProjectLoadNonce((n) => n + 1);
      setViewMode('editor');
      committed = true;
      return true;
    } finally {
      if (!committed) createdUrls.forEach((u) => URL.revokeObjectURL(u));
      loadingProjectsRef.current--;
    }
  }, []);

  /** Dashboard "Open" and auto-restore: the dashboard holds only metadata, so fetch the record. */
  const handleOpenSavedProject = useCallback(
    async (id: string) => {
      const seq = ++openSeqRef.current; // taken at the click, before any await
      loadingProjectsRef.current++;
      try {
        const record = await getProject(id);
        if (seq !== openSeqRef.current) return;
        if (!record) {
          setSavedProjects(await listProjectMeta());
          showNotice('Project Not Found', 'This project no longer exists in browser storage.');
          return;
        }
        await openProjectRecord(record, seq);
      } catch (err) {
        console.error('[projects] could not open project', err);
        if (seq === openSeqRef.current) {
          showNotice(
            'Could Not Open Project',
            'The project could not be opened (its saved data may be damaged or unreadable). Your current project was left unchanged.'
          );
        }
      } finally {
        loadingProjectsRef.current--;
      }
    },
    [openProjectRecord, showNotice]
  );

  // Surface a blocked IndexedDB upgrade (another tab holds the old version open).
  useEffect(() => subscribeDbBlocked(setStorageBlocked), []);

  // Load the project list & auto-restore the last active project on mount
  useEffect(() => {
    listProjectMeta()
      .then((items) => {
        setSavedProjects(items);
        let lastId: string | null = null;
        try {
          lastId = localStorage.getItem(LAST_PROJECT_KEY);
        } catch {
          // ignore
        }
        if (lastId && items.some((p) => p.id === lastId)) return handleOpenSavedProject(lastId);
      })
      .catch((err) => console.error('[projects] could not load saved projects', err));
  }, [handleOpenSavedProject]);

  const handleDeleteProject = useCallback(
    (id: string) => {
      const target = savedProjects.find((p) => p.id === id);
      setConfirmDialog({
        title: 'Delete Project?',
        message: `Are you sure you want to permanently delete "${target?.name || 'this project'}"?`,
        confirmLabel: 'Delete Project',
        onConfirm: async () => {
          setConfirmDialog(null);
          try {
            await deleteProjectRecord(id);
          } catch (err) {
            console.error('[projects] could not delete project', err);
            showNotice('Could Not Delete Project', 'The project could not be deleted from browser storage.');
            return;
          }
          try {
            if (localStorage.getItem(LAST_PROJECT_KEY) === id) {
              localStorage.removeItem(LAST_PROJECT_KEY);
            }
          } catch {
            // ignore
          }
          try {
            setSavedProjects(await listProjectMeta());
          } catch (err) {
            console.error('[projects] could not refresh the project list', err);
          }
        },
      });
    },
    [savedProjects, showNotice]
  );

  /** Portable JSON: every stored Blob becomes a data URL. */
  const handleExportProjectJson = useCallback(
    async (id: string) => {
      try {
        const stored = await getProject(id);
        if (!stored) {
          showNotice('Project Not Found', 'This project no longer exists in browser storage.');
          return;
        }
        const record = await toPortableRecord(stored);
        const blob = new Blob([JSON.stringify(record, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${(record.name || 'chromalab-project').replace(/[^a-z0-9_-]/gi, '_')}.chromalab.json`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      } catch (err) {
        console.error('[projects] could not export project JSON', err);
        showNotice('Export Failed', 'The project could not be exported as JSON.');
      }
    },
    [showNotice]
  );

  const handleImportProjectJson = useCallback(
    async (file: File) => {
      const seq = ++openSeqRef.current; // taken before any await
      loadingProjectsRef.current++;
      let savedId: string | null = null;
      try {
        let parsed: SavedProjectRecord | null = null;
        try {
          parsed = JSON.parse(await file.text()) as SavedProjectRecord;
        } catch (err) {
          console.error('[projects] import: not valid JSON', err);
        }
        if (
          !parsed ||
          typeof parsed !== 'object' ||
          !parsed.baseImageDataUrl ||
          !Array.isArray(parsed.layers)
        ) {
          if (seq === openSeqRef.current) {
            showNotice('Import Failed', `"${file.name}" is not a valid CHROMA//LAB project file.`);
          }
          return;
        }
        // Data-URL strings are valid ImageRefs: stored as-is; the next save converts them to Blobs.
        const imported: SavedProjectRecord = {
          ...parsed,
          id: `proj-${Date.now()}`,
          updatedAt: Date.now(),
        };
        await saveProjectRecord(imported);
        savedId = imported.id;
        setSavedProjects(await listProjectMeta());
        await openProjectRecord(imported, seq);
      } catch (err) {
        console.error('[projects] could not import project JSON', err);
        // Don't leave a record behind that fails to open every time.
        if (savedId) {
          try {
            await deleteProjectRecord(savedId);
            setSavedProjects(await listProjectMeta());
          } catch (cleanupErr) {
            console.error('[projects] could not remove the failed import', cleanupErr);
          }
        }
        if (seq === openSeqRef.current) {
          showNotice(
            'Import Failed',
            `The project in "${file.name}" could not be opened (its image data may be damaged or incomplete). Nothing was imported; your current project was left unchanged.`
          );
        }
      } finally {
        loadingProjectsRef.current--;
      }
    },
    [openProjectRecord, showNotice]
  );

  // Full-resolution PNG export
  const handleExportPng = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas || !renderForCapture()) return;
    const dataUrl = canvas.toDataURL('image/png');
    schedulerRef.current?.invalidatePresent();
    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = `${projectName.replace(/[^a-z0-9_-]/gi, '_') || 'chromalab'}.png`;
    a.click();
  }, [renderForCapture, projectName]);

  // Warn on unload while edits are unsaved (pending autosave, save in flight, or a failed save).
  // Cleanup clears the feedback timer and the autosave timer (the instance stays usable, so a
  // StrictMode re-mount keeps working).
  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (autosaveRef.current?.hasUnsaved()) {
        e.preventDefault();
      }
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload);
      if (saveFeedbackTimerRef.current) {
        window.clearTimeout(saveFeedbackTimerRef.current);
      }
      autosaveRef.current?.dispose();
    };
  }, []);

  // Keyboard shortcuts
  useEffect(() => {
    if (viewMode !== 'editor') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLSelectElement ||
        e.target instanceof HTMLTextAreaElement
      ) {
        return;
      }
      // A modal owns the keyboard (Enter/Space activate its focused button; it handles Escape).
      if (confirmDialog) return;
      if (e.code === 'Space') {
        e.preventDefault();
        setSpaceHeld(true);
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
        return;
      }
      if (e.ctrlKey && !e.metaKey && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        handleRedo();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        handleSaveProject();
        return;
      }
      if (e.key === 'Enter') {
        if (tool === 'crop') {
          e.preventDefault();
          handleApplyCrop();
          return;
        }
        if (tool === 'bezier' && activeBezierItem && !activeBezierItem.closed && activeBezierItem.nodes.length >= 3) {
          e.preventDefault();
          if (activeLayerId) pushMaskUndo(activeLayerId);
          handleStartOrUpdateBezier(activeBezierItem.nodes, true, false);
          return;
        }
      }
      if (e.key === 'Escape') {
        if (eyedropperTarget) {
          e.preventDefault();
          setEyedropperTarget(null);
          return;
        }
        if (tool === 'crop') {
          e.preventDefault();
          handleCancelCrop();
          return;
        }
        if (tool === 'bezier') {
          e.preventDefault();
          handleCancelBezier();
          return;
        }
      }
      if ((e.key === 'Delete' || e.key === 'Backspace') && tool === 'bezier' && selectedBezierNodeId) {
        e.preventDefault();
        handleDeleteSelectedBezierNode();
        return;
      }
      const k = e.key.toLowerCase();
      if (k === 'x') {
        if (tool === 'pen') {
          setPenErase((v) => !v);
        } else {
          handleSelectTool(tool === 'brush' ? 'eraser' : 'brush');
        }
      } else if (k === 'b') handleSelectTool('brush');
      else if (k === 'e') handleSelectTool('eraser');
      else if (k === 's') handleSelectTool('shape');
      else if (k === 'l') handleSelectTool('lasso');
      else if (k === 'n') handleSelectTool('bezier');
      else if (k === 'd') handleSelectTool('gradient');
      else if (k === 'c') handleSelectTool(tool === 'crop' ? previousToolRef.current : 'crop');
      else if (k === 'w') handleSelectTool('wand');
      else if (k === 'p') handleSelectTool('pen');
      else if (k === 'v') handleSelectTool('transform');
      else if (k === 'h') handleSelectTool('pan');
      else if (k === 'm') setShowMaskOverlay((v) => !v);
      else if (k === 'g') setShowMaskOutline((v) => !v);
      else if (k === 'i') handleMaskInvertPixels();
      else if (k === '[') {
        if (tool === 'pen') setPenSize((s) => Math.max(2, s - 4));
        else setBrushSize((s) => Math.max(4, s - 8));
      } else if (k === ']') {
        if (tool === 'pen') setPenSize((s) => Math.min(140, s + 4));
        else setBrushSize((s) => Math.min(220, s + 8));
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') setSpaceHeld(false);
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [
    confirmDialog,
    viewMode,
    tool,
    eyedropperTarget,
    activeLayerId,
    activeBezierItem,
    selectedBezierNodeId,
    handleUndo,
    handleRedo,
    handleMaskInvertPixels,
    handleSaveProject,
    handleSelectTool,
    handleApplyCrop,
    handleCancelCrop,
    handleCancelBezier,
    handleStartOrUpdateBezier,
    handleDeleteSelectedBezierNode,
    pushMaskUndo,
  ]);

  const confirmModalEl = (
    <ConfirmModal
      open={Boolean(confirmDialog)}
      title={confirmDialog?.title ?? ''}
      message={confirmDialog?.message ?? ''}
      confirmLabel={confirmDialog?.confirmLabel}
      cancelLabel={confirmDialog?.cancelLabel}
      defaultFocus={confirmDialog?.defaultFocus}
      variant={confirmDialog?.variant}
      onConfirm={() => confirmDialog?.onConfirm()}
      onCancel={() => setConfirmDialog(null)}
    />
  );

  const storageBannerEl = storageBlocked ? (
    <div className="storage-banner" role="alert">
      <AlertTriangle size={13} />
      Close other CHROMA//LAB tabs to finish updating storage. Saving and the project list are paused
      until then.
    </div>
  ) : null;

  if (viewMode === 'dashboard') {
    return (
      <div className="app-shell">
        {storageBannerEl}
        <ProjectsDashboard
          projects={savedProjects}
          activeProjectId={projectId}
          starterSamples={starterSamples}
          onOpenProject={handleOpenSavedProject}
          onDeleteProject={handleDeleteProject}
          onExportProjectJson={handleExportProjectJson}
          onImportProjectJson={handleImportProjectJson}
          onCreateFromFile={handleCreateProjectFromFile}
          onCreateFromSample={handleCreateProjectFromAsset}
          onCloseDashboard={() => setViewMode('editor')}
        />
        {confirmModalEl}
      </div>
    );
  }

  return (
    <div className="app-shell">
      {storageBannerEl}
      {/* Hidden input for + Add Image (PNG / SVG / Photo) in Layers */}
      <input
        ref={imageLayerUploadInputRef}
        type="file"
        accept="image/png,image/svg+xml,image/*,.svg"
        style={{ display: 'none' }}
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) handleAddImageFileAsLayer(f);
          e.target.value = '';
        }}
      />

      {/* Clean Project-Centric Top Header */}
      <header className="topbar">
        <div className="topbar-group">
          <div className="brand">
            <div className="brand-dots">
              <span className="r" />
              <span className="g" />
              <span className="b" />
            </div>
            CHROMA//LAB
          </div>

          <div className="topbar-divider" />

          <button
            className="btn"
            onClick={async () => {
              const autosave = autosaveRef.current;
              // No save while a project is loading (same guard as handleSaveProject).
              if (autosave?.hasUnsaved() && loadingProjectsRef.current === 0) {
                await autosave.saveNow();
                if (autosave.hasUnsaved()) {
                  // The save failed (e.g. storage quota). Let the user choose: the dashboard is where
                  // they can delete old projects to free space, but opening another project there
                  // discards these edits. Leaving does not mark the document saved.
                  setConfirmDialog({
                    title: 'Save Failed',
                    message:
                      'Your project could not be saved (browser storage may be full). If you leave the editor, the changes since your last save will be lost when you open another project. You can stay and try saving again.',
                    confirmLabel: 'Leave without saving',
                    cancelLabel: 'Stay',
                    defaultFocus: 'cancel', // Enter/Space must not discard edits
                    onConfirm: () => {
                      setConfirmDialog(null);
                      setViewMode('dashboard');
                    },
                  });
                  return;
                }
              }
              setViewMode('dashboard');
            }}
            title="Open Projects Dashboard"
          >
            <FolderKanban size={13} /> Projects
          </button>

          <input
            type="text"
            className="project-name-input"
            value={projectName}
            onChange={(e) => {
              setProjectName(e.target.value);
              markDirty();
            }}
            title="Rename this project"
          />

          <button
            className={`btn ${
              saveFeedback === 'error'
                ? 'active-magenta'
                : saveFeedback === 'saved' || saveFeedback === 'autosaved'
                  ? 'active'
                  : ''
            }`}
            onClick={handleSaveProject}
            title={
              storageBlocked
                ? 'Saving is paused: close other CHROMA//LAB tabs to finish updating storage.'
                : saveFeedback === 'error'
                ? 'The last save failed (for example, browser storage is full). Your edits are not saved yet. Click to retry (Ctrl+S).'
                : 'Save project to Projects Dashboard (Ctrl+S)'
            }
          >
            {saveFeedback === 'error' ? (
              <AlertTriangle size={13} />
            ) : saveFeedback === 'saved' || saveFeedback === 'autosaved' ? (
              <Check size={13} />
            ) : (
              <Save size={13} />
            )}
            {saveFeedback === 'saving'
              ? 'Saving...'
              : saveFeedback === 'error'
                ? 'Save failed'
                : saveFeedback === 'autosaved'
                  ? 'Autosaved'
                  : saveFeedback === 'saved'
                    ? 'Saved'
                    : 'Save'}
          </button>
        </div>

        <div className="topbar-group">
          <button
            className={`btn ${showMaskOutline ? 'active' : ''}`}
            onClick={() => setShowMaskOutline((v) => !v)}
            title="Show/Hide soft dotted mask boundary outline (G)"
          >
            <Scan size={13} /> Outline
          </button>

          <button
            className={`btn ${showMaskOverlay ? 'active-magenta' : ''}`}
            onClick={() => setShowMaskOverlay((v) => !v)}
            title="Show/Hide mask tint overlay (M)"
          >
            <Eye size={13} /> Mask Tint
          </button>

          <button
            className={`btn ${compareEnabled ? 'active' : ''}`}
            onClick={() => setCompareEnabled((v) => !v)}
            title="Before / After split comparison"
          >
            <SplitSquareHorizontal size={13} /> Compare
          </button>

          <button
            className={`btn ${tool === 'crop' ? 'active' : ''}`}
            onClick={() => handleSelectTool(tool === 'crop' ? previousToolRef.current : 'crop')}
            title="Crop Document (C)"
          >
            <Crop size={13} /> Crop
          </button>

          <div className="topbar-divider" />

          <button
            className="btn icon-only"
            onClick={() => setZoom((z) => Math.max(0.15, Number((z / 1.2).toFixed(3))))}
            title="Zoom Out"
          >
            <ZoomOut size={13} />
          </button>
          <button className="btn" onClick={() => fitToViewport()} title="Fit to Viewport">
            <Maximize2 size={12} /> {Math.round(zoom * 100)}%
          </button>
          <button
            className="btn icon-only"
            onClick={() => setZoom((z) => Math.min(6, Number((z * 1.2).toFixed(3))))}
            title="Zoom In"
          >
            <ZoomIn size={13} />
          </button>

          <div className="topbar-divider" />

          <button className="btn primary" onClick={handleExportPng}>
            <Download size={13} /> Export PNG
          </button>
        </div>
      </header>

      {/* 3-Column Studio Workspace */}
      <main className="workspace">
        <LeftPanel
          tool={tool}
          setTool={handleSelectTool}
          shapeKind={shapeKind}
          setShapeKind={setShapeKind}
          shapeOp={shapeOp}
          setShapeOp={setShapeOp}
          gradientDrawType={gradientDrawType}
          setGradientDrawType={setGradientDrawType}
          gradientOp={gradientOp}
          setGradientOp={setGradientOp}
          bezierOp={bezierOp}
          setBezierOp={setBezierOp}
          activeGradient={activeGradientItem}
          activeBezier={activeBezierItem}
          selectedBezierNodeId={selectedBezierNodeId}
          onCreateBezierPreset={(preset) => handleAddMaskComponent('bezier', preset)}
          onStartNewBezier={() => handleAddMaskComponent('bezier')}
          onCloseBezierPath={() => {
            if (activeLayerId && activeBezierItem && activeBezierItem.nodes.length >= 3) {
              pushMaskUndo(activeLayerId);
              handleStartOrUpdateBezier(activeBezierItem.nodes, true, false);
            }
          }}
          onToggleBezierSmooth={handleToggleSelectedBezierSmooth}
          onDeleteBezierNode={handleDeleteSelectedBezierNode}
          onCancelBezier={handleCancelBezier}
          recentColors={recentColors}
          onCommitRecentColor={recordRecentColor}
          eyedropperTarget={eyedropperTarget}
          setEyedropperTarget={setEyedropperTarget}
          cropRect={cropRect}
          imageWidth={baseImage.width}
          imageHeight={baseImage.height}
          cropAspect={cropAspect}
          setCropAspect={handleSetCropAspect}
          onApplyCrop={handleApplyCrop}
          onCancelCrop={handleCancelCrop}
          brushSize={brushSize}
          setBrushSize={setBrushSize}
          brushHardness={brushHardness}
          setBrushHardness={setBrushHardness}
          penColor={penColor}
          setPenColor={setPenColor}
          penSize={penSize}
          setPenSize={setPenSize}
          penOpacity={penOpacity}
          setPenOpacity={setPenOpacity}
          penHardness={penHardness}
          setPenHardness={setPenHardness}
          penErase={penErase}
          setPenErase={setPenErase}
          onClearPaintLayer={handleClearPaintLayer}
          colorRangeTolerance={colorRangeTolerance}
          setColorRangeTolerance={setColorRangeTolerance}
          colorRangeMode={colorRangeMode}
          setColorRangeMode={setColorRangeMode}
          sampledColorHex={sampledColor?.hex ?? null}
          onReapplyColorRange={handleReapplyColorRange}
          onIsolateObject={handleIsolateObject}
          aiRefining={aiRefining}
          aiStatus={aiStatus}
          basePhotoName={baseImage.name}
          layers={layers}
          activeLayerId={activeLayerId}
          setActiveLayerId={(id) => {
            setActiveLayerId(id);
            const nextLayer = id ? layers.find((l) => l.id === id) : undefined;
            const lastItem = nextLayer?.maskStack?.[nextLayer.maskStack.length - 1];
            setActiveMaskItemId(lastItem?.id ?? null);
            setSelectedBezierNodeId(null);
          }}
          onAddLayer={handleAddLayer}
          onAddSolidLayer={() => handleAddSolidLayer('#ff006e')}
          onAddImageLayer={() => imageLayerUploadInputRef.current?.click()}
          onDuplicateLayer={handleDuplicateLayer}
          onDeleteLayer={handleDeleteLayer}
          onMoveLayer={handleMoveLayer}
          onUpdateLayer={handleUpdateLayer}
          onTransformStart={() => {
            if (activeLayerId) pushTransformUndo(activeLayerId);
          }}
          onUpdateLayerTransform={handleUpdateLayerTransform}
          activeMaskItemId={activeMaskItem?.id ?? null}
          setActiveMaskItemId={setActiveMaskItemId}
          onAddMaskComponent={handleAddMaskComponent}
          onUpdateMaskComponent={handleUpdateMaskComponent}
          onDeleteMaskComponent={handleDeleteMaskComponent}
          onMoveMaskComponent={handleMoveMaskComponent}
          onMaskFill={handleMaskFill}
          onMaskInvertPixels={handleMaskInvertPixels}
          onMaskAutoLuma={handleMaskAutoLuma}
          onCopyMask={handleCopyMask}
          onPasteMask={handlePasteMask}
          hasCopiedMask={hasCopiedMask}
          onUndo={handleUndo}
          canUndo={canUndo}
          onRedo={handleRedo}
          canRedo={canRedo}
        />

        <CanvasStage
          canvasRef={canvasRef}
          imageWidth={baseImage.width}
          imageHeight={baseImage.height}
          zoom={zoom}
          setZoom={setZoom}
          pan={pan}
          setPan={setPan}
          tool={tool}
          shapeKind={shapeKind}
          shapeOp={shapeOp}
          gradientOp={gradientOp}
          bezierOp={bezierOp}
          brushSize={brushSize}
          penSize={penSize}
          penColor={penColor}
          penErase={penErase}
          compareEnabled={compareEnabled}
          splitX={splitX}
          setSplitX={setSplitX}
          spaceHeld={spaceHeld}
          eyedropperActive={Boolean(eyedropperTarget)}
          onSampleLiveColor={handleSampleCanvasColor}
          onEyedropperPick={handleEyedropperPick}
          onCancelEyedropper={() => setEyedropperTarget(null)}
          onCancelBezier={handleCancelBezier}
          cropRect={cropRect}
          cropAspect={cropAspect}
          onChangeCropRect={setCropRect}
          onApplyCrop={handleApplyCrop}
          onCancelCrop={handleCancelCrop}
          activeGradient={activeGradientItem}
          onGradientDragStart={() => {
            if (activeLayerId) pushMaskUndo(activeLayerId);
          }}
          onGradientUpdate={(patch) => {
            if (activeGradientItem) {
              handleUpdateMaskComponent(activeGradientItem.id, patch, false);
            }
          }}
          onCreateGradient={handleCreateGradient}
          activeBezier={activeBezierItem}
          selectedBezierNodeId={selectedBezierNodeId}
          setSelectedBezierNodeId={setSelectedBezierNodeId}
          onBezierMutateStart={() => {
            if (activeLayerId) pushMaskUndo(activeLayerId);
          }}
          onBezierUpdate={(nodes, closed, createIfMissing) =>
            handleStartOrUpdateBezier(nodes, closed, createIfMissing)
          }
          activeTransform={activeLayer?.transform ?? null}
          activeLayerSourceSize={
            activeLayer?.kind === 'image' && activeLayer.sourceImageId && layerAssets[activeLayer.sourceImageId]
              ? {
                  width: layerAssets[activeLayer.sourceImageId].width,
                  height: layerAssets[activeLayer.sourceImageId].height,
                }
              : null
          }
          onTransformStart={() => {
            beginGesture();
            if (activeLayerId) pushTransformUndo(activeLayerId);
          }}
          onTransformEnd={endGesture}
          onUpdateTransform={(patch) => {
            if (activeLayerId) handleUpdateLayerTransform(activeLayerId, patch);
          }}
          onStrokeStart={handleStrokeStart}
          onStrokeMove={handleStrokeMove}
          onStrokeEnd={() => {
            activeStrokePaintRef.current = null;
            endGesture();
          }}
          onPenStart={handlePenStart}
          onPenMove={handlePenMove}
          onPenEnd={() => {
            activePenLayerIdRef.current = null;
            endGesture();
          }}
          onShapeComplete={handleShapeComplete}
          onColorRangePick={handleColorRangePick}
          onDropFiles={(files) => {
            if (files[0]) handleAddImageFileAsLayer(files[0]);
          }}
          showEmptyMaskBanner={Boolean(
            activeLayer &&
              activeLayer.maskEnabled &&
              !activeLayer.invertMask &&
              activeMaskEmpty
          )}
          onApplyToWholeImage={() => {
            if (activeLayer) {
              handleUpdateLayer(activeLayer.id, { maskEnabled: false, invertMask: false });
            }
          }}
        />

        <RightPanel
          layer={activeLayer}
          baseTone={baseTone}
          onUpdateBaseTone={(patch) => {
            setBaseTone((prev) => ({ ...prev, ...patch }));
            markDirty();
          }}
          presets={allPresets}
          recentColors={recentColors}
          onCommitRecentColor={recordRecentColor}
          eyedropperTarget={eyedropperTarget}
          setEyedropperTarget={setEyedropperTarget}
          onUpdateEffects={handleUpdateEffects}
          onUpdateSolidColor={handleUpdateSolidColor}
          onApplyPreset={handleApplyPreset}
          onSaveCustomPreset={handleSaveCustomPreset}
          onDeleteCustomPreset={handleDeleteCustomPreset}
        />
      </main>
      {confirmModalEl}
    </div>
  );
};

export default App;
