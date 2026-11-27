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
} from 'lucide-react';
import {
  BaseToneParams,
  BlendMode,
  DEFAULT_BASE_TONE,
  DEFAULT_EFFECTS,
  DEFAULT_TRANSFORM,
  EffectLayer,
  EffectParams,
  ImageAsset,
  LayerTransform,
  MaskTool,
  Preset,
  SavedProjectRecord,
  ShapeKind,
} from './types';
import { PRESETS, mergePresetEffects } from './presets';
import { createSampleImages } from './sampleImages';
import { ChromaWebGLEngine } from './engine/webglEngine';
import {
  applyColorRangeMask,
  clearPaintCanvas,
  copyMaskCanvas,
  createMaskCanvas,
  createPaintCanvas,
  fillMaskCanvas,
  generateLuminanceMask,
  invertMaskCanvas,
  isMaskCanvasEmpty,
  paintBrushDab,
  paintBrushSegment,
  paintColorPenDab,
  paintColorPenSegment,
  paintDemoSpotlightMask,
  paintLassoMask,
  paintShapeMask,
  pasteMaskCanvas,
  resizeMaskCanvas,
  samplePixelColor,
} from './engine/maskUtils';
import {
  deleteProjectRecord,
  listProjects,
  loadDataUrlAsImage,
  saveProjectRecord,
  sourceToDataUrl,
} from './storage/projectStore';
import { isolateObjectInPreselection } from './engine/aiRefine';
import { CanvasStage } from './components/CanvasStage';
import { LeftPanel } from './components/LeftPanel';
import { RightPanel } from './components/RightPanel';
import { ProjectsDashboard } from './components/ProjectsDashboard';
import { ConfirmModal } from './components/ConfirmModal';

const CUSTOM_PRESETS_KEY = 'chromalab.customPresets.v1';
const LAST_PROJECT_KEY = 'chromalab.lastProjectId.v1';

type UndoEntry =
  | { kind: 'mask'; data: ImageData }
  | { kind: 'paint'; data: ImageData }
  | { kind: 'transform'; data: LayerTransform }
  | { kind: 'effects'; effects: EffectParams; blendMode: BlendMode };

interface ConfirmDialogState {
  title: string;
  message: string;
  confirmLabel: string;
  onConfirm: () => void;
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
  const starterSamples = useMemo(() => createSampleImages(), []);

  // View & Project State
  const [viewMode, setViewMode] = useState<'editor' | 'dashboard'>('editor');
  const [savedProjects, setSavedProjects] = useState<SavedProjectRecord[]>([]);
  const [projectId, setProjectId] = useState<string>(() => `proj-${Date.now()}`);
  const [projectName, setProjectName] = useState<string>(starterSamples[0].name);
  const [saveFeedback, setSaveFeedback] = useState<'idle' | 'saving' | 'saved' | 'autosaved'>('idle');
  const [dirtyTick, setDirtyTick] = useState(0);
  const [projectLoadNonce, setProjectLoadNonce] = useState(0);
  const [confirmDialog, setConfirmDialog] = useState<ConfirmDialogState | null>(null);

  // Current Project's Base Image & Secondary Assets (PNG / SVG)
  const [baseImage, setBaseImage] = useState<ImageAsset>(starterSamples[0]);
  const [layerAssets, setLayerAssets] = useState<Record<string, ImageAsset>>({});
  const [baseTone, setBaseTone] = useState<BaseToneParams>({ ...DEFAULT_BASE_TONE });

  const [customPresets, setCustomPresets] = useState<Preset[]>(() => loadStoredCustomPresets());
  const allPresets = useMemo(() => [...PRESETS, ...customPresets], [customPresets]);

  const [layers, setLayers] = useState<EffectLayer[]>(() => [
    {
      id: 'layer-1',
      name: 'Aerochrome Negative',
      kind: 'effect',
      visible: true,
      opacity: 1,
      blendMode: 'normal',
      maskEnabled: true,
      invertMask: false,
      maskFeather: 4,
      sourceImageId: null,
      transform: { ...DEFAULT_TRANSFORM },
      effects: mergePresetEffects(PRESETS[0].effects),
    },
  ]);
  // null means Base Photo is selected for Base Tone & Vibrance adjustments
  const [activeLayerId, setActiveLayerId] = useState<string | null>('layer-1');

  // Tool & Viewport State
  const [tool, setTool] = useState<MaskTool>('brush');
  const [shapeKind, setShapeKind] = useState<ShapeKind>('rect');
  const [shapeSubtract, setShapeSubtract] = useState(false);
  const [brushSize, setBrushSize] = useState(54);
  const [brushHardness, setBrushHardness] = useState(0.55);

  // Color Pen tool state
  const [penColor, setPenColor] = useState('#ff006e');
  const [penSize, setPenSize] = useState(18);
  const [penOpacity, setPenOpacity] = useState(1);
  const [penHardness, setPenHardness] = useState(0.8);
  const [penErase, setPenErase] = useState(false);

