import React, { useState } from 'react';
import {
  Brush,
  Eraser,
  Shapes,
  Lasso,
  Wand2,
  PenTool,
  Spline,
  Contrast,
  Crop,
  Scaling,
  Hand,
  Eye,
  EyeOff,
  Plus,
  ImagePlus,
  PaintBucket,
  Trash2,
  Copy,
  ClipboardCopy,
  ClipboardPaste,
  FlipHorizontal2,
  Undo2,
  Redo2,
  Sparkles,
  Layers,
  ChevronUp,
  ChevronDown,
  ChevronRight,
  RotateCcw,
  Image as ImageIcon,
  Loader2,
  Pencil,
} from 'lucide-react';
import {
  BlendMode,
  CropRect,
  DEFAULT_TRANSFORM,
  EffectLayer,
  EyedropperTarget,
  GradientMaskType,
  LayerTransform,
  LumaMaskMode,
  MaskCombineOp,
  MaskComponent,
  MaskTool,
  ShapeKind,
} from '../types';
import { ColorPickerControl } from './ColorPickerControl';

interface LeftPanelProps {
  tool: MaskTool;
  setTool: (t: MaskTool) => void;
  shapeKind: ShapeKind;
  setShapeKind: (s: ShapeKind) => void;
  shapeOp: MaskCombineOp;
  setShapeOp: (op: MaskCombineOp) => void;
  gradientDrawType: GradientMaskType;
  setGradientDrawType: (t: GradientMaskType) => void;
  gradientOp: MaskCombineOp;
  setGradientOp: (op: MaskCombineOp) => void;
  bezierOp: MaskCombineOp;
  setBezierOp: (op: MaskCombineOp) => void;

  activeGradient: Extract<MaskComponent, { kind: 'gradient' }> | null;
  activeBezier: Extract<MaskComponent, { kind: 'bezier' }> | null;
  selectedBezierNodeId: string | null;
  onCreateBezierPreset: (preset: 'oval' | 'roundedRect' | 'arch') => void;
  onStartNewBezier: () => void;
  onCloseBezierPath: () => void;
  onToggleBezierSmooth: () => void;
  onDeleteBezierNode: () => void;
  onCancelBezier: () => void;

  recentColors: string[];
  onCommitRecentColor: (hex: string) => void;
  eyedropperTarget: EyedropperTarget | null;
  setEyedropperTarget: React.Dispatch<React.SetStateAction<EyedropperTarget | null>>;

  cropRect: CropRect;
  imageWidth: number;
  imageHeight: number;
  cropAspect: number | null;
  setCropAspect: (a: number | null) => void;
  onApplyCrop: () => void;
  onCancelCrop: () => void;

  brushSize: number;
  setBrushSize: (v: number) => void;
  brushHardness: number;
  setBrushHardness: (v: number) => void;

  // Color Pen tool state
  penColor: string;
  setPenColor: (c: string) => void;
  penSize: number;
  setPenSize: (v: number) => void;
  penOpacity: number;
  setPenOpacity: (v: number) => void;
  penHardness: number;
  setPenHardness: (v: number) => void;
  penErase: boolean;
  setPenErase: (v: boolean) => void;
  onClearPaintLayer: () => void;

  // Color Range (Magic Wand) state
  colorRangeTolerance: number;
  setColorRangeTolerance: (v: number) => void;
  colorRangeMode: 'replace' | 'add' | 'subtract';
  setColorRangeMode: (m: 'replace' | 'add' | 'subtract') => void;
  sampledColorHex: string | null;
  onReapplyColorRange: () => void;

  // Local In-Browser AI Isolate Object in Preselection
  onIsolateObject: () => void;
  aiRefining: boolean;
  aiStatus: { type: 'ok' | 'error'; text: string } | null;

  // Layers & Base Photo selection
  basePhotoName: string;
  layers: EffectLayer[];
  activeLayerId: string | null;
  setActiveLayerId: (id: string | null) => void;
  onAddLayer: () => void;
  onAddSolidLayer: () => void;
  onAddImageLayer: () => void;
  onDuplicateLayer: (id: string) => void;
  onDeleteLayer: (id: string) => void;
  onMoveLayer: (id: string, dir: 'up' | 'down') => void;
  onUpdateLayer: (id: string, patch: Partial<EffectLayer>) => void;
  onTransformStart: () => void;
  onUpdateLayerTransform: (id: string, patch: Partial<LayerTransform>) => void;

  // Composable Mask Stack
  activeMaskItemId: string | null;
  setActiveMaskItemId: (id: string | null) => void;
  onAddMaskComponent: (
    kind: 'luma' | 'gradient' | 'shape' | 'bezier' | 'paint',
    subPreset?: 'oval' | 'roundedRect' | 'arch'
  ) => void;
  onUpdateMaskComponent: (compId: string, patch: Record<string, unknown>, recordUndo?: boolean) => void;
  onDeleteMaskComponent: (compId: string) => void;
  onMoveMaskComponent: (compId: string, dir: 'up' | 'down') => void;

  onMaskFill: (mode: 'white' | 'black') => void;
  onMaskInvertPixels: () => void;
  onMaskAutoLuma: (mode: LumaMaskMode) => void;
  onCopyMask: () => void;
  onPasteMask: () => void;
  hasCopiedMask: boolean;
  onUndo: () => void;
  canUndo: boolean;
  onRedo: () => void;
  canRedo: boolean;
}

const BLEND_MODES: Array<{ value: BlendMode; label: string }> = [
  { value: 'normal', label: 'Normal' },
  { value: 'difference', label: 'Difference (Negative)' },
  { value: 'exclusion', label: 'Exclusion (Soft Neg)' },
  { value: 'screen', label: 'Screen (Glow)' },
  { value: 'multiply', label: 'Multiply' },
  { value: 'hardLight', label: 'Hard Light' },
  { value: 'colorDodge', label: 'Color Dodge' },
  { value: 'linearBurn', label: 'Linear Burn' },
];