  // Color Range (Magic Wand) state
  const [colorRangeTolerance, setColorRangeTolerance] = useState(0.24);
  const [colorRangeMode, setColorRangeMode] = useState<'replace' | 'add' | 'subtract'>('replace');
  const [sampledColor, setSampledColor] = useState<{
    r: number;
    g: number;
    b: number;
    hex: string;
  } | null>(null);

  const [showMaskOverlay, setShowMaskOverlay] = useState(false);
  const [showMaskOutline, setShowMaskOutline] = useState(true); // Soft dotted mask outline ON by default!
  const [compareEnabled, setCompareEnabled] = useState(false);
  const [splitX, setSplitX] = useState(0.5);
  const [zoom, setZoom] = useState(0.62);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [spaceHeld, setSpaceHeld] = useState(false);
  const [undoDepth, setUndoDepth] = useState(0);
  const [hasCopiedMask, setHasCopiedMask] = useState(false);
  const [activeMaskEmpty, setActiveMaskEmpty] = useState(false);

  // Local In-Browser AI Mask Refinement state
  const [aiRefining, setAiRefining] = useState(false);
  const [aiStatus, setAiStatus] = useState<{ type: 'ok' | 'error'; text: string } | null>(null);

  // Refs for WebGL engine, mask canvases, paint canvases, clipboard, and unified undo
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const engineRef = useRef<ChromaWebGLEngine | null>(null);
  const maskCanvasesRef = useRef<Map<string, HTMLCanvasElement>>(new Map());
  const paintCanvasesRef = useRef<Map<string, HTMLCanvasElement>>(new Map());
  const activePenLayerIdRef = useRef<string | null>(null);
  const undoStackRef = useRef<Map<string, UndoEntry[]>>(new Map());
  const lastEffectUndoTsRef = useRef<number>(0);
  const layersRef = useRef<EffectLayer[]>(layers);
  layersRef.current = layers;
  const hasUserEditedRef = useRef(false);
  const saveFeedbackTimerRef = useRef<number | null>(null);
  const copiedMaskRef = useRef<HTMLCanvasElement | null>(null);
  const imageLayerUploadInputRef = useRef<HTMLInputElement>(null);

  const markDirty = useCallback(() => {
    hasUserEditedRef.current = true;
    setDirtyTick((t) => t + 1);
  }, []);

  const activeLayer = useMemo(
    () => (activeLayerId ? layers.find((l) => l.id === activeLayerId) : undefined),
    [layers, activeLayerId]
  );

  // Persist custom presets to localStorage
  useEffect(() => {
    try {
      localStorage.setItem(CUSTOM_PRESETS_KEY, JSON.stringify(customPresets));
    } catch {
      // ignore storage errors
    }
  }, [customPresets]);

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

  const renderFrame = useCallback(
    (forExport = false, animTime = 0) => {
      const engine = engineRef.current;
      if (!engine || !baseImage) return;
      engine.render({
        baseImageId: baseImage.id,
        baseTone,
        layers,
        activeLayerId,
        showMaskOverlay,
        showMaskOutline,
        compareEnabled,
        splitX,
        zoom,
        time: animTime,
        forExport,
      });
    },
    [
      baseImage,
      baseTone,
      layers,
      activeLayerId,
      showMaskOverlay,
      showMaskOutline,
      compareEnabled,
      splitX,
      zoom,
    ]
  );

  // Initialize / re-initialize WebGL2 engine whenever editor view mounts
  useEffect(() => {
    if (viewMode !== 'editor') return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const engine = new ChromaWebGLEngine(canvas);
    engineRef.current = engine;

    engine.resize(baseImage.width, baseImage.height);
    engine.uploadImage(baseImage.id, baseImage.source);

    // Upload all secondary PNG/SVG assets
    Object.values(layerAssets).forEach((asset) => {
      engine.uploadImage(asset.id, asset.source);
    });

    // Upload masks & paint canvases for all current layers
    for (const layer of layers) {
      const mc = ensureMaskCanvas(
        layer.id,
        baseImage.width,
        baseImage.height,
        layer.id === 'layer-1' && !maskCanvasesRef.current.has('layer-1')
      );
      engine.uploadMask(layer.id, mc);

      if (layer.kind === 'paint') {
        const pc = ensurePaintCanvas(layer.id, baseImage.width, baseImage.height);
        engine.uploadImage(layer.id, pc);
      }
    }

    engine.render({
      baseImageId: baseImage.id,
      baseTone,
      layers,
      activeLayerId,
      showMaskOverlay,
      showMaskOutline,
      compareEnabled,
      splitX,
      forExport: false,
    });

    return () => {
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

  // Sync base image to WebGL when switching/loading a project
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine || viewMode !== 'editor') return;
    engine.resize(baseImage.width, baseImage.height);
    engine.uploadImage(baseImage.id, baseImage.source);
    for (const layer of layers) {
      const mc = ensureMaskCanvas(layer.id, baseImage.width, baseImage.height);
      engine.uploadMask(layer.id, mc);
      if (layer.kind === 'paint') {
        const pc = ensurePaintCanvas(layer.id, baseImage.width, baseImage.height);
        engine.uploadImage(layer.id, pc);
      }
    }
    fitToViewport(baseImage.width, baseImage.height);
  }, [baseImage.id, baseImage.width, baseImage.height, viewMode, projectLoadNonce]);

  // Keep uploaded PNG/SVG assets synced to WebGL textures
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine || viewMode !== 'editor') return;
    Object.values(layerAssets).forEach((asset) => {
      engine.uploadImage(asset.id, asset.source);
    });
    renderFrame(false);
  }, [layerAssets, viewMode]);

  useEffect(() => {
    if (viewMode !== 'editor') return;
    renderFrame(false, 0);

    // Subtle marching-ants animation only when an active non-empty mask outline is visible
    const shouldAnimate =
      showMaskOutline && Boolean(activeLayer?.maskEnabled) && (!activeMaskEmpty || Boolean(activeLayer?.invertMask));
    if (!shouldAnimate) return;

    let rafId = 0;
    const start = performance.now();
    const tick = (now: number) => {
      renderFrame(false, (now - start) / 1000);
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [renderFrame, viewMode, showMaskOutline, activeLayer?.maskEnabled, activeLayer?.invertMask, activeMaskEmpty]);

  const computeUndoDepth = useCallback((layerId: string | null) => {
    if (!layerId) return 0;
    return undoStackRef.current.get(layerId)?.length ?? 0;
  }, []);

  useEffect(() => {
    setUndoDepth(computeUndoDepth(activeLayerId));
    if (activeLayerId) {
      const mc = maskCanvasesRef.current.get(activeLayerId);
      setActiveMaskEmpty(mc ? isMaskCanvasEmpty(mc) : true);
    } else {
      setActiveMaskEmpty(false);
    }
  }, [activeLayerId, computeUndoDepth]);

  const pushUndoEntry = useCallback(
    (layerId: string, entry: UndoEntry) => {
      const stack = undoStackRef.current.get(layerId) ?? [];
      stack.push(entry);
      if (stack.length > 30) stack.shift();
      undoStackRef.current.set(layerId, stack);
      setUndoDepth(stack.length);
    },
    []
  );

  const pushMaskUndo = useCallback(
    (layerId: string) => {
      const mc = maskCanvasesRef.current.get(layerId);
      if (!mc) return;
      const snap = mc.getContext('2d')!.getImageData(0, 0, mc.width, mc.height);
      pushUndoEntry(layerId, { kind: 'mask', data: snap });
    },
    [pushUndoEntry]
  );

  const pushPaintUndo = useCallback(
    (layerId: string) => {
      const pc = paintCanvasesRef.current.get(layerId);
      if (!pc) return;
      const snap = pc.getContext('2d')!.getImageData(0, 0, pc.width, pc.height);
      pushUndoEntry(layerId, { kind: 'paint', data: snap });
    },
    [pushUndoEntry]
  );

  const pushTransformUndo = useCallback(
    (layerId: string) => {
      const target = layersRef.current.find((l) => l.id === layerId);
      if (!target) return;
      pushUndoEntry(layerId, { kind: 'transform', data: { ...target.transform } });
    },
    [pushUndoEntry]
  );

  const pushEffectsUndo = useCallback(
    (layerId: string, force = false) => {
      const now = Date.now();
      if (!force && now - lastEffectUndoTsRef.current < 700) {
        return;
      }
      const target = layersRef.current.find((l) => l.id === layerId);
      if (!target) return;
      lastEffectUndoTsRef.current = now;
      pushUndoEntry(layerId, {
        kind: 'effects',
        effects: { ...target.effects },
        blendMode: target.blendMode,
      });
    },
    [pushUndoEntry]
  );

  const handleUndo = useCallback(() => {
    if (!activeLayerId) return;
    const stack = undoStackRef.current.get(activeLayerId);
    if (!stack || stack.length === 0) return;

    const entry = stack.pop()!;
    setUndoDepth(stack.length);

    if (entry.kind === 'mask') {
      const mc = maskCanvasesRef.current.get(activeLayerId);
      if (mc) {
        mc.getContext('2d')!.putImageData(entry.data, 0, 0);
        engineRef.current?.uploadMask(activeLayerId, mc);
        setActiveMaskEmpty(isMaskCanvasEmpty(mc));
        renderFrame(false);
      }
    } else if (entry.kind === 'paint') {
      const pc = paintCanvasesRef.current.get(activeLayerId);
      if (pc) {
        pc.getContext('2d')!.putImageData(entry.data, 0, 0);
        engineRef.current?.uploadImage(activeLayerId, pc);
        renderFrame(false);
      }
    } else if (entry.kind === 'transform') {
      setLayers((prev) =>
        prev.map((l) =>
          l.id === activeLayerId ? { ...l, transform: { ...entry.data } } : l
        )
      );
    } else if (entry.kind === 'effects') {
      setLayers((prev) =>
        prev.map((l) =>
          l.id === activeLayerId
            ? { ...l, effects: { ...entry.effects }, blendMode: entry.blendMode }
            : l
        )
      );
    }
    markDirty();
  }, [activeLayerId, renderFrame, markDirty]);

  const syncMaskToGpu = useCallback(
    (layerId: string) => {
      const mc = maskCanvasesRef.current.get(layerId);
      if (!mc) return;
      engineRef.current?.uploadMask(layerId, mc);
      if (layerId === activeLayerId) {
        setActiveMaskEmpty(isMaskCanvasEmpty(mc));
      }
      markDirty();
      renderFrame(false);
    },
    [renderFrame, activeLayerId, markDirty]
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

  // Mask Brush / Eraser handlers
  const handleStrokeStart = useCallback(
    (pt: { x: number; y: number }) => {
      const target = getTargetMaskLayer();
      if (!target) return;
      const mc = ensureMaskCanvas(target.id, baseImage.width, baseImage.height);
      pushMaskUndo(target.id);
      if (!target.maskEnabled) {
        setLayers((prev) =>
          prev.map((l) => (l.id === target.id ? { ...l, maskEnabled: true } : l))
        );
      }
      paintBrushDab(mc, pt.x, pt.y, brushSize, brushHardness, tool === 'eraser');
      syncMaskToGpu(target.id);
    },
    [getTargetMaskLayer, baseImage.width, baseImage.height, brushSize, brushHardness, tool, ensureMaskCanvas, pushMaskUndo, syncMaskToGpu]
  );

  const handleStrokeMove = useCallback(
    (from: { x: number; y: number }, to: { x: number; y: number }) => {
      const id = activeLayerId ?? layers[layers.length - 1]?.id;
      if (!id) return;
      const mc = maskCanvasesRef.current.get(id);
      if (!mc) return;
      paintBrushSegment(mc, from.x, from.y, to.x, to.y, brushSize, brushHardness, tool === 'eraser');
      syncMaskToGpu(id);
    },
    [activeLayerId, layers, brushSize, brushHardness, tool, syncMaskToGpu]
  );

  // Color Pen Drawing handlers (auto-creates a new Paint Layer if active layer isn't 'paint')
  const handlePenStart = useCallback(
    (pt: { x: number; y: number }) => {
      let targetId: string;
      if (activeLayer && activeLayer.kind === 'paint') {
        targetId = activeLayer.id;
      } else {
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
      renderFrame(false);
    },
    [
      activeLayer,
      layers.length,
      baseImage.width,
      baseImage.height,
      ensurePaintCanvas,
      pushPaintUndo,
      penSize,
      penColor,
      penOpacity,
      penHardness,
      penErase,
      markDirty,
      renderFrame,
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
      renderFrame(false);
    },
    [penSize, penColor, penOpacity, penHardness, penErase, markDirty, renderFrame]
  );

  const handleClearPaintLayer = useCallback(() => {
    if (!activeLayer || activeLayer.kind !== 'paint') return;
    const pc = paintCanvasesRef.current.get(activeLayer.id);
    if (!pc) return;
    pushPaintUndo(activeLayer.id);
    clearPaintCanvas(pc);
    engineRef.current?.uploadImage(activeLayer.id, pc);
    markDirty();
    renderFrame(false);
  }, [activeLayer, pushPaintUndo, markDirty, renderFrame]);

  // Shape / Lasso completion
  const handleShapeComplete = useCallback(
    (
      mode: 'shape' | 'lasso',
      start: { x: number; y: number },
      end: { x: number; y: number },
      lassoPts: Array<{ x: number; y: number }>
    ) => {
      const target = getTargetMaskLayer();
      if (!target) return;
      const mc = ensureMaskCanvas(target.id, baseImage.width, baseImage.height);
      pushMaskUndo(target.id);
      if (!target.maskEnabled) {
        setLayers((prev) =>
          prev.map((l) => (l.id === target.id ? { ...l, maskEnabled: true } : l))
        );
      }
      if (mode === 'shape') {
        paintShapeMask(mc, shapeKind, start.x, start.y, end.x, end.y, shapeSubtract);
      } else {
        paintLassoMask(mc, lassoPts, shapeSubtract);
      }
      syncMaskToGpu(target.id);
    },
    [getTargetMaskLayer, baseImage.width, baseImage.height, shapeKind, shapeSubtract, ensureMaskCanvas, pushMaskUndo, syncMaskToGpu]
  );

  // Color Range (Magic Wand) pick & reapply
  const handleColorRangePick = useCallback(
    (pt: { x: number; y: number }) => {
      const target = getTargetMaskLayer();
      if (!target) return;
      const sampleSrc =
        (target.sourceImageId && layerAssets[target.sourceImageId]?.source) || baseImage.source;
      const picked = samplePixelColor(sampleSrc, baseImage.width, baseImage.height, pt.x, pt.y);
      setSampledColor(picked);

      const mc = ensureMaskCanvas(target.id, baseImage.width, baseImage.height);
      pushMaskUndo(target.id);
      applyColorRangeMask(mc, sampleSrc, picked, colorRangeTolerance, colorRangeMode);
      setLayers((prev) =>
        prev.map((l) => (l.id === target.id ? { ...l, maskEnabled: true } : l))
      );
      syncMaskToGpu(target.id);
    },
    [
      getTargetMaskLayer,
      layerAssets,
      baseImage,
      colorRangeTolerance,
      colorRangeMode,
      ensureMaskCanvas,
      pushMaskUndo,
      syncMaskToGpu,
    ]
  );

  const handleReapplyColorRange = useCallback(() => {
    const target = getTargetMaskLayer();
    if (!target || !sampledColor) return;
    const sampleSrc =
      (target.sourceImageId && layerAssets[target.sourceImageId]?.source) || baseImage.source;
    const mc = ensureMaskCanvas(target.id, baseImage.width, baseImage.height);
    pushMaskUndo(target.id);
    applyColorRangeMask(mc, sampleSrc, sampledColor, colorRangeTolerance, colorRangeMode);
    setLayers((prev) =>
      prev.map((l) => (l.id === target.id ? { ...l, maskEnabled: true } : l))
    );
    syncMaskToGpu(target.id);
  }, [
    getTargetMaskLayer,
    sampledColor,
    layerAssets,
    baseImage,
    colorRangeTolerance,
    colorRangeMode,
    ensureMaskCanvas,
    pushMaskUndo,
    syncMaskToGpu,
  ]);

  // Mask quick operations + Copy / Paste Mask
  const handleMaskFill = useCallback(
    (val: 'white' | 'black') => {
      if (!activeLayer) return;
      const mc = ensureMaskCanvas(activeLayer.id, baseImage.width, baseImage.height);
      pushMaskUndo(activeLayer.id);
      fillMaskCanvas(mc, val);
      syncMaskToGpu(activeLayer.id);
    },
    [activeLayer, baseImage.width, baseImage.height, ensureMaskCanvas, pushMaskUndo, syncMaskToGpu]
  );

  const handleMaskInvertPixels = useCallback(() => {
    if (!activeLayer) return;
    const mc = ensureMaskCanvas(activeLayer.id, baseImage.width, baseImage.height);
    pushMaskUndo(activeLayer.id);
    invertMaskCanvas(mc);
    syncMaskToGpu(activeLayer.id);
  }, [activeLayer, baseImage.width, baseImage.height, ensureMaskCanvas, pushMaskUndo, syncMaskToGpu]);

  const handleMaskAutoLuma = useCallback(
    (mode: 'highlights' | 'midtones' | 'shadows') => {
      if (!activeLayer) return;
      const mc = ensureMaskCanvas(activeLayer.id, baseImage.width, baseImage.height);
      pushMaskUndo(activeLayer.id);
      generateLuminanceMask(mc, baseImage.source, mode, 0.5);
      setLayers((prev) =>
        prev.map((l) => (l.id === activeLayer.id ? { ...l, maskEnabled: true } : l))
      );
      syncMaskToGpu(activeLayer.id);
    },
    [activeLayer, baseImage, ensureMaskCanvas, pushMaskUndo, syncMaskToGpu]
  );

  const handleCopyMask = useCallback(() => {
    if (!activeLayer) return;
    const mc = ensureMaskCanvas(activeLayer.id, baseImage.width, baseImage.height);
    copiedMaskRef.current = copyMaskCanvas(mc);
    setHasCopiedMask(true);
  }, [activeLayer, baseImage.width, baseImage.height, ensureMaskCanvas]);

  const handlePasteMask = useCallback(() => {
    if (!activeLayer || !copiedMaskRef.current) return;
    const mc = ensureMaskCanvas(activeLayer.id, baseImage.width, baseImage.height);
    pushMaskUndo(activeLayer.id);
    pasteMaskCanvas(mc, copiedMaskRef.current);
    setLayers((prev) =>
      prev.map((l) => (l.id === activeLayer.id ? { ...l, maskEnabled: true } : l))
    );
    syncMaskToGpu(activeLayer.id);
  }, [activeLayer, baseImage.width, baseImage.height, ensureMaskCanvas, pushMaskUndo, syncMaskToGpu]);

  const handleIsolateObject = useCallback(async () => {
    if (!activeLayer) return;
    const mc = ensureMaskCanvas(activeLayer.id, baseImage.width, baseImage.height);
    setAiRefining(true);
    setAiStatus(null);
    try {
      pushMaskUndo(activeLayer.id);
      await isolateObjectInPreselection(baseImage.source, mc);
      setLayers((prev) =>
        prev.map((l) => (l.id === activeLayer.id ? { ...l, maskEnabled: true } : l))
      );
      syncMaskToGpu(activeLayer.id);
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
  }, [activeLayer, baseImage, ensureMaskCanvas, pushMaskUndo, syncMaskToGpu]);

  // Layer management (creates a clean, empty FX layer with no random effects)
  const handleAddLayer = useCallback(() => {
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
      transform: { ...DEFAULT_TRANSFORM },
      effects: { ...DEFAULT_EFFECTS },
    };
    setLayers((prev) => [...prev, newLayer]);
    setActiveLayerId(id);
    markDirty();
  }, [baseImage.width, baseImage.height, layers.length, markDirty]);

  const handleAddImageFileAsLayer = useCallback(
    async (file: File) => {
      const asset = await loadFileAsImageAsset(file, Math.max(baseImage.width, baseImage.height, 1800));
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
        transform: { ...DEFAULT_TRANSFORM },
        effects: { ...DEFAULT_EFFECTS },
      };
      setLayers((prev) => [...prev, imgLayer]);
      setActiveLayerId(newLayerId);
      setTool('transform');
      markDirty();
    },
    [baseImage.width, baseImage.height, markDirty]
  );

  const handleDuplicateLayer = useCallback(
    (id: string) => {
      const target = layers.find((l) => l.id === id);
      if (!target) return;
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

      const copy: EffectLayer = {
        ...target,
        id: newId,
        name: `${target.name} Copy`,
        sourceImageId,
        transform: { ...target.transform },
        effects: { ...target.effects },
      };
      setLayers((prev) => [...prev, copy]);
      setActiveLayerId(newId);
      markDirty();
    },
    [layers, baseImage.width, baseImage.height, markDirty]
  );

  const handleDeleteLayer = useCallback(
    (id: string) => {
      maskCanvasesRef.current.delete(id);
      paintCanvasesRef.current.delete(id);
      undoStackRef.current.delete(id);
      engineRef.current?.deleteMask(id);
      engineRef.current?.deleteImage(id);
      setLayers((prev) => {
        const next = prev.filter((l) => l.id !== id);
        if (activeLayerId === id) {
          setActiveLayerId(next.length > 0 ? next[next.length - 1].id : null);
        }
        return next;
      });
      markDirty();
    },
    [activeLayerId, markDirty]
  );

  const handleMoveLayer = useCallback(
    (id: string, dir: 'up' | 'down') => {
      setLayers((prev) => {
        const idx = prev.findIndex((l) => l.id === id);
        if (idx === -1) return prev;
        const targetIdx = dir === 'up' ? idx + 1 : idx - 1;
        if (targetIdx < 0 || targetIdx >= prev.length) return prev;
        const next = [...prev];
        const [item] = next.splice(idx, 1);
        next.splice(targetIdx, 0, item);
        return next;
      });
      markDirty();
    },
    [markDirty]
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
  const saveCurrentProject = useCallback(
    async (isAuto = false) => {
      setSaveFeedback('saving');
      try {
        const canvas = canvasRef.current;
        let thumbUrl = baseImage.thumbnailUrl;
        if (canvas) {
          renderFrame(true);
          const t = document.createElement('canvas');
          const tw = 440;
          const th = Math.max(120, Math.round((canvas.height / canvas.width) * tw));
          t.width = tw;
          t.height = th;
          t.getContext('2d')!.drawImage(canvas, 0, 0, tw, th);
          thumbUrl = t.toDataURL('image/jpeg', 0.8);
          renderFrame(false);
        }

        const masks: Record<string, string> = {};
        const paints: Record<string, string> = {};
        for (const layer of layers) {
          const mc = maskCanvasesRef.current.get(layer.id);
          if (mc) masks[layer.id] = mc.toDataURL('image/png');
          if (layer.kind === 'paint') {
            const pc = paintCanvasesRef.current.get(layer.id);
            if (pc) paints[layer.id] = pc.toDataURL('image/png');
          }
        }

        const serializedAssets: SavedProjectRecord['assets'] = {};
        for (const layer of layers) {
          if (layer.kind === 'image' && layer.sourceImageId && layerAssets[layer.sourceImageId]) {
            const a = layerAssets[layer.sourceImageId];
            serializedAssets[a.id] = {
              name: a.name,
              width: a.width,
              height: a.height,
              dataUrl: sourceToDataUrl(a.source, 'image/png'),
            };
          }
        }

        const record: SavedProjectRecord = {
          id: projectId,
          name: projectName.trim() || 'Untitled Project',
          updatedAt: Date.now(),
          width: baseImage.width,
          height: baseImage.height,
          thumbnailDataUrl: thumbUrl,
          baseImageDataUrl: sourceToDataUrl(baseImage.source, 'image/png'),
          baseTone: { ...baseTone },
          layers,
          masks,
          paints,
          assets: serializedAssets,
        };

        await saveProjectRecord(record);
        try {
          localStorage.setItem(LAST_PROJECT_KEY, projectId);
        } catch {
          // ignore
        }
        hasUserEditedRef.current = false;
        const updatedList = await listProjects();
        setSavedProjects(updatedList);
        setSaveFeedback(isAuto ? 'autosaved' : 'saved');
        if (saveFeedbackTimerRef.current) {
          window.clearTimeout(saveFeedbackTimerRef.current);
        }
        saveFeedbackTimerRef.current = window.setTimeout(() => {
          setSaveFeedback('idle');
          saveFeedbackTimerRef.current = null;
        }, 1800);
      } catch {
        setSaveFeedback('idle');
      }
    },
    [projectId, projectName, baseImage, baseTone, layers, layerAssets, renderFrame]
  );

  const handleSaveProject = useCallback(() => saveCurrentProject(false), [saveCurrentProject]);

  // Debounced Autosave (1.5s after any edit)
  useEffect(() => {
    if (viewMode !== 'editor' || !hasUserEditedRef.current || dirtyTick === 0) return;
    const timer = window.setTimeout(() => {
      saveCurrentProject(true);
    }, 1500);
    return () => window.clearTimeout(timer);
  }, [dirtyTick, viewMode, saveCurrentProject]);

  const resetProjectCanvases = () => {
    maskCanvasesRef.current.clear();
    paintCanvasesRef.current.clear();
    undoStackRef.current.clear();
    setUndoDepth(0);
    setSampledColor(null);
  };

  const handleCreateProjectFromAsset = useCallback((asset: ImageAsset) => {
    resetProjectCanvases();
    const newProjId = `proj-${Date.now()}`;
    const firstLayerId = makeLayerId();

    const mc = createMaskCanvas(asset.width, asset.height, false);
    maskCanvasesRef.current.set(firstLayerId, mc);

    hasUserEditedRef.current = true;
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
        transform: { ...DEFAULT_TRANSFORM },
        effects: { ...DEFAULT_EFFECTS },
      },
    ]);
    setActiveLayerId(firstLayerId);
    setProjectLoadNonce((n) => n + 1);
    setViewMode('editor');
    setDirtyTick((t) => t + 1);
  }, []);

  const handleCreateProjectFromFile = useCallback(
    async (file: File) => {
      const asset = await loadFileAsImageAsset(file, 2200);
      handleCreateProjectFromAsset(asset);
    },
    [handleCreateProjectFromAsset]
  );

  const handleOpenSavedProject = useCallback(async (record: SavedProjectRecord) => {
    resetProjectCanvases();
    const baseImgEl = await loadDataUrlAsImage(record.baseImageDataUrl);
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
      const imgEl = await loadDataUrlAsImage(info.dataUrl);
      loadedAssets[assetId] = {
        id: assetId,
        name: info.name,
        width: info.width,
        height: info.height,
        source: imgEl,
        thumbnailUrl: info.dataUrl,
      };
    }

    for (const layer of record.layers) {
      const mc = createMaskCanvas(record.width, record.height, false);
      if (record.masks[layer.id]) {
        const mImg = await loadDataUrlAsImage(record.masks[layer.id]);
        mc.getContext('2d')!.drawImage(mImg, 0, 0, record.width, record.height);
      }
      maskCanvasesRef.current.set(layer.id, mc);

      if (layer.kind === 'paint') {
        const pc = createPaintCanvas(record.width, record.height);
        if (record.paints?.[layer.id]) {
          const pImg = await loadDataUrlAsImage(record.paints[layer.id]);
          pc.getContext('2d')!.drawImage(pImg, 0, 0, record.width, record.height);
        }
        paintCanvasesRef.current.set(layer.id, pc);
      }
    }

    hasUserEditedRef.current = false;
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
    const migratedLayers = record.layers.map((l) => ({
      ...l,
      transform: { ...DEFAULT_TRANSFORM, ...l.transform },
      effects: { ...DEFAULT_EFFECTS, ...l.effects },
    }));
    setLayers(migratedLayers);
    setActiveLayerId(migratedLayers.length > 0 ? migratedLayers[migratedLayers.length - 1].id : null);
    setProjectLoadNonce((n) => n + 1);
    setViewMode('editor');
  }, []);

  // Load saved projects & auto-restore last active project on mount
  useEffect(() => {
    listProjects().then((items) => {
      setSavedProjects(items);
      try {
        const lastId = localStorage.getItem(LAST_PROJECT_KEY);
        if (lastId) {
          const found = items.find((p) => p.id === lastId);
          if (found) {
            handleOpenSavedProject(found);
          }
        }
      } catch {
        // ignore
      }
    });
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
          await deleteProjectRecord(id);
          try {
            if (localStorage.getItem(LAST_PROJECT_KEY) === id) {
              localStorage.removeItem(LAST_PROJECT_KEY);
            }
          } catch {
            // ignore
          }
          const updated = await listProjects();
          setSavedProjects(updated);
        },
      });
    },
    [savedProjects]
  );

  const handleExportProjectJson = useCallback((record: SavedProjectRecord) => {
    const blob = new Blob([JSON.stringify(record, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(record.name || 'chromalab-project').replace(/[^a-z0-9_-]/gi, '_')}.chromalab.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }, []);

  const handleImportProjectJson = useCallback(
    async (file: File) => {
      try {
        const text = await file.text();
        const parsed = JSON.parse(text) as SavedProjectRecord;
        if (!parsed || !parsed.baseImageDataUrl || !Array.isArray(parsed.layers)) return;
        const imported: SavedProjectRecord = {
          ...parsed,
          id: `proj-${Date.now()}`,
          updatedAt: Date.now(),
        };
        await saveProjectRecord(imported);
        const updatedList = await listProjects();
        setSavedProjects(updatedList);
        await handleOpenSavedProject(imported);
      } catch {
        // ignore invalid project json
      }
    },
    [handleOpenSavedProject]
  );

  // Full-resolution PNG export
  const handleExportPng = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    renderFrame(true);
    const dataUrl = canvas.toDataURL('image/png');
    renderFrame(false);
    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = `${projectName.replace(/[^a-z0-9_-]/gi, '_') || 'chromalab'}.png`;
    a.click();
  }, [renderFrame, projectName]);

  // Clean up save feedback timer & warn on unload only if recent edits haven't autosaved yet
  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (hasUserEditedRef.current) {
        e.preventDefault();
      }
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload);
      if (saveFeedbackTimerRef.current) {
        window.clearTimeout(saveFeedbackTimerRef.current);
      }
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
      if (e.code === 'Space') {
        e.preventDefault();
        setSpaceHeld(true);
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        handleUndo();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        handleSaveProject();
        return;
      }
      const k = e.key.toLowerCase();
      if (k === 'x') {
        if (tool === 'pen') {
          setPenErase((v) => !v);
        } else {
          setTool((prev) => (prev === 'brush' ? 'eraser' : 'brush'));
        }
      } else if (k === 'b') setTool('brush');
      else if (k === 'e') setTool('eraser');
      else if (k === 's') setTool('shape');
      else if (k === 'l') setTool('lasso');
      else if (k === 'w') setTool('wand');
      else if (k === 'p') setTool('pen');
      else if (k === 'v') setTool('transform');
      else if (k === 'h') setTool('pan');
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
  }, [viewMode, tool, handleUndo, handleMaskInvertPixels, handleSaveProject]);

  const confirmModalEl = (
    <ConfirmModal
      open={Boolean(confirmDialog)}
      title={confirmDialog?.title ?? ''}
      message={confirmDialog?.message ?? ''}
      confirmLabel={confirmDialog?.confirmLabel}
      onConfirm={() => confirmDialog?.onConfirm()}
      onCancel={() => setConfirmDialog(null)}
    />
  );

  if (viewMode === 'dashboard') {
    return (
      <div className="app-shell">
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
              if (hasUserEditedRef.current) {
                await saveCurrentProject(true);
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
            className={`btn ${saveFeedback === 'saved' || saveFeedback === 'autosaved' ? 'active' : ''}`}
            onClick={handleSaveProject}
            title="Save project to Projects Dashboard (Ctrl+S)"
          >
            {saveFeedback === 'saved' || saveFeedback === 'autosaved' ? (
              <Check size={13} />
            ) : (
              <Save size={13} />
            )}
            {saveFeedback === 'saving'
              ? 'Saving...'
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
          setTool={setTool}
          shapeKind={shapeKind}
          setShapeKind={setShapeKind}
          shapeSubtract={shapeSubtract}
          setShapeSubtract={setShapeSubtract}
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
          setActiveLayerId={setActiveLayerId}
          onAddLayer={handleAddLayer}
          onAddImageLayer={() => imageLayerUploadInputRef.current?.click()}
          onDuplicateLayer={handleDuplicateLayer}
          onDeleteLayer={handleDeleteLayer}
          onMoveLayer={handleMoveLayer}
          onUpdateLayer={handleUpdateLayer}
          onTransformStart={() => {
            if (activeLayerId) pushTransformUndo(activeLayerId);
          }}
          onUpdateLayerTransform={handleUpdateLayerTransform}
          onMaskFill={handleMaskFill}
          onMaskInvertPixels={handleMaskInvertPixels}
          onMaskAutoLuma={handleMaskAutoLuma}
          onCopyMask={handleCopyMask}
          onPasteMask={handlePasteMask}
          hasCopiedMask={hasCopiedMask}
          onUndo={handleUndo}
          canUndo={undoDepth > 0}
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
          shapeSubtract={shapeSubtract}
          brushSize={brushSize}
          penSize={penSize}
          penColor={penColor}
          penErase={penErase}
          compareEnabled={compareEnabled}
          splitX={splitX}
          setSplitX={setSplitX}
          spaceHeld={spaceHeld}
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
            if (activeLayerId) pushTransformUndo(activeLayerId);
          }}
          onUpdateTransform={(patch) => {
            if (activeLayerId) handleUpdateLayerTransform(activeLayerId, patch);
          }}
          onStrokeStart={handleStrokeStart}
          onStrokeMove={handleStrokeMove}
          onStrokeEnd={() => {}}
          onPenStart={handlePenStart}
          onPenMove={handlePenMove}
          onPenEnd={() => {
            activePenLayerIdRef.current = null;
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
          onUpdateEffects={handleUpdateEffects}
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