const SHAPE_OPTIONS: Array<{ id: ShapeKind; label: string }> = [
  { id: 'rect', label: 'Rect' },
  { id: 'ellipse', label: 'Circle' },
  { id: 'triangle', label: 'Triangle' },
  { id: 'diamond', label: 'Diamond' },
  { id: 'trapezoid', label: 'Trapezoid' },
  { id: 'star', label: 'Star' },
];

const CROP_ASPECTS: Array<{ label: string; value: number | null }> = [
  { label: 'Free', value: null },
  { label: '1:1', value: 1 },
  { label: '4:5', value: 4 / 5 },
  { label: '3:4', value: 3 / 4 },
  { label: '16:9', value: 16 / 9 },
  { label: '9:16', value: 9 / 16 },
];

const OP_CYCLE: Record<MaskCombineOp, MaskCombineOp> = {
  add: 'subtract',
  subtract: 'intersect',
  intersect: 'add',
};

const OP_SHORT: Record<MaskCombineOp, string> = {
  add: '+ ADD',
  subtract: '− SUB',
  intersect: '∩ INT',
};

const KIND_BADGE: Record<MaskComponent['kind'], string> = {
  paint: 'PNT',
  luma: 'TONE',
  gradient: 'GRAD',
  shape: 'SHP',
  bezier: 'BEZ',
  color: 'COL',
};

function OpSegmented({
  value,
  onChange,
}: {
  value: MaskCombineOp;
  onChange: (op: MaskCombineOp) => void;
}) {
  return (
    <div className="segmented">
      <button className={value === 'add' ? 'active' : ''} onClick={() => onChange('add')}>
        + Add
      </button>
      <button className={value === 'subtract' ? 'active' : ''} onClick={() => onChange('subtract')}>
        − Sub
      </button>
      <button className={value === 'intersect' ? 'active' : ''} onClick={() => onChange('intersect')}>
        ∩ Int
      </button>
    </div>
  );
}

export const LeftPanel: React.FC<LeftPanelProps> = ({
  tool,
  setTool,
  shapeKind,
  setShapeKind,
  shapeOp,
  setShapeOp,
  gradientDrawType,
  setGradientDrawType,
  gradientOp,
  setGradientOp,
  bezierOp,
  setBezierOp,
  activeGradient,
  activeBezier,
  selectedBezierNodeId,
  onCreateBezierPreset,
  onStartNewBezier,
  onCloseBezierPath,
  onToggleBezierSmooth,
  onDeleteBezierNode,
  onCancelBezier,
  recentColors,
  onCommitRecentColor,
  eyedropperTarget,
  setEyedropperTarget,
  cropRect,
  imageWidth,
  imageHeight,
  cropAspect,
  setCropAspect,
  onApplyCrop,
  onCancelCrop,
  brushSize,
  setBrushSize,
  brushHardness,
  setBrushHardness,
  penColor,
  setPenColor,
  penSize,
  setPenSize,
  penOpacity,
  setPenOpacity,
  penHardness,
  setPenHardness,
  penErase,
  setPenErase,
  onClearPaintLayer,
  colorRangeTolerance,
  setColorRangeTolerance,
  colorRangeMode,
  setColorRangeMode,
  sampledColorHex,
  onReapplyColorRange,
  onIsolateObject,
  aiRefining,
  aiStatus,
  basePhotoName,
  layers,
  activeLayerId,
  setActiveLayerId,
  onAddLayer,
  onAddSolidLayer,
  onAddImageLayer,
  onDuplicateLayer,
  onDeleteLayer,
  onMoveLayer,
  onUpdateLayer,
  onTransformStart,
  onUpdateLayerTransform,
  activeMaskItemId,
  setActiveMaskItemId,
  onAddMaskComponent,
  onUpdateMaskComponent,
  onDeleteMaskComponent,
  onMoveMaskComponent,
  onMaskFill,
  onMaskInvertPixels,
  onMaskAutoLuma,
  onCopyMask,
  onPasteMask,
  hasCopiedMask,
  onUndo,
  canUndo,
  onRedo,
  canRedo,
}) => {
  const [toneAutoOpen, setToneAutoOpen] = useState(false);
  const [transformOpen, setTransformOpen] = useState(false);
  const [editingLayerId, setEditingLayerId] = useState<string | null>(null);
  const [editingNameDraft, setEditingNameDraft] = useState('');

  const activeLayer = activeLayerId ? layers.find((l) => l.id === activeLayerId) : undefined;
  const maskStack = activeLayer?.maskStack ?? [];
  const selectedMaskItem =
    maskStack.find((m) => m.id === activeMaskItemId) ?? maskStack[maskStack.length - 1] ?? null;

  const maskDrawTools: Array<{ id: MaskTool; label: string; key: string; icon: React.ReactNode }> = [
    { id: 'brush', label: 'Brush', key: 'B / X', icon: <Brush size={13} /> },
    { id: 'eraser', label: 'Eraser', key: 'E / X', icon: <Eraser size={13} /> },
    { id: 'shape', label: 'Shape', key: 'S', icon: <Shapes size={13} /> },
    { id: 'lasso', label: 'Lasso', key: 'L', icon: <Lasso size={13} /> },
    { id: 'bezier', label: 'Bezier', key: 'N', icon: <Spline size={13} /> },
    { id: 'gradient', label: 'Grad', key: 'D', icon: <Contrast size={13} /> },
    { id: 'wand', label: 'Color', key: 'W', icon: <Wand2 size={13} /> },
    { id: 'pen', label: 'Pen', key: 'P', icon: <PenTool size={13} /> },
  ];

  const canvasTools: Array<{ id: MaskTool; label: string; key: string; icon: React.ReactNode }> = [
    { id: 'transform', label: 'Transform', key: 'V', icon: <Scaling size={13} /> },
    { id: 'crop', label: 'Crop', key: 'C', icon: <Crop size={13} /> },
    { id: 'pan', label: 'Pan', key: 'H', icon: <Hand size={13} /> },
  ];

  const maskApplyMode: 'inside' | 'outside' | 'full' = !activeLayer?.maskEnabled
    ? 'full'
    : activeLayer.invertMask
      ? 'outside'
      : 'inside';

  const hasTransform =
    activeLayer &&
    (Math.abs(activeLayer.transform.offsetX) > 0.001 ||
      Math.abs(activeLayer.transform.offsetY) > 0.001 ||
      Math.abs(activeLayer.transform.scale - 1) > 0.005 ||
      Math.abs(activeLayer.transform.rotation) > 0.5 ||
      Math.abs((activeLayer.transform.pivotX ?? 0.5) - 0.5) > 0.005 ||
      Math.abs((activeLayer.transform.pivotY ?? 0.5) - 0.5) > 0.005);

  const commitLayerRename = (id: string) => {
    const trimmed = editingNameDraft.trim();
    if (trimmed) {
      onUpdateLayer(id, { name: trimmed });
    }
    setEditingLayerId(null);
  };

  return (
    <aside className="side-panel">
      {/* Selection, Mask, Pen & Transform Tools */}
      <div className="panel-section">
        <div className="section-header">
          <span className="section-title">Tools &amp; Mask</span>
          <div style={{ display: 'flex', gap: 4 }}>
            <button
              className="btn xs"
              onClick={onUndo}
              disabled={!canUndo}
              title="Undo (Ctrl+Z)"
            >
              <Undo2 size={12} /> Undo
            </button>
            <button
              className="btn xs"
              onClick={onRedo}
              disabled={!canRedo}
              title="Redo (Ctrl+Shift+Z / Ctrl+Y)"
            >
              <Redo2 size={12} /> Redo
            </button>
          </div>
        </div>

        <div className="tool-grid">
          {maskDrawTools.map((t) => (
            <button
              key={t.id}
              className={`tool-btn ${tool === t.id ? 'active' : ''}`}
              onClick={() => setTool(t.id)}
              title={`${t.label} (${t.key})`}
            >
              {t.icon}
              <span>{t.label}</span>
            </button>
          ))}
        </div>
        <div className="tool-row-3">
          {canvasTools.map((t) => (
            <button
              key={t.id}
              className={`tool-btn ${tool === t.id ? 'active' : ''}`}
              onClick={() => setTool(t.id)}
              title={`${t.label} (${t.key})`}
            >
              {t.icon}
              <span>{t.label}</span>
            </button>
          ))}
        </div>

        {tool === 'crop' && (
          <div style={{ marginBottom: 10 }}>
            <div className="control-label">
              <span>Crop Aspect Ratio</span>
              <span className="control-val">
                {Math.round(cropRect.w * imageWidth)}×{Math.round(cropRect.h * imageHeight)}
              </span>
            </div>
            <div className="aspect-grid">
              {CROP_ASPECTS.map((ar) => (
                <button
                  key={ar.label}
                  className={`shape-pill ${cropAspect === ar.value ? 'active' : ''}`}
                  onClick={() => setCropAspect(ar.value)}
                >
                  {ar.label}
                </button>
              ))}
            </div>
            <div className="btn-row">
              <button className="btn xs" onClick={onCancelCrop}>
                Cancel
              </button>
              <button className="btn xs primary" onClick={onApplyCrop}>
                Apply Crop
              </button>
            </div>
          </div>
        )}

        {tool === 'gradient' && (
          <div style={{ marginBottom: 10 }}>
            <div className="control-row">
              <div className="control-label">
                <span>Gradient Type</span>
              </div>
              <div className="segmented">
                <button
                  className={
                    (activeGradient?.gradientType ?? gradientDrawType) === 'linear' ? 'active' : ''
                  }
                  onClick={() => {
                    setGradientDrawType('linear');
                    if (activeGradient) {
                      onUpdateMaskComponent(
                        activeGradient.id,
                        { gradientType: 'linear', name: 'Linear Gradient' },
                        true
                      );
                    }
                  }}
                >
                  Linear
                </button>
                <button
                  className={
                    (activeGradient?.gradientType ?? gradientDrawType) === 'radial' ? 'active' : ''
                  }
                  onClick={() => {
                    setGradientDrawType('radial');
                    if (activeGradient) {
                      onUpdateMaskComponent(
                        activeGradient.id,
                        { gradientType: 'radial', name: 'Radial Gradient' },
                        true
                      );
                    }
                  }}
                >
                  Radial
                </button>
              </div>
            </div>

            <div className="control-row">
              <div className="control-label">
                <span>Stack Combine Op</span>
              </div>
              <OpSegmented
                value={activeGradient?.op ?? gradientOp}
                onChange={(op) => {
                  setGradientOp(op);
                  if (activeGradient) onUpdateMaskComponent(activeGradient.id, { op }, true);
                }}
              />
            </div>

            {activeGradient && (
              <>
                <div className="control-row">
                  <div className="control-label">
                    <span>Gradient Falloff / Midpoint</span>
                    <span className="control-val">
                      {Math.round(activeGradient.midpoint * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0.05}
                    max={0.95}
                    step={0.01}
                    value={activeGradient.midpoint}
                    onChange={(e) =>
                      onUpdateMaskComponent(activeGradient.id, {
                        midpoint: Number(e.target.value),
                      })
                    }
                  />
                </div>
                <div className="control-row">
                  <div className="control-label">
                    <span>Gradient Strength</span>
                    <span className="control-val">{Math.round(activeGradient.opacity * 100)}%</span>
                  </div>
                  <input
                    type="range"
                    min={0.05}
                    max={1}
                    step={0.01}
                    value={activeGradient.opacity}
                    onChange={(e) =>
                      onUpdateMaskComponent(activeGradient.id, {
                        opacity: Number(e.target.value),
                      })
                    }
                  />
                </div>
                <div className="btn-row">
                  <button
                    className={`btn xs ${activeGradient.reverse ? 'active' : ''}`}
                    onClick={() =>
                      onUpdateMaskComponent(activeGradient.id, {
                        reverse: !activeGradient.reverse,
                      })
                    }
                  >
                    Reverse
                  </button>
                  <button
                    className="btn xs"
                    onClick={() => onAddMaskComponent('gradient')}
                  >
                    + New Grad
                  </button>
                </div>
              </>
            )}

            {!activeGradient && (
              <div className="help-box" style={{ marginBottom: 4 }}>
                Drag across the canvas to draw a Linear or Radial gradient mask, or drag the white/black pins.
              </div>
            )}
          </div>
        )}

        {tool === 'bezier' && (
          <div style={{ marginBottom: 10 }}>
            <div className="control-row">
              <div className="control-label">
                <span>Stack Combine Op</span>
              </div>
              <OpSegmented
                value={activeBezier?.op ?? bezierOp}
                onChange={(op) => {
                  setBezierOp(op);
                  if (activeBezier) onUpdateMaskComponent(activeBezier.id, { op }, true);
                }}
              />
            </div>

            <div className="control-row">
              <div className="control-label">
                <span>Bezier Path Presets</span>
              </div>
              <div className="aspect-grid">
                <button className="shape-pill" onClick={() => onCreateBezierPreset('oval')}>
                  Oval
                </button>
                <button className="shape-pill" onClick={() => onCreateBezierPreset('roundedRect')}>
                  Round Box
                </button>
                <button className="shape-pill" onClick={() => onCreateBezierPreset('arch')}>
                  Arch
                </button>
              </div>
            </div>

            <div className="btn-row" style={{ marginBottom: 6 }}>
              <button className="btn xs" onClick={onStartNewBezier}>
                + New Path
              </button>
              {activeBezier && !activeBezier.closed && (
                <>
                  {activeBezier.nodes.length >= 3 && (
                    <button className="btn xs active" onClick={onCloseBezierPath}>
                      Close Path
                    </button>
                  )}
                  <button className="btn xs" onClick={onCancelBezier}>
                    Cancel (Esc)
                  </button>
                </>
              )}
              {selectedBezierNodeId && (
                <>
                  <button className="btn xs" onClick={onToggleBezierSmooth}>
                    Smooth/Corner
                  </button>
                  <button className="btn xs" onClick={onDeleteBezierNode}>
                    Del Node
                  </button>
                </>
              )}
            </div>

            {activeBezier && (
              <div className="control-row">
                <div className="control-label">
                  <span>Curve Edge Feather</span>
                  <span className="control-val">{activeBezier.feather}px</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={48}
                  step={1}
                  value={activeBezier.feather}
                  onChange={(e) =>
                    onUpdateMaskComponent(activeBezier.id, { feather: Number(e.target.value) })
                  }
                />
              </div>
            )}

            <div className="help-box" style={{ marginBottom: 0 }}>
              Click to add points · Click+Drag to bend curve · Click an edge to insert a node · Double-click node to toggle Smooth/Corner.
            </div>
          </div>
        )}

        {tool === 'transform' && (
          <div className="help-box" style={{ marginBottom: 10 }}>
            <strong>Transform Tool:</strong> Drag image to move, drag <strong>corner nodes</strong> to scale, drag the <strong>top handle</strong> to rotate, or drag the amber <strong>⊕ pivot</strong> anywhere to change the rotation center.
          </div>
        )}

        {/* Color Pen Options */}
        {tool === 'pen' && (
          <div style={{ marginBottom: 10 }}>
            <div className="control-label">
              <span>Pen Color (Draws on Paint Layer)</span>
            </div>
            <div style={{ marginBottom: 8 }}>
              <ColorPickerControl
                value={penColor}
                onChange={(hex) => {
                  setPenColor(hex);
                  setPenErase(false);
                }}
                onCommitColor={onCommitRecentColor}
                recentColors={recentColors}
                eyedropperActive={eyedropperTarget?.kind === 'pen'}
                onToggleEyedropper={() =>
                  setEyedropperTarget((prev) => (prev?.kind === 'pen' ? null : { kind: 'pen' }))
                }
              />
            </div>

            <div className="control-row">
              <div className="segmented">
                <button className={!penErase ? 'active' : ''} onClick={() => setPenErase(false)}>
                  Draw Color
                </button>
                <button className={penErase ? 'active' : ''} onClick={() => setPenErase(true)}>
                  Erase Paint
                </button>
              </div>
            </div>

            <div className="control-row">
              <div className="control-label">
                <span>Pen Size</span>
                <span className="control-val">{penSize}px</span>
              </div>
              <input
                type="range"
                min={2}
                max={140}
                value={penSize}
                onChange={(e) => setPenSize(Number(e.target.value))}
              />
            </div>

            <div className="control-row">
              <div className="control-label">
                <span>Pen Opacity</span>
                <span className="control-val">{Math.round(penOpacity * 100)}%</span>
              </div>
              <input
                type="range"
                min={0.05}
                max={1}
                step={0.05}
                value={penOpacity}
                onChange={(e) => setPenOpacity(Number(e.target.value))}
              />
            </div>

            <div className="control-row">
              <div className="control-label">
                <span>Pen Hardness</span>
                <span className="control-val">{Math.round(penHardness * 100)}%</span>
              </div>
              <input
                type="range"
                min={0}
                max={1}
                step={0.02}
                value={penHardness}
                onChange={(e) => setPenHardness(Number(e.target.value))}
              />
            </div>

            {activeLayer?.kind === 'paint' && (
              <button className="btn xs" style={{ width: '100%' }} onClick={onClearPaintLayer}>
                Clear Paint Layer
              </button>
            )}
          </div>
        )}

        {/* Merged Extensible Shape Picker */}
        {tool === 'shape' && (
          <div style={{ marginBottom: 10 }}>
            <div className="control-label">
              <span>Shape Type</span>
            </div>
            <div className="shape-grid">
              {SHAPE_OPTIONS.map((sh) => (
                <button
                  key={sh.id}
                  className={`shape-pill ${shapeKind === sh.id ? 'active' : ''}`}
                  onClick={() => setShapeKind(sh.id)}
                >
                  {sh.label}
                </button>
              ))}
            </div>
            <OpSegmented value={shapeOp} onChange={setShapeOp} />
          </div>
        )}

        {tool === 'lasso' && (
          <div className="control-row">
            <div className="control-label">
              <span>Selection Mode</span>
            </div>
            <OpSegmented value={shapeOp} onChange={setShapeOp} />
          </div>
        )}

        {tool === 'wand' && (
          <div style={{ marginBottom: 10 }}>
            <div className="color-range-box">
              <div
                className="color-range-swatch"
                style={{ background: sampledColorHex ?? 'transparent' }}
              />
              <div className="color-range-meta">
                {sampledColorHex ? (
                  <>
                    Sampled <code>{sampledColorHex.toUpperCase()}</code>
                    <div style={{ fontSize: 9.5, opacity: 0.75 }}>Click image to pick another</div>
                  </>
                ) : (
                  <>Click any color in the photo to mask matching hues</>
                )}
              </div>
            </div>

            <div className="control-row">
              <div className="control-label">
                <span>Color Mode</span>
              </div>
              <div className="segmented">
                <button
                  className={colorRangeMode === 'replace' ? 'active' : ''}
                  onClick={() => setColorRangeMode('replace')}
                >
                  Replace
                </button>
                <button
                  className={colorRangeMode === 'add' ? 'active' : ''}
                  onClick={() => setColorRangeMode('add')}
                >
                  + Add
                </button>
                <button
                  className={colorRangeMode === 'subtract' ? 'active' : ''}
                  onClick={() => setColorRangeMode('subtract')}
                >
                  − Sub
                </button>
              </div>
            </div>

            <div className="control-row">
              <div className="control-label">
                <span>Color Tolerance</span>
                <span className="control-val">{Math.round(colorRangeTolerance * 100)}%</span>
              </div>
              <input
                type="range"
                min={0.04}
                max={0.85}
                step={0.01}
                value={colorRangeTolerance}
                onChange={(e) => setColorRangeTolerance(Number(e.target.value))}
              />
            </div>

            {sampledColorHex && (
              <button
                className="btn xs active"
                style={{ width: '100%' }}
                onClick={onReapplyColorRange}
              >
                Re-apply with {Math.round(colorRangeTolerance * 100)}% Tolerance
              </button>
            )}
          </div>
        )}

        {(tool === 'brush' || tool === 'eraser') && (
          <>
            <div className="control-row">
              <div className="control-label">
                <span>Brush Radius</span>
                <span className="control-val">{brushSize}px</span>
              </div>
              <input
                type="range"
                min={4}
                max={220}
                value={brushSize}
                onChange={(e) => setBrushSize(Number(e.target.value))}
              />
            </div>

            <div className="control-row">
              <div className="control-label">
                <span>Brush Hardness</span>
                <span className="control-val">{Math.round(brushHardness * 100)}%</span>
              </div>
              <input
                type="range"
                min={0}
                max={1}
                step={0.02}
                value={brushHardness}
                onChange={(e) => setBrushHardness(Number(e.target.value))}
              />
            </div>
          </>
        )}

      </div>

      {/* Composite Layer Stack (Above Mask Stack) */}
      <div className="panel-section">
        <div className="section-header">
          <span className="section-title">
            <Layers size={12} /> Layers
          </span>
          <div style={{ display: 'flex', gap: 4 }}>
            <button
              className="btn xs"
              onClick={onAddSolidLayer}
              title="Add a flat Solid Color fill layer to mix and mask"
            >
              <PaintBucket size={11} /> Color
            </button>
            <button
              className="btn xs"
              onClick={onAddImageLayer}
              title="Add a PNG, SVG, or photo layer on top for composition"
            >
              <ImagePlus size={11} /> Img
            </button>
            <button className="btn xs active" onClick={onAddLayer} title="Add empty effect layer">
              <Plus size={11} /> FX
            </button>
          </div>
        </div>

        <div className="layer-list">
          {[...layers].reverse().map((layer, revIdx) => {
            const actualIdx = layers.length - 1 - revIdx;
            const isActive = layer.id === activeLayerId;
            const isEditing = editingLayerId === layer.id;

            return (
              <div
                key={layer.id}
                className={`layer-card ${isActive ? 'active' : ''}`}
                onClick={() => setActiveLayerId(layer.id)}
              >
                <button
                  className="icon-btn-tiny"
                  onClick={(e) => {
                    e.stopPropagation();
                    onUpdateLayer(layer.id, { visible: !layer.visible });
                  }}
                  title={layer.visible ? 'Hide layer' : 'Show layer'}
                >
                  {layer.visible ? <Eye size={13} /> : <EyeOff size={13} />}
                </button>

                <div className="layer-info">
                  {isEditing ? (
                    <input
                      type="text"
                      className="layer-name-input"
                      value={editingNameDraft}
                      autoFocus
                      onClick={(e) => e.stopPropagation()}
                      onChange={(e) => setEditingNameDraft(e.target.value)}
                      onBlur={() => commitLayerRename(layer.id)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') commitLayerRename(layer.id);
                        else if (e.key === 'Escape') setEditingLayerId(null);
                      }}
                    />
                  ) : (
                    <div
                      className="layer-name"
                      onDoubleClick={(e) => {
                        e.stopPropagation();
                        setEditingLayerId(layer.id);
                        setEditingNameDraft(layer.name);
                      }}
                      title="Double-click to rename layer"
                    >
                      {layer.name}
                    </div>
                  )}
                  <div className="layer-meta">
                    <span className={`layer-kind-pill ${layer.kind}`}>
                      {layer.kind === 'paint'
                        ? 'PEN'
                        : layer.kind === 'image'
                          ? 'IMG'
                          : layer.kind === 'solid'
                            ? 'COLOR'
                            : 'FX'}
                    </span>
                    {layer.kind === 'solid' && (
                      <span
                        className="solid-dot"
                        style={{ background: layer.solidColor ?? '#ff006e' }}
                      />
                    )}
                    <span>{layer.blendMode}</span>
                    <span>{Math.round(layer.opacity * 100)}%</span>
                  </div>
                </div>

                <div className="layer-actions">
                  <button
                    className="icon-btn-tiny"
                    onClick={(e) => {
                      e.stopPropagation();
                      setEditingLayerId(layer.id);
                      setEditingNameDraft(layer.name);
                    }}
                    title="Rename layer"
                  >
                    <Pencil size={11} />
                  </button>
                  <button
                    className="icon-btn-tiny"
                    disabled={actualIdx === layers.length - 1}
                    onClick={(e) => {
                      e.stopPropagation();
                      onMoveLayer(layer.id, 'up');
                    }}
                    title="Move up"
                  >
                    <ChevronUp size={13} />
                  </button>
                  <button
                    className="icon-btn-tiny"
                    disabled={actualIdx === 0}
                    onClick={(e) => {
                      e.stopPropagation();
                      onMoveLayer(layer.id, 'down');
                    }}
                    title="Move down"
                  >
                    <ChevronDown size={13} />
                  </button>
                  <button
                    className="icon-btn-tiny"
                    onClick={(e) => {
                      e.stopPropagation();
                      onDuplicateLayer(layer.id);
                    }}
                    title="Duplicate layer"
                  >
                    <Copy size={12} />
                  </button>
                  <button
                    className="icon-btn-tiny danger"
                    onClick={(e) => {
                      e.stopPropagation();
                      onDeleteLayer(layer.id);
                    }}
                    title="Delete layer"
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
              </div>
            );
          })}

          {/* Clickable Base Photo Layer */}
          <div
            className={`layer-card base-layer ${activeLayerId === null ? 'active' : ''}`}
            onClick={() => setActiveLayerId(null)}
            title="Click to adjust Base Photo vibrance, contrast, exposure, and warmth"
          >
            <ImageIcon size={13} style={{ color: 'var(--accent-cyan)', flexShrink: 0 }} />
            <div className="layer-info">
              <div className="layer-name">Base Photo</div>
              <div className="layer-meta">
                <span>{basePhotoName}</span>
                <span>• Tone &amp; Vibrance</span>
              </div>
            </div>
          </div>
        </div>

        {/* Active Layer Compositing & Collapsible Transform Settings */}
        {activeLayer && (
          <div style={{ marginTop: 12, paddingTop: 10, borderTop: '1px solid var(--border)' }}>
            <div className="control-row">
              <div className="control-label">
                <span>Blend Mode</span>
              </div>
              <select
                className="select-input"
                value={activeLayer.blendMode}
                onChange={(e) =>
                  onUpdateLayer(activeLayer.id, { blendMode: e.target.value as BlendMode })
                }
              >
                {BLEND_MODES.map((m) => (
                  <option key={m.value} value={m.value}>
                    {m.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="control-row">
              <div className="control-label">
                <span>Layer Opacity</span>
                <span className="control-val">{Math.round(activeLayer.opacity * 100)}%</span>
              </div>
              <input
                type="range"
                min={0}
                max={1}
                step={0.01}
                value={activeLayer.opacity}
                onChange={(e) =>
                  onUpdateLayer(activeLayer.id, { opacity: Number(e.target.value) })
                }
              />
            </div>

            <div className="control-row">
              <div className="control-label">
                <span>Apply Layer To</span>
              </div>
              <div className="segmented">
                <button
                  className={maskApplyMode === 'inside' ? 'active' : ''}
                  onClick={() =>
                    onUpdateLayer(activeLayer.id, { maskEnabled: true, invertMask: false })
                  }
                >
                  Inside Mask
                </button>
                <button
                  className={maskApplyMode === 'outside' ? 'active' : ''}
                  onClick={() =>
                    onUpdateLayer(activeLayer.id, { maskEnabled: true, invertMask: true })
                  }
                >
                  Outside
                </button>
                <button
                  className={maskApplyMode === 'full' ? 'active' : ''}
                  onClick={() =>
                    onUpdateLayer(activeLayer.id, { maskEnabled: false, invertMask: false })
                  }
                >
                  Whole
                </button>
              </div>
            </div>

            {/* Collapsible Layer Transform */}
            <div className="transform-box">
              <div
                className="section-header"
                style={{ marginBottom: transformOpen || tool === 'transform' ? 7 : 0 }}
              >
                <button
                  className="collapse-toggle"
                  style={{ fontSize: 9.5 }}
                  onClick={() => setTransformOpen((v) => !v)}
                >
                  {transformOpen || tool === 'transform' ? (
                    <ChevronDown size={11} />
                  ) : (
                    <ChevronRight size={11} />
                  )}
                  <Scaling size={10} /> Layer Transform
                  {hasTransform && <span className="active-dot" />}
                </button>
                {(transformOpen || tool === 'transform' || hasTransform) && (
                  <button
                    className="btn xs"
                    style={{ height: 20, padding: '0 5px' }}
                    onClick={() => {
                      onTransformStart();
                      onUpdateLayerTransform(activeLayer.id, { ...DEFAULT_TRANSFORM });
                    }}
                    title="Reset position, scale, rotation, and pivot"
                  >
                    <RotateCcw size={10} /> Reset
                  </button>
                )}
              </div>

              {(transformOpen || tool === 'transform') && (
                <>
                  <div className="control-row">
                    <div className="control-label">
                      <span>Position X</span>
                      <span className="control-val">
                        {Math.round(activeLayer.transform.offsetX * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={-1}
                      max={1}
                      step={0.01}
                      value={activeLayer.transform.offsetX}
                      onPointerDown={onTransformStart}
                      onChange={(e) =>
                        onUpdateLayerTransform(activeLayer.id, { offsetX: Number(e.target.value) })
                      }
                    />
                  </div>

                  <div className="control-row">
                    <div className="control-label">
                      <span>Position Y</span>
                      <span className="control-val">
                        {Math.round(activeLayer.transform.offsetY * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={-1}
                      max={1}
                      step={0.01}
                      value={activeLayer.transform.offsetY}
                      onPointerDown={onTransformStart}
                      onChange={(e) =>
                        onUpdateLayerTransform(activeLayer.id, { offsetY: Number(e.target.value) })
                      }
                    />
                  </div>

                  <div className="control-row">
                    <div className="control-label">
                      <span>Scale</span>
                      <span className="control-val">
                        {Math.round(activeLayer.transform.scale * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0.1}
                      max={3}
                      step={0.02}
                      value={activeLayer.transform.scale}
                      onPointerDown={onTransformStart}
                      onChange={(e) =>
                        onUpdateLayerTransform(activeLayer.id, { scale: Number(e.target.value) })
                      }
                    />
                  </div>

                  <div className="control-row">
                    <div className="control-label">
                      <span>Rotation</span>
                      <span className="control-val">
                        {Math.round(activeLayer.transform.rotation)}°
                      </span>
                    </div>
                    <input
                      type="range"
                      min={-180}
                      max={180}
                      step={1}
                      value={activeLayer.transform.rotation}
                      onPointerDown={onTransformStart}
                      onChange={(e) =>
                        onUpdateLayerTransform(activeLayer.id, {
                          rotation: Number(e.target.value),
                        })
                      }
                    />
                  </div>

                  <div className="control-row">
                    <div className="control-label">
                      <span>Pivot Point</span>
                      <span className="control-val">
                        {Math.round((activeLayer.transform.pivotX ?? 0.5) * 100)}%,{' '}
                        {Math.round((activeLayer.transform.pivotY ?? 0.5) * 100)}%
                      </span>
                    </div>
                  </div>
                </>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Fixed-Height Scrollable Mask Stack & Mask Operations (Below Layers) */}
      {activeLayer && (
        <div className="panel-section" style={{ flex: 1 }}>
          <div className="mask-stack-box" style={{ marginTop: 0 }}>
            <div className="section-header" style={{ marginBottom: 6 }}>
              <span className="section-title" style={{ fontSize: 9.5 }}>
                Mask Stack ({maskStack.length})
              </span>
            </div>

            <div className="mask-stack-add-row">
              <button
                className="btn xs"
                onClick={() => onAddMaskComponent('luma')}
                title="Stack a Highlights/Midtones/Shadows luminance mask"
              >
                + Tone
              </button>
              <button
                className="btn xs"
                onClick={() => onAddMaskComponent('gradient')}
                title="Stack a Linear or Radial gradient mask"
              >
                + Grad
              </button>
              <button
                className="btn xs"
                onClick={() => onAddMaskComponent('bezier', 'oval')}
                title="Stack an editable Bezier curve mask"
              >
                + Bezier
              </button>
              <button
                className="btn xs"
                onClick={() => onAddMaskComponent('paint')}
                title="Stack a brush/lasso paint layer"
              >
                + Paint
              </button>
            </div>

            <div className="mask-stack-list">
              {maskStack.length === 0 ? (
                <div className="mask-stack-empty">No mask items yet — add one above</div>
              ) : (
                [...maskStack].reverse().map((item, revIdx) => {
                  const actualIdx = maskStack.length - 1 - revIdx;
                  const isSel = selectedMaskItem?.id === item.id;
                  return (
                    <div
                      key={item.id}
                      className={`mask-item-card ${isSel ? 'active' : ''}`}
                      onClick={() => {
                        setActiveMaskItemId(item.id);
                        if (item.kind === 'gradient') setTool('gradient');
                        else if (item.kind === 'bezier') setTool('bezier');
                      }}
                    >
                      <button
                        className="icon-btn-tiny"
                        onClick={(e) => {
                          e.stopPropagation();
                          onUpdateMaskComponent(item.id, { enabled: !item.enabled });
                        }}
                        title={item.enabled ? 'Disable mask item' : 'Enable mask item'}
                      >
                        {item.enabled ? <Eye size={11} /> : <EyeOff size={11} />}
                      </button>
                      <span className="layer-kind-pill">{KIND_BADGE[item.kind]}</span>
                      <span className="mask-item-name">{item.name}</span>
                      <button
                        className={`mask-op-pill ${item.op}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          onUpdateMaskComponent(item.id, { op: OP_CYCLE[item.op] });
                        }}
                        title="Click to cycle Add / Subtract / Intersect"
                      >
                        {OP_SHORT[item.op]}
                      </button>
                      <button
                        className="icon-btn-tiny"
                        disabled={actualIdx === maskStack.length - 1}
                        onClick={(e) => {
                          e.stopPropagation();
                          onMoveMaskComponent(item.id, 'up');
                        }}
                        title="Move up"
                      >
                        <ChevronUp size={11} />
                      </button>
                      <button
                        className="icon-btn-tiny"
                        disabled={actualIdx === 0}
                        onClick={(e) => {
                          e.stopPropagation();
                          onMoveMaskComponent(item.id, 'down');
                        }}
                        title="Move down"
                      >
                        <ChevronDown size={11} />
                      </button>
                      <button
                        className="icon-btn-tiny danger"
                        onClick={(e) => {
                          e.stopPropagation();
                          onDeleteMaskComponent(item.id);
                        }}
                        title="Remove from mask stack"
                      >
                        <Trash2 size={10} />
                      </button>
                    </div>
                  );
                })
              )}
            </div>

            {/* Selected Stack Component Controls */}
            {selectedMaskItem && (
              <div className="mask-item-controls">
                {selectedMaskItem.kind === 'luma' && (
                  <>
                    <div className="segmented" style={{ marginBottom: 6 }}>
                      {(['highlights', 'midtones', 'shadows'] as const).map((md) => (
                        <button
                          key={md}
                          className={selectedMaskItem.mode === md ? 'active' : ''}
                          onClick={() =>
                            onUpdateMaskComponent(selectedMaskItem.id, {
                              mode: md,
                              name:
                                md === 'highlights'
                                  ? 'Highlights Tone'
                                  : md === 'midtones'
                                    ? 'Midtones Tone'
                                    : 'Shadows Tone',
                            })
                          }
                        >
                          {md === 'highlights' ? 'Lights' : md === 'midtones' ? 'Mids' : 'Darks'}
                        </button>
                      ))}
                    </div>
                    <div className="control-row">
                      <div className="control-label">
                        <span>Tone Center</span>
                        <span className="control-val">
                          {Math.round(selectedMaskItem.threshold * 100)}%
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0.05}
                        max={0.95}
                        step={0.01}
                        value={selectedMaskItem.threshold}
                        onChange={(e) =>
                          onUpdateMaskComponent(selectedMaskItem.id, {
                            threshold: Number(e.target.value),
                          })
                        }
                      />
                    </div>
                    <div className="control-row">
                      <div className="control-label">
                        <span>Tone Range Spread</span>
                        <span className="control-val">
                          {Math.round(selectedMaskItem.spread * 100)}%
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0.06}
                        max={0.55}
                        step={0.01}
                        value={selectedMaskItem.spread}
                        onChange={(e) =>
                          onUpdateMaskComponent(selectedMaskItem.id, {
                            spread: Number(e.target.value),
                          })
                        }
                      />
                    </div>
                  </>
                )}

                {selectedMaskItem.kind === 'color' && (
                  <div className="control-row">
                    <div className="control-label">
                      <span>Color Tolerance</span>
                      <span className="control-val">
                        {Math.round(selectedMaskItem.tolerance * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0.04}
                      max={0.85}
                      step={0.01}
                      value={selectedMaskItem.tolerance}
                      onChange={(e) =>
                        onUpdateMaskComponent(selectedMaskItem.id, {
                          tolerance: Number(e.target.value),
                        })
                      }
                    />
                  </div>
                )}

                <div className="control-row">
                  <div className="control-label">
                    <span>Item Feather</span>
                    <span className="control-val">{selectedMaskItem.feather}px</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={40}
                    step={1}
                    value={selectedMaskItem.feather}
                    onChange={(e) =>
                      onUpdateMaskComponent(selectedMaskItem.id, {
                        feather: Number(e.target.value),
                      })
                    }
                  />
                </div>

                <div className="btn-row" style={{ marginTop: 4 }}>
                  <button
                    className={`btn xs ${selectedMaskItem.invert ? 'active' : ''}`}
                    onClick={() =>
                      onUpdateMaskComponent(selectedMaskItem.id, {
                        invert: !selectedMaskItem.invert,
                      })
                    }
                  >
                    Invert Item
                  </button>
                </div>
              </div>
            )}
          </div>

          <div className="control-row" style={{ marginTop: 8 }}>
            <div className="control-label">
              <span>Layer Mask Feather</span>
              <span className="control-val">{activeLayer.maskFeather}px</span>
            </div>
            <input
              type="range"
              min={0}
              max={32}
              step={1}
              value={activeLayer.maskFeather}
              onChange={(e) =>
                onUpdateLayer(activeLayer.id, { maskFeather: Number(e.target.value) })
              }
            />
          </div>

          <div className="btn-row" style={{ marginTop: 8 }}>
            <button className="btn xs" onClick={() => onMaskFill('white')} title="Select entire image">
              Fill All
            </button>
            <button className="btn xs" onClick={() => onMaskFill('black')} title="Clear mask selection">
              Clear
            </button>
            <button className="btn xs" onClick={onMaskInvertPixels} title="Invert mask pixels (I)">
              <FlipHorizontal2 size={12} /> Invert
            </button>
          </div>

          <div className="btn-row" style={{ marginTop: 5 }}>
            <button
              className="btn xs"
              onClick={onCopyMask}
              title="Copy only this layer's mask to clipboard"
            >
              <ClipboardCopy size={12} /> Copy Mask
            </button>
            <button
              className={`btn xs ${hasCopiedMask ? 'active' : ''}`}
              onClick={onPasteMask}
              disabled={!hasCopiedMask}
              title="Paste copied mask into this layer"
            >
              <ClipboardPaste size={12} /> Paste Mask
            </button>
          </div>

          {/* Pre-select loosely with Lasso / Shape / Brush -> Isolate Object strictly inside preselection */}
          <div className="ai-refine-row">
            <button
              className="btn ai-btn"
              onClick={onIsolateObject}
              disabled={aiRefining}
              title="Pre-select a specific region loosely with Lasso, Shape, or Brush (e.g. a shirt, glasses, or letters), then click to isolate just that object inside your selection"
            >
              {aiRefining ? <Loader2 size={13} className="spin" /> : <Sparkles size={13} />}
              {aiRefining ? 'Isolating Part...' : 'Isolate Object in Selection'}
            </button>
          </div>

          {aiStatus && (
            <div className={`ai-status-msg ${aiStatus.type === 'ok' ? 'ok' : ''}`}>
              {aiStatus.text}
            </div>
          )}

          <div style={{ marginTop: 10 }}>
            <button
              className="collapse-toggle"
              onClick={() => setToneAutoOpen((v) => !v)}
            >
              {toneAutoOpen ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
              Auto-Select by Tone
            </button>
            {toneAutoOpen && (
              <div className="btn-row" style={{ marginTop: 6 }}>
                <button className="btn xs" onClick={() => onMaskAutoLuma('highlights')}>
                  Lights
                </button>
                <button className="btn xs" onClick={() => onMaskAutoLuma('midtones')}>
                  Mids
                </button>
                <button className="btn xs" onClick={() => onMaskAutoLuma('shadows')}>
                  Darks
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </aside>
  );
};
