import React, { useRef, useState, useCallback, useEffect } from 'react';
import {
  BezierNode,
  CropRect,
  LayerTransform,
  MaskCombineOp,
  MaskComponent,
  MaskTool,
  ShapeKind,
} from '../types';
import { getShapePolygonPoints } from '../engine/maskUtils';
import {
  insertBezierNodeOnSegment,
  makeBezierNodeId,
  toggleBezierNodeSmooth,
} from '../engine/maskStack';

interface Point {
  x: number;
  y: number;
}

interface GizmoDragState {
  mode: 'move' | 'scale' | 'rotate' | 'pivot';
  startPt: Point;
  startTransform: LayerTransform;
  worldPivot: Point;
  startDist: number;
  startAngle: number;
}

type CropHandle = 'move' | 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';

interface CropDragState {
  handle: CropHandle;
  startPt: Point;
  startCrop: CropRect;
}

interface GradientPinDragState {
  pin: 'start' | 'end' | 'new';
  startPt: Point;
}

interface BezierDragState {
  mode: 'anchor' | 'in' | 'out' | 'new-handle';
  nodeId: string;
  breakSmooth: boolean;
  workingNodes: BezierNode[];
  closed: boolean;
}

interface CanvasStageProps {
  canvasRef: React.RefObject<HTMLCanvasElement | null>;
  imageWidth: number;
  imageHeight: number;
  zoom: number;
  setZoom: React.Dispatch<React.SetStateAction<number>>;
  pan: Point;
  setPan: React.Dispatch<React.SetStateAction<Point>>;
  tool: MaskTool;
  shapeKind: ShapeKind;
  shapeOp: MaskCombineOp;
  gradientOp: MaskCombineOp;
  bezierOp: MaskCombineOp;
  brushSize: number;
  penSize: number;
  penColor: string;
  penErase: boolean;
  compareEnabled: boolean;
  splitX: number;
  setSplitX: (x: number) => void;
  spaceHeld: boolean;

  // Eyedropper
  eyedropperActive: boolean;
  onSampleLiveColor: (pt: Point) => string | null;
  onEyedropperPick: (pt: Point) => void;
  onCancelEyedropper: () => void;
  onCancelBezier: () => void;

  // Crop
  cropRect: CropRect;
  cropAspect: number | null;
  onChangeCropRect: (rect: CropRect) => void;
  onApplyCrop: () => void;
  onCancelCrop: () => void;

  // Gradient
  activeGradient: Extract<MaskComponent, { kind: 'gradient' }> | null;
  onGradientDragStart: () => void;
  onGradientUpdate: (patch: { startX?: number; startY?: number; endX?: number; endY?: number }) => void;
  onCreateGradient: (startX: number, startY: number, endX: number, endY: number) => void;

  // Bezier
  activeBezier: Extract<MaskComponent, { kind: 'bezier' }> | null;
  selectedBezierNodeId: string | null;
  setSelectedBezierNodeId: (id: string | null) => void;
  onBezierMutateStart: () => void;
  onBezierUpdate: (nodes: BezierNode[], closed: boolean, createIfMissing?: boolean) => void;

  activeTransform: LayerTransform | null;
  activeLayerSourceSize: { width: number; height: number } | null;
  onTransformStart?: () => void;
  /** Pointer-up (or cancel) after a gizmo drag that began with onTransformStart. */
  onTransformEnd?: () => void;
  onUpdateTransform: (patch: Partial<LayerTransform>) => void;

  onStrokeStart: (pt: Point) => void;
  onStrokeMove: (from: Point, to: Point) => void;
  onStrokeEnd: () => void;
  onPenStart: (pt: Point) => void;
  onPenMove: (from: Point, to: Point) => void;
  onPenEnd: () => void;
  onShapeComplete: (
    mode: 'shape' | 'lasso',
    start: Point,
    end: Point,
    lassoPoints: Point[]
  ) => void;
  onColorRangePick: (pt: Point) => void;
  onDropFiles: (files: FileList) => void;
  showEmptyMaskBanner?: boolean;
  onApplyToWholeImage?: () => void;
}

function normalizeAngleDeg(deg: number): number {
  let a = deg;
  while (a > 180) a -= 360;
  while (a < -180) a += 360;
  return a;
}

function opStrokeColor(op: MaskCombineOp): string {
  if (op === 'subtract') return '#ff2a5f';
  if (op === 'intersect') return '#ffbe0b';
  return '#00f5d4';
}

function opFillColor(op: MaskCombineOp): string {
  if (op === 'subtract') return 'rgba(255,42,95,0.18)';
  if (op === 'intersect') return 'rgba(255,190,11,0.18)';
  return 'rgba(0,245,212,0.18)';
}

function evalCubicPoint(
  a: BezierNode,
  b: BezierNode,
  t: number,
  w: number,
  h: number
): Point {
  const mt = 1 - t;
  const p0x = a.x * w;
  const p0y = a.y * h;
  const p1x = (a.x + a.outX) * w;
  const p1y = (a.y + a.outY) * h;
  const p2x = (b.x + b.inX) * w;
  const p2y = (b.y + b.inY) * h;
  const p3x = b.x * w;
  const p3y = b.y * h;
  return {
    x: mt * mt * mt * p0x + 3 * mt * mt * t * p1x + 3 * mt * t * t * p2x + t * t * t * p3x,
    y: mt * mt * mt * p0y + 3 * mt * mt * t * p1y + 3 * mt * t * t * p2y + t * t * t * p3y,
  };
}

function findClosestTOnSegment(
  a: BezierNode,
  b: BezierNode,
  pt: Point,
  w: number,
  h: number
): number {
  let bestT = 0.5;
  let bestDist = Infinity;
  const steps = 28;
  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    const p = evalCubicPoint(a, b, t, w, h);
    const d = Math.hypot(p.x - pt.x, p.y - pt.y);
    if (d < bestDist) {
      bestDist = d;
      bestT = t;
    }
  }
  return bestT;
}

export const CanvasStage: React.FC<CanvasStageProps> = ({
  canvasRef,
  imageWidth,
  imageHeight,
  zoom,
  setZoom,
  pan,
  setPan,
  tool,
  shapeKind,
  shapeOp,
  gradientOp,
  bezierOp,
  brushSize,
  penSize,
  penColor,
  penErase,
  compareEnabled,
  splitX,
  setSplitX,
  spaceHeld,
  eyedropperActive,
  onSampleLiveColor,
  onEyedropperPick,
  onCancelEyedropper,
  onCancelBezier,
  cropRect,
  cropAspect,
  onChangeCropRect,
  onApplyCrop,
  onCancelCrop,
  activeGradient,
  onGradientDragStart,
  onGradientUpdate,
  onCreateGradient,
  activeBezier,
  selectedBezierNodeId,
  setSelectedBezierNodeId,
  onBezierMutateStart,
  onBezierUpdate,
  activeTransform,
  activeLayerSourceSize,
  onTransformStart,
  onTransformEnd,
  onUpdateTransform,
  onStrokeStart,
  onStrokeMove,
  onStrokeEnd,
  onPenStart,
  onPenMove,
  onPenEnd,
  onShapeComplete,
  onColorRangePick,
  onDropFiles,
  showEmptyMaskBanner,
  onApplyToWholeImage,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const [cursorPt, setCursorPt] = useState<Point | null>(null);
  const [isOverCanvas, setIsOverCanvas] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [isPanning, setIsPanning] = useState(false);
  const [isDraggingSplit, setIsDraggingSplit] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [liveHoverColor, setLiveHoverColor] = useState<string | null>(null);

  const lastPtRef = useRef<Point | null>(null);
  const gizmoDragRef = useRef<GizmoDragState | null>(null);
  const cropDragRef = useRef<CropDragState | null>(null);
  const gradDragRef = useRef<GradientPinDragState | null>(null);
  const [gradDrawCurrent, setGradDrawCurrent] = useState<Point | null>(null);
  const bezierDragRef = useRef<BezierDragState | null>(null);
  const panStartRef = useRef<{ x: number; y: number; px: number; py: number } | null>(null);
  const shapeStartRef = useRef<Point | null>(null);
  const [shapeCurrent, setShapeCurrent] = useState<Point | null>(null);
  const [lassoPoints, setLassoPoints] = useState<Point[]>([]);

  const effectiveTool: MaskTool = spaceHeld ? 'pan' : tool;

  useEffect(() => {
    bezierDragRef.current = null;
    setIsDragging(false);
  }, [tool, activeBezier?.id]);

  const clientToImage = useCallback(
    (clientX: number, clientY: number): Point | null => {
      const canvas = canvasRef.current;
      if (!canvas) return null;
      const rect = canvas.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return null;
      return {
        x: ((clientX - rect.left) / rect.width) * imageWidth,
        y: ((clientY - rect.top) / rect.height) * imageHeight,
      };
    },
    [canvasRef, imageWidth, imageHeight]
  );

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const handleWheel = (e: WheelEvent) => {
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
      setZoom((z) => Math.max(0.15, Math.min(6, Number((z * factor).toFixed(3)))));
    };
    el.addEventListener('wheel', handleWheel, { passive: false });
    return () => el.removeEventListener('wheel', handleWheel);
  }, [setZoom]);

  // Compute Transform Gizmo geometry (4 corners, top-center rotate handle, movable pivot)
  const computeGizmoGeometry = useCallback(
    (tr: LayerTransform) => {
      let lx0 = 0;
      let ly0 = 0;
      let lx1 = imageWidth;
      let ly1 = imageHeight;

      if (activeLayerSourceSize && activeLayerSourceSize.width > 0 && activeLayerSourceSize.height > 0) {
        const fit = Math.min(
          imageWidth / activeLayerSourceSize.width,
          imageHeight / activeLayerSourceSize.height
        );
        const w = activeLayerSourceSize.width * fit;
        const h = activeLayerSourceSize.height * fit;
        lx0 = (imageWidth - w) / 2;
        ly0 = (imageHeight - h) / 2;
        lx1 = lx0 + w;
        ly1 = ly0 + h;
      }

      const pivotPx: Point = {
        x: (tr.pivotX ?? 0.5) * imageWidth,
        y: (tr.pivotY ?? 0.5) * imageHeight,
      };
      const worldPivot: Point = {
        x: pivotPx.x + tr.offsetX * imageWidth,
        y: pivotPx.y + tr.offsetY * imageHeight,
      };

      const rad = (tr.rotation * Math.PI) / 180;
      const cs = Math.cos(rad);
      const sn = Math.sin(rad);

      const xform = (lx: number, ly: number): Point => {
        const sx = (lx - pivotPx.x) * tr.scale;
        const sy = (ly - pivotPx.y) * tr.scale;
        return {
          x: worldPivot.x + sx * cs - sy * sn,
          y: worldPivot.y + sx * sn + sy * cs,
        };
      };

      const corners = [xform(lx0, ly0), xform(lx1, ly0), xform(lx1, ly1), xform(lx0, ly1)];
      const topMid = {
        x: (corners[0].x + corners[1].x) / 2,
        y: (corners[0].y + corners[1].y) / 2,
      };
      // Normal pointing outward from top edge
      const ux = corners[1].x - corners[0].x;
      const uy = corners[1].y - corners[0].y;
      const len = Math.max(Math.hypot(ux, uy), 1);
      const stemLen = 28 / Math.max(zoom, 0.25);
      const rotHandle = {
        x: topMid.x + (uy / len) * stemLen,
        y: topMid.y - (ux / len) * stemLen,
      };

      return { corners, topMid, rotHandle, worldPivot, pivotPx };
    },
    [imageWidth, imageHeight, activeLayerSourceSize, zoom]
  );

  const startGizmoHandleDrag = (
    e: React.PointerEvent,
    mode: 'scale' | 'rotate' | 'pivot'
  ) => {
    if (!activeTransform || !containerRef.current) return;
    e.stopPropagation();
    const pt = clientToImage(e.clientX, e.clientY);
    if (!pt) return;
    onTransformStart?.();
    containerRef.current.setPointerCapture(e.pointerId);
    const { worldPivot } = computeGizmoGeometry(activeTransform);
    gizmoDragRef.current = {
      mode,
      startPt: pt,
      startTransform: { ...activeTransform },
      worldPivot,
      startDist: Math.max(6, Math.hypot(pt.x - worldPivot.x, pt.y - worldPivot.y)),
      startAngle: Math.atan2(pt.y - worldPivot.y, pt.x - worldPivot.x),
    };
    setIsDragging(true);
  };

  const startCropDrag = (e: React.PointerEvent, handle: CropHandle) => {
    if (!containerRef.current) return;
    e.stopPropagation();
    const pt = clientToImage(e.clientX, e.clientY);
    if (!pt) return;
    containerRef.current.setPointerCapture(e.pointerId);
    cropDragRef.current = { handle, startPt: pt, startCrop: { ...cropRect } };
    setIsDragging(true);
  };

  const startGradientPinDrag = (e: React.PointerEvent, pin: 'start' | 'end') => {
    if (!containerRef.current || !activeGradient) return;
    e.stopPropagation();
    const pt = clientToImage(e.clientX, e.clientY);
    if (!pt) return;
    onGradientDragStart();
    containerRef.current.setPointerCapture(e.pointerId);
    gradDragRef.current = { pin, startPt: pt };
    setIsDragging(true);
  };

  const startBezierHandleDrag = (
    e: React.PointerEvent,
    mode: 'anchor' | 'in' | 'out',
    nodeId: string
  ) => {
    if (!containerRef.current || !activeBezier) return;
    e.stopPropagation();
    const pt = clientToImage(e.clientX, e.clientY);
    if (!pt) return;

    // Click first node while path is open & has >=3 points -> close path
    if (
      mode === 'anchor' &&
      !activeBezier.closed &&
      activeBezier.nodes.length >= 3 &&
      activeBezier.nodes[0]?.id === nodeId
    ) {
      onBezierMutateStart();
      onBezierUpdate(activeBezier.nodes, true, false);
      setSelectedBezierNodeId(nodeId);
      return;
    }

    onBezierMutateStart();
    setSelectedBezierNodeId(nodeId);
    containerRef.current.setPointerCapture(e.pointerId);
    bezierDragRef.current = {
      mode,
      nodeId,
      breakSmooth: e.altKey,
      workingNodes: activeBezier.nodes,
      closed: activeBezier.closed,
    };
    setIsDragging(true);
  };

  const handleBezierSegmentClick = (e: React.PointerEvent, segIdx: number) => {
    if (!containerRef.current || !activeBezier) return;
    e.stopPropagation();
    const pt = clientToImage(e.clientX, e.clientY);
    if (!pt) return;
    const nextIdx = (segIdx + 1) % activeBezier.nodes.length;
    const a = activeBezier.nodes[segIdx];
    const b = activeBezier.nodes[nextIdx];
    if (!a || !b) return;
    const t = findClosestTOnSegment(a, b, pt, imageWidth, imageHeight);
    onBezierMutateStart();
    const { nodes: nextNodes, insertedId } = insertBezierNodeOnSegment(
      activeBezier.nodes,
      segIdx,
      t,
      activeBezier.closed
    );
    if (insertedId) {
      setSelectedBezierNodeId(insertedId);
      onBezierUpdate(nextNodes, activeBezier.closed, false);
      containerRef.current.setPointerCapture(e.pointerId);
      bezierDragRef.current = {
        mode: 'anchor',
        nodeId: insertedId,
        breakSmooth: false,
        workingNodes: nextNodes,
        closed: activeBezier.closed,
      };
      setIsDragging(true);
    }
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button === 1 || effectiveTool === 'pan') {
      e.currentTarget.setPointerCapture(e.pointerId);
      setIsPanning(true);
      panStartRef.current = { x: e.clientX, y: e.clientY, px: pan.x, py: pan.y };
      return;
    }

    const pt = clientToImage(e.clientX, e.clientY);
    if (!pt) return;

    if (eyedropperActive && e.button === 0) {
      if (pt.x >= 0 && pt.x <= imageWidth && pt.y >= 0 && pt.y <= imageHeight) {
        onEyedropperPick(pt);
      }
      return;
    }

    if (compareEnabled) {
      const splitPx = splitX * imageWidth;
      if (Math.abs(pt.x - splitPx) < 16 / Math.max(zoom, 0.2)) {
        e.currentTarget.setPointerCapture(e.pointerId);
        setIsDraggingSplit(true);
        return;
      }
    }

    if (e.button !== 0) return;

    if (effectiveTool === 'wand') {
      if (pt.x >= 0 && pt.x <= imageWidth && pt.y >= 0 && pt.y <= imageHeight) {
        onColorRangePick(pt);
      }
      return;
    }

    if (effectiveTool === 'crop') {
      // Check if clicking inside crop box
      const inBox =
        pt.x >= cropRect.x * imageWidth &&
        pt.x <= (cropRect.x + cropRect.w) * imageWidth &&
        pt.y >= cropRect.y * imageHeight &&
        pt.y <= (cropRect.y + cropRect.h) * imageHeight;
      if (inBox) {
        startCropDrag(e, 'move');
      }
      return;
    }

    e.currentTarget.setPointerCapture(e.pointerId);
    setIsDragging(true);

    if (effectiveTool === 'transform' && activeTransform) {
      onTransformStart?.();
      const { worldPivot } = computeGizmoGeometry(activeTransform);
      gizmoDragRef.current = {
        mode: 'move',
        startPt: pt,
        startTransform: { ...activeTransform },
        worldPivot,
        startDist: 1,
        startAngle: 0,
      };
    } else if (effectiveTool === 'gradient') {
      gradDragRef.current = { pin: 'new', startPt: pt };
      setGradDrawCurrent(pt);
    } else if (effectiveTool === 'bezier') {
      const nx = Math.max(0, Math.min(1, pt.x / imageWidth));
      const ny = Math.max(0, Math.min(1, pt.y / imageHeight));
      const newId = makeBezierNodeId();
      const newNode: BezierNode = {
        id: newId,
        x: nx,
        y: ny,
        inX: 0,
        inY: 0,
        outX: 0,
        outY: 0,
        smooth: true,
      };
      if (!activeBezier || activeBezier.closed) {
        const initNodes = [newNode];
        setSelectedBezierNodeId(newId);
        onBezierUpdate(initNodes, false, true);
        bezierDragRef.current = {
          mode: 'new-handle',
          nodeId: newId,
          breakSmooth: false,
          workingNodes: initNodes,
          closed: false,
        };
      } else {
        const nextNodes = [...activeBezier.nodes, newNode];
        onBezierMutateStart();
        setSelectedBezierNodeId(newId);
        onBezierUpdate(nextNodes, false, false);
        bezierDragRef.current = {
          mode: 'new-handle',
          nodeId: newId,
          breakSmooth: false,
          workingNodes: nextNodes,
          closed: false,
        };
      }
    } else if (effectiveTool === 'brush' || effectiveTool === 'eraser') {
      lastPtRef.current = pt;
      onStrokeStart(pt);
    } else if (effectiveTool === 'pen') {
      lastPtRef.current = pt;
      onPenStart(pt);
    } else if (effectiveTool === 'shape') {
      shapeStartRef.current = pt;
      setShapeCurrent(pt);
    } else if (effectiveTool === 'lasso') {
      shapeStartRef.current = pt;
      setLassoPoints([pt]);
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (isPanning && panStartRef.current) {
      const dx = e.clientX - panStartRef.current.x;
      const dy = e.clientY - panStartRef.current.y;
      setPan({ x: panStartRef.current.px + dx, y: panStartRef.current.py + dy });
      return;
    }

    const pt = clientToImage(e.clientX, e.clientY);
    setCursorPt(pt);
    if (pt) {
      const over = pt.x >= 0 && pt.x <= imageWidth && pt.y >= 0 && pt.y <= imageHeight;
      setIsOverCanvas(over);
      if (eyedropperActive && over) {
        setLiveHoverColor(onSampleLiveColor(pt));
      } else if (liveHoverColor !== null) {
        setLiveHoverColor(null);
      }
    } else {
      setIsOverCanvas(false);
      if (liveHoverColor !== null) setLiveHoverColor(null);
    }

    if (isDraggingSplit && pt) {
      setSplitX(Math.max(0.02, Math.min(0.98, pt.x / imageWidth)));
      return;
    }

    if (!isDragging || !pt) return;

    if (effectiveTool === 'crop' && cropDragRef.current) {
      const cd = cropDragRef.current;
      const sc = cd.startCrop;
      const minW = Math.min(0.4, 40 / Math.max(imageWidth, 1));
      const minH = Math.min(0.4, 40 / Math.max(imageHeight, 1));
      const dx = (pt.x - cd.startPt.x) / imageWidth;
      const dy = (pt.y - cd.startPt.y) / imageHeight;

      if (cd.handle === 'move') {
        const nx = Math.max(0, Math.min(1 - sc.w, sc.x + dx));
        const ny = Math.max(0, Math.min(1 - sc.h, sc.y + dy));
        onChangeCropRect({ x: nx, y: ny, w: sc.w, h: sc.h });
        return;
      }

      let left = sc.x;
      let top = sc.y;
      let right = sc.x + sc.w;
      let bottom = sc.y + sc.h;

      if (cd.handle.includes('w')) left = Math.max(0, Math.min(right - minW, sc.x + dx));
      if (cd.handle.includes('e')) right = Math.min(1, Math.max(left + minW, sc.x + sc.w + dx));
      if (cd.handle.includes('n')) top = Math.max(0, Math.min(bottom - minH, sc.y + dy));
      if (cd.handle.includes('s')) bottom = Math.min(1, Math.max(top + minH, sc.y + sc.h + dy));

      if (cropAspect && cropAspect > 0) {
        const curPxW = (right - left) * imageWidth;
        const curPxH = (bottom - top) * imageHeight;
        let targetPxH = curPxW / cropAspect;
        let targetH = targetPxH / imageHeight;
        if (cd.handle === 'n' || cd.handle === 's') {
          const targetPxW = curPxH * cropAspect;
          const targetW = targetPxW / imageWidth;
          const midX = (left + right) / 2;
          left = Math.max(0, midX - targetW / 2);
          right = Math.min(1, left + targetW);
          if (right - left < targetW) left = Math.max(0, right - targetW);
          const fixedH = ((right - left) * imageWidth) / cropAspect / imageHeight;
          if (cd.handle === 'n') top = bottom - fixedH;
          else bottom = top + fixedH;
        } else {
          if (cd.handle.includes('n')) {
            if (bottom - targetH < 0) {
              targetH = bottom;
              const adjW = (targetH * imageHeight * cropAspect) / imageWidth;
              if (cd.handle.includes('w')) left = right - adjW;
              else right = left + adjW;
            }
            top = bottom - targetH;
          } else {
            if (top + targetH > 1) {
              targetH = 1 - top;
              const adjW = (targetH * imageHeight * cropAspect) / imageWidth;
              if (cd.handle.includes('w')) left = right - adjW;
              else right = left + adjW;
            }
            bottom = top + targetH;
          }
        }
      }

      onChangeCropRect({
        x: Math.max(0, left),
        y: Math.max(0, top),
        w: Math.max(minW, right - left),
        h: Math.max(minH, bottom - top),
      });
      return;
    }

    if (effectiveTool === 'gradient' && gradDragRef.current) {
      const nx = Math.max(0, Math.min(1, pt.x / imageWidth));
      const ny = Math.max(0, Math.min(1, pt.y / imageHeight));
      if (gradDragRef.current.pin === 'start') {
        onGradientUpdate({ startX: nx, startY: ny });
      } else if (gradDragRef.current.pin === 'end') {
        onGradientUpdate({ endX: nx, endY: ny });
      } else {
        setGradDrawCurrent(pt);
      }
      return;
    }

    if (effectiveTool === 'bezier' && bezierDragRef.current) {
      const bd = bezierDragRef.current;
      const nx = pt.x / imageWidth;
      const ny = pt.y / imageHeight;
      const nextNodes = bd.workingNodes.map((nd) => {
        if (nd.id !== bd.nodeId) return nd;
        if (bd.mode === 'anchor') {
          return { ...nd, x: nx, y: ny };
        }
        const dx = nx - nd.x;
        const dy = ny - nd.y;
        const shouldMirror = nd.smooth && !bd.breakSmooth && !e.altKey;
        if (bd.mode === 'out' || bd.mode === 'new-handle') {
          return shouldMirror
            ? { ...nd, outX: dx, outY: dy, inX: -dx, inY: -dy }
            : { ...nd, outX: dx, outY: dy };
        }
        return shouldMirror
          ? { ...nd, inX: dx, inY: dy, outX: -dx, outY: -dy }
          : { ...nd, inX: dx, inY: dy };
      });
      bd.workingNodes = nextNodes;
      onBezierUpdate(nextNodes, bd.closed, false);
      return;
    }

    if (effectiveTool === 'transform' && gizmoDragRef.current) {
      const g = gizmoDragRef.current;
      const st = g.startTransform;

      if (g.mode === 'move') {
        const dxNorm = (pt.x - g.startPt.x) / imageWidth;
        const dyNorm = (pt.y - g.startPt.y) / imageHeight;
        onUpdateTransform({
          offsetX: Math.max(-1.5, Math.min(1.5, st.offsetX + dxNorm)),
          offsetY: Math.max(-1.5, Math.min(1.5, st.offsetY + dyNorm)),
        });
      } else if (g.mode === 'scale') {
        const distNow = Math.max(4, Math.hypot(pt.x - g.worldPivot.x, pt.y - g.worldPivot.y));
        const nextScale = Math.max(0.1, Math.min(3.0, st.scale * (distNow / g.startDist)));
        onUpdateTransform({ scale: Number(nextScale.toFixed(3)) });
      } else if (g.mode === 'rotate') {
        const angleNow = Math.atan2(pt.y - g.worldPivot.y, pt.x - g.worldPivot.x);
        const deltaDeg = ((angleNow - g.startAngle) * 180) / Math.PI;
        onUpdateTransform({
          rotation: Math.round(normalizeAngleDeg(st.rotation + deltaDeg)),
        });
      } else if (g.mode === 'pivot') {
        // Move pivot to cursor position WITHOUT shifting the layer visually
        const startPivotPx = {
          x: (st.pivotX ?? 0.5) * imageWidth,
          y: (st.pivotY ?? 0.5) * imageHeight,
        };
        const dx = pt.x - g.worldPivot.x;
        const dy = pt.y - g.worldPivot.y;
        const rad = (-st.rotation * Math.PI) / 180;
        const cs = Math.cos(rad);
        const sn = Math.sin(rad);
        const invScale = 1 / Math.max(st.scale, 0.05);
        const localPx = {
          x: startPivotPx.x + (dx * cs - dy * sn) * invScale,
          y: startPivotPx.y + (dx * sn + dy * cs) * invScale,
        };
        const nextPivotX = Math.max(-0.5, Math.min(1.5, localPx.x / imageWidth));
        const nextPivotY = Math.max(-0.5, Math.min(1.5, localPx.y / imageHeight));
        const nextOffsetX = (pt.x - localPx.x) / imageWidth;
        const nextOffsetY = (pt.y - localPx.y) / imageHeight;
        onUpdateTransform({
          pivotX: Number(nextPivotX.toFixed(4)),
          pivotY: Number(nextPivotY.toFixed(4)),
          offsetX: Number(Math.max(-1.5, Math.min(1.5, nextOffsetX)).toFixed(4)),
          offsetY: Number(Math.max(-1.5, Math.min(1.5, nextOffsetY)).toFixed(4)),
        });
      }
      return;
    }

    if (effectiveTool === 'brush' || effectiveTool === 'eraser') {
      if (lastPtRef.current) {
        onStrokeMove(lastPtRef.current, pt);
      }
      lastPtRef.current = pt;
    } else if (effectiveTool === 'pen') {
      if (lastPtRef.current) {
        onPenMove(lastPtRef.current, pt);
      }
      lastPtRef.current = pt;
    } else if (effectiveTool === 'shape') {
      setShapeCurrent(pt);
    } else if (effectiveTool === 'lasso') {
      setLassoPoints((prev) => {
        const last = prev[prev.length - 1];
        if (!last || Math.hypot(pt.x - last.x, pt.y - last.y) > 4) {
          return [...prev, pt];
        }
        return prev;
      });
    }
  };

  const handlePointerUp = () => {
    if (isPanning) {
      setIsPanning(false);
      panStartRef.current = null;
      return;
    }
    if (isDraggingSplit) {
      setIsDraggingSplit(false);
      return;
    }
    if (!isDragging) return;
    setIsDragging(false);

    // Any gizmo drag (move or handle) ends here, whatever the effective tool is by now.
    if (gizmoDragRef.current) {
      gizmoDragRef.current = null;
      onTransformEnd?.();
    }

    if (effectiveTool === 'crop') {
      cropDragRef.current = null;
    } else if (effectiveTool === 'gradient') {
      if (gradDragRef.current?.pin === 'new' && gradDrawCurrent) {
        const sp = gradDragRef.current.startPt;
        const dist = Math.hypot(gradDrawCurrent.x - sp.x, gradDrawCurrent.y - sp.y);
        if (dist > 10) {
          onCreateGradient(
            Math.max(0, Math.min(1, sp.x / imageWidth)),
            Math.max(0, Math.min(1, sp.y / imageHeight)),
            Math.max(0, Math.min(1, gradDrawCurrent.x / imageWidth)),
            Math.max(0, Math.min(1, gradDrawCurrent.y / imageHeight))
          );
        }
      }
      gradDragRef.current = null;
      setGradDrawCurrent(null);
    } else if (effectiveTool === 'bezier') {
      bezierDragRef.current = null;
    } else if (effectiveTool === 'transform') {
      gizmoDragRef.current = null;
    } else if (effectiveTool === 'brush' || effectiveTool === 'eraser') {
      onStrokeEnd();
      lastPtRef.current = null;
    } else if (effectiveTool === 'pen') {
      onPenEnd();
      lastPtRef.current = null;
    } else if (effectiveTool === 'shape' && shapeStartRef.current && shapeCurrent) {
      onShapeComplete('shape', shapeStartRef.current, shapeCurrent, []);
      shapeStartRef.current = null;
      setShapeCurrent(null);
    } else if (effectiveTool === 'lasso' && lassoPoints.length >= 3) {
      onShapeComplete('lasso', lassoPoints[0], lassoPoints[lassoPoints.length - 1], lassoPoints);
      shapeStartRef.current = null;
      setLassoPoints([]);
    } else {
      shapeStartRef.current = null;
      setShapeCurrent(null);
      setLassoPoints([]);
    }
  };

  const containerCursor =
    isPanning || effectiveTool === 'pan' ? (isPanning ? 'grabbing' : 'grab') : 'default';

  const usesCustomRing =
    effectiveTool === 'brush' || effectiveTool === 'eraser' || effectiveTool === 'pen';

  const canvasCursor =
    eyedropperActive
      ? 'crosshair'
      : isPanning || effectiveTool === 'pan'
        ? isPanning
          ? 'grabbing'
          : 'grab'
        : effectiveTool === 'transform'
          ? 'move'
          : usesCustomRing
            ? 'none'
            : 'crosshair';

  const shapeStroke = opStrokeColor(shapeOp);
  const shapeFill = opFillColor(shapeOp);

  const shapePreviewPts =
    effectiveTool === 'shape' && shapeKind !== 'ellipse' && shapeStartRef.current && shapeCurrent
      ? getShapePolygonPoints(
          shapeKind,
          shapeStartRef.current.x,
          shapeStartRef.current.y,
          shapeCurrent.x,
          shapeCurrent.y
        )
      : [];

  const gizmo =
    effectiveTool === 'transform' && activeTransform
      ? computeGizmoGeometry(activeTransform)
      : null;
  const invZ = 1 / Math.max(zoom, 0.25);

  // Build Bezier SVG path string & segment subpaths
  let bezierSvgPath = '';
  const bezierSegments: Array<{ idx: number; d: string }> = [];
  if (effectiveTool === 'bezier' && activeBezier && activeBezier.nodes.length >= 1) {
    const nds = activeBezier.nodes;
    bezierSvgPath = `M ${nds[0].x * imageWidth} ${nds[0].y * imageHeight}`;
    for (let i = 0; i < nds.length; i++) {
      if (i === nds.length - 1 && !activeBezier.closed) break;
      const a = nds[i];
      const b = nds[(i + 1) % nds.length];
      const segCmd = `C ${(a.x + a.outX) * imageWidth} ${(a.y + a.outY) * imageHeight}, ${(b.x + b.inX) * imageWidth} ${(b.y + b.inY) * imageHeight}, ${b.x * imageWidth} ${b.y * imageHeight}`;
      bezierSvgPath += ` ${segCmd}`;
      bezierSegments.push({
        idx: i,
        d: `M ${a.x * imageWidth} ${a.y * imageHeight} ${segCmd}`,
      });
    }
    if (activeBezier.closed) {
      bezierSvgPath += ' Z';
    }
  }

  const cx = cropRect.x * imageWidth;
  const cy = cropRect.y * imageHeight;
  const cw = cropRect.w * imageWidth;
  const ch = cropRect.h * imageHeight;
  const cropHandles: Array<{ id: CropHandle; x: number; y: number; cursor: string }> = [
    { id: 'nw', x: cx, y: cy, cursor: 'nwse-resize' },
    { id: 'n', x: cx + cw / 2, y: cy, cursor: 'ns-resize' },
    { id: 'ne', x: cx + cw, y: cy, cursor: 'nesw-resize' },
    { id: 'e', x: cx + cw, y: cy + ch / 2, cursor: 'ew-resize' },
    { id: 'se', x: cx + cw, y: cy + ch, cursor: 'nwse-resize' },
    { id: 's', x: cx + cw / 2, y: cy + ch, cursor: 'ns-resize' },
    { id: 'sw', x: cx, y: cy + ch, cursor: 'nesw-resize' },
    { id: 'w', x: cx, y: cy + ch / 2, cursor: 'ew-resize' },
  ];

  return (
    <div
      ref={containerRef}
      className="stage-container"
      style={{ cursor: containerCursor }}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      onPointerLeave={() => {
        setCursorPt(null);
        setIsOverCanvas(false);
        setLiveHoverColor(null);
      }}
      onDragOver={(e) => {
        e.preventDefault();
        setDragOver(true);
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragOver(false);
        if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
          onDropFiles(e.dataTransfer.files);
        }
      }}
    >
      {dragOver && <div className="drop-banner">DROP IMAGE OR SVG TO ADD AS LAYER</div>}

      <div
        className="stage-transform"
        style={{
          width: imageWidth,
          height: imageHeight,
          cursor: canvasCursor,
          transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
        }}
      >
        <canvas
          ref={canvasRef}
          className="stage-canvas"
          width={imageWidth}
          height={imageHeight}
        />

        <svg
          className="stage-overlay"
          viewBox={`0 0 ${imageWidth} ${imageHeight}`}
          width={imageWidth}
          height={imageHeight}
        >
          {/* Live Brush / Eraser Cursor */}
          {cursorPt && isOverCanvas && (effectiveTool === 'brush' || effectiveTool === 'eraser') && (
            <circle
              cx={cursorPt.x}
              cy={cursorPt.y}
              r={brushSize}
              fill={effectiveTool === 'eraser' ? 'rgba(255,42,95,0.12)' : 'rgba(0,245,212,0.12)'}
              stroke={effectiveTool === 'eraser' ? '#ff2a5f' : '#00f5d4'}
              strokeWidth={1.6 * invZ}
            />
          )}

          {/* Live Color Pen Cursor */}
          {cursorPt && isOverCanvas && effectiveTool === 'pen' && (
            <circle
              cx={cursorPt.x}
              cy={cursorPt.y}
              r={penSize}
              fill={penErase ? 'rgba(255,42,95,0.14)' : `${penColor}33`}
              stroke={penErase ? '#ff2a5f' : penColor}
              strokeWidth={1.8 * invZ}
            />
          )}

          {/* Live Shape Preview */}
          {effectiveTool === 'shape' &&
            shapeKind === 'ellipse' &&
            shapeStartRef.current &&
            shapeCurrent && (
              <ellipse
                cx={(shapeStartRef.current.x + shapeCurrent.x) / 2}
                cy={(shapeStartRef.current.y + shapeCurrent.y) / 2}
                rx={Math.abs(shapeCurrent.x - shapeStartRef.current.x) / 2}
                ry={Math.abs(shapeCurrent.y - shapeStartRef.current.y) / 2}
                fill={shapeFill}
                stroke={shapeStroke}
                strokeWidth={2 * invZ}
                strokeDasharray={`${6 / zoom} ${4 / zoom}`}
              />
            )}

          {effectiveTool === 'shape' && shapePreviewPts.length >= 3 && (
            <polygon
              points={shapePreviewPts.map((p) => `${p.x},${p.y}`).join(' ')}
              fill={shapeFill}
              stroke={shapeStroke}
              strokeWidth={2 * invZ}
              strokeDasharray={`${6 / zoom} ${4 / zoom}`}
            />
          )}

          {/* Live Lasso Selection Preview */}
          {effectiveTool === 'lasso' && lassoPoints.length > 1 && (
            <polygon
              points={lassoPoints.map((p) => `${p.x},${p.y}`).join(' ')}
              fill={shapeFill}
              stroke={shapeStroke}
              strokeWidth={2 * invZ}
              strokeDasharray={`${6 / zoom} ${4 / zoom}`}
            />
          )}

          {/* Live Gradient Mask Overlay (Draggable Start/End Pins & New Drag Preview) */}
          {effectiveTool === 'gradient' && activeGradient && (
            <g className="gradient-overlay">
              {(() => {
                const sx = activeGradient.startX * imageWidth;
                const sy = activeGradient.startY * imageHeight;
                const ex = activeGradient.endX * imageWidth;
                const ey = activeGradient.endY * imageHeight;
                const mx = sx + (ex - sx) * activeGradient.midpoint;
                const my = sy + (ey - sy) * activeGradient.midpoint;
                const gStroke = opStrokeColor(activeGradient.op);
                const radDist = Math.hypot(ex - sx, ey - sy);
                return (
                  <>
                    {activeGradient.gradientType === 'radial' && (
                      <circle
                        cx={sx}
                        cy={sy}
                        r={Math.max(4, radDist)}
                        fill="none"
                        stroke={gStroke}
                        strokeWidth={1.4 * invZ}
                        strokeDasharray={`${6 * invZ} ${5 * invZ}`}
                        opacity={0.7}
                      />
                    )}
                    <line
                      x1={sx}
                      y1={sy}
                      x2={ex}
                      y2={ey}
                      stroke={gStroke}
                      strokeWidth={2 * invZ}
                      strokeDasharray={`${5 * invZ} ${4 * invZ}`}
                    />
                    <circle
                      cx={mx}
                      cy={my}
                      r={4.5 * invZ}
                      fill="#ffbe0b"
                      stroke="#090a0e"
                      strokeWidth={1.2 * invZ}
                    />
                    <g
                      style={{ pointerEvents: 'auto', cursor: 'grab' }}
                      onPointerDown={(e) => startGradientPinDrag(e, 'start')}
                    >
                      <title>Drag Gradient Start (White / Center)</title>
                      <circle cx={sx} cy={sy} r={14 * invZ} fill="transparent" />
                      <circle
                        cx={sx}
                        cy={sy}
                        r={7.5 * invZ}
                        fill="#ffffff"
                        stroke={gStroke}
                        strokeWidth={2.2 * invZ}
                      />
                    </g>
                    <g
                      style={{ pointerEvents: 'auto', cursor: 'grab' }}
                      onPointerDown={(e) => startGradientPinDrag(e, 'end')}
                    >
                      <title>Drag Gradient End (Fade Out / Edge)</title>
                      <circle cx={ex} cy={ey} r={14 * invZ} fill="transparent" />
                      <circle
                        cx={ex}
                        cy={ey}
                        r={7.5 * invZ}
                        fill="#0b0d14"
                        stroke={gStroke}
                        strokeWidth={2.2 * invZ}
                      />
                    </g>
                  </>
                );
              })()}
            </g>
          )}

          {effectiveTool === 'gradient' && gradDragRef.current?.pin === 'new' && gradDrawCurrent && (
            <line
              x1={gradDragRef.current.startPt.x}
              y1={gradDragRef.current.startPt.y}
              x2={gradDrawCurrent.x}
              y2={gradDrawCurrent.y}
              stroke={opStrokeColor(gradientOp)}
              strokeWidth={2.2 * invZ}
              strokeDasharray={`${5 * invZ} ${4 * invZ}`}
            />
          )}

          {/* Interactive Bezier Curve Mask Editor */}
          {effectiveTool === 'bezier' && activeBezier && (
            <g className="bezier-overlay">
              {(() => {
                const bStroke = opStrokeColor(activeBezier.op ?? bezierOp);
                const bFill = opFillColor(activeBezier.op ?? bezierOp);
                const nds = activeBezier.nodes;
                const lastNd = nds[nds.length - 1];
                return (
                  <>
                    {bezierSvgPath && (
                      <path
                        d={bezierSvgPath}
                        fill={activeBezier.closed ? bFill : 'none'}
                        stroke={bStroke}
                        strokeWidth={2 * invZ}
                        strokeDasharray={activeBezier.closed ? undefined : `${6 * invZ} ${4 * invZ}`}
                      />
                    )}
                    {/* Rubber-band preview to cursor when path is open */}
                    {!activeBezier.closed && lastNd && cursorPt && (
                      <line
                        x1={lastNd.x * imageWidth}
                        y1={lastNd.y * imageHeight}
                        x2={cursorPt.x}
                        y2={cursorPt.y}
                        stroke={bStroke}
                        strokeWidth={1.2 * invZ}
                        strokeDasharray={`${4 * invZ} ${4 * invZ}`}
                        opacity={0.55}
                      />
                    )}
                    {/* Clickable segment hit targets to insert new curve nodes */}
                    {bezierSegments.map((seg) => (
                      <path
                        key={seg.idx}
                        d={seg.d}
                        fill="none"
                        stroke="transparent"
                        strokeWidth={14 * invZ}
                        style={{ pointerEvents: 'stroke', cursor: 'copy' }}
                        onPointerDown={(e) => handleBezierSegmentClick(e, seg.idx)}
                      />
                    ))}
                    {/* Tangent Handles & Anchor Nodes */}
                    {nds.map((nd, idx) => {
                      const ax = nd.x * imageWidth;
                      const ay = nd.y * imageHeight;
                      const inX = (nd.x + nd.inX) * imageWidth;
                      const inY = (nd.y + nd.inY) * imageHeight;
                      const outX = (nd.x + nd.outX) * imageWidth;
                      const outY = (nd.y + nd.outY) * imageHeight;
                      const isSel = nd.id === selectedBezierNodeId;
                      const showHandles =
                        isSel ||
                        Math.hypot(nd.inX, nd.inY) > 0.002 ||
                        Math.hypot(nd.outX, nd.outY) > 0.002;
                      const isFirstCloseTarget =
                        !activeBezier.closed && nds.length >= 3 && idx === 0;
                      const sz = 9 * invZ;

                      return (
                        <g key={nd.id}>
                          {showHandles && Math.hypot(nd.inX, nd.inY) > 0.001 && (
                            <>
                              <line
                                x1={ax}
                                y1={ay}
                                x2={inX}
                                y2={inY}
                                stroke="#ffbe0b"
                                strokeWidth={1.3 * invZ}
                                opacity={0.85}
                              />
                              <g
                                style={{ pointerEvents: 'auto', cursor: 'grab' }}
                                onPointerDown={(e) => startBezierHandleDrag(e, 'in', nd.id)}
                              >
                                <title>Drag In-Handle (Alt to break symmetry)</title>
                                <circle cx={inX} cy={inY} r={12 * invZ} fill="transparent" />
                                <circle
                                  cx={inX}
                                  cy={inY}
                                  r={4.5 * invZ}
                                  fill="#ffbe0b"
                                  stroke="#090a0e"
                                  strokeWidth={1.4 * invZ}
                                />
                              </g>
                            </>
                          )}
                          {showHandles && Math.hypot(nd.outX, nd.outY) > 0.001 && (
                            <>
                              <line
                                x1={ax}
                                y1={ay}
                                x2={outX}
                                y2={outY}
                                stroke="#ffbe0b"
                                strokeWidth={1.3 * invZ}
                                opacity={0.85}
                              />
                              <g
                                style={{ pointerEvents: 'auto', cursor: 'grab' }}
                                onPointerDown={(e) => startBezierHandleDrag(e, 'out', nd.id)}
                              >
                                <title>Drag Out-Handle (Alt to break symmetry)</title>
                                <circle cx={outX} cy={outY} r={12 * invZ} fill="transparent" />
                                <circle
                                  cx={outX}
                                  cy={outY}
                                  r={4.5 * invZ}
                                  fill="#ffbe0b"
                                  stroke="#090a0e"
                                  strokeWidth={1.4 * invZ}
                                />
                              </g>
                            </>
                          )}
                          {isFirstCloseTarget && (
                            <circle
                              cx={ax}
                              cy={ay}
                              r={10 * invZ}
                              fill="none"
                              stroke="#00f5d4"
                              strokeWidth={1.6 * invZ}
                              opacity={0.75}
                            />
                          )}
                          <g
                            style={{ pointerEvents: 'auto', cursor: 'move' }}
                            onPointerDown={(e) => startBezierHandleDrag(e, 'anchor', nd.id)}
                            onDoubleClick={(e) => {
                              e.stopPropagation();
                              onBezierMutateStart();
                              const toggled = toggleBezierNodeSmooth(
                                activeBezier.nodes,
                                nd.id,
                                activeBezier.closed
                              );
                              onBezierUpdate(toggled, activeBezier.closed, false);
                            }}
                          >
                            <title>
                              {isFirstCloseTarget
                                ? 'Click to Close Path'
                                : 'Drag anchor · Double-click to toggle Smooth/Corner'}
                            </title>
                            <circle cx={ax} cy={ay} r={13 * invZ} fill="transparent" />
                            {nd.smooth ? (
                              <circle
                                cx={ax}
                                cy={ay}
                                r={5.2 * invZ}
                                fill={isSel ? bStroke : '#0b0d14'}
                                stroke={isSel ? '#ffffff' : bStroke}
                                strokeWidth={2 * invZ}
                              />
                            ) : (
                              <rect
                                x={ax - sz / 2}
                                y={ay - sz / 2}
                                width={sz}
                                height={sz}
                                fill={isSel ? bStroke : '#0b0d14'}
                                stroke={isSel ? '#ffffff' : bStroke}
                                strokeWidth={2 * invZ}
                              />
                            )}
                          </g>
                        </g>
                      );
                    })}
                  </>
                );
              })()}
            </g>
          )}

          {/* Interactive 8-Handle Crop Box Overlay */}
          {effectiveTool === 'crop' && (
            <g className="crop-overlay">
              <path
                fillRule="evenodd"
                d={`M 0 0 H ${imageWidth} V ${imageHeight} H 0 Z M ${cx} ${cy} H ${cx + cw} V ${cy + ch} H ${cx} Z`}
                fill="rgba(5, 6, 10, 0.68)"
              />
              <rect
                x={cx}
                y={cy}
                width={cw}
                height={ch}
                fill="transparent"
                stroke="#00f5d4"
                strokeWidth={2 * invZ}
                style={{ pointerEvents: 'auto', cursor: 'move' }}
                onPointerDown={(e) => startCropDrag(e, 'move')}
              />
              {/* Rule of Thirds Grid */}
              <line x1={cx + cw / 3} y1={cy} x2={cx + cw / 3} y2={cy + ch} stroke="rgba(255,255,255,0.28)" strokeWidth={1 * invZ} />
              <line x1={cx + (cw * 2) / 3} y1={cy} x2={cx + (cw * 2) / 3} y2={cy + ch} stroke="rgba(255,255,255,0.28)" strokeWidth={1 * invZ} />
              <line x1={cx} y1={cy + ch / 3} x2={cx + cw} y2={cy + ch / 3} stroke="rgba(255,255,255,0.28)" strokeWidth={1 * invZ} />
              <line x1={cx} y1={cy + (ch * 2) / 3} x2={cx + cw} y2={cy + (ch * 2) / 3} stroke="rgba(255,255,255,0.28)" strokeWidth={1 * invZ} />
              {cropHandles.map((h) => {
                const hs = 10 * invZ;
                return (
                  <g
                    key={h.id}
                    style={{ pointerEvents: 'auto', cursor: h.cursor }}
                    onPointerDown={(e) => startCropDrag(e, h.id)}
                  >
                    <circle cx={h.x} cy={h.y} r={14 * invZ} fill="transparent" />
                    <rect
                      x={h.x - hs / 2}
                      y={h.y - hs / 2}
                      width={hs}
                      height={hs}
                      rx={1.5 * invZ}
                      fill="#00f5d4"
                      stroke="#06080d"
                      strokeWidth={1.6 * invZ}
                    />
                  </g>
                );
              })}
            </g>
          )}

          {/* Interactive Transform Gizmo (Corner Scale Nodes, Rotate Handle & Movable Center Pivot) */}
          {gizmo && (
            <g className="transform-gizmo">
              <polygon
                points={gizmo.corners.map((c) => `${c.x},${c.y}`).join(' ')}
                fill="none"
                stroke="#00f5d4"
                strokeWidth={1.6 * invZ}
                strokeDasharray={`${5 * invZ} ${4 * invZ}`}
              />

              {/* Rotate Stem + Handle */}
              <line
                x1={gizmo.topMid.x}
                y1={gizmo.topMid.y}
                x2={gizmo.rotHandle.x}
                y2={gizmo.rotHandle.y}
                stroke="#00f5d4"
                strokeWidth={1.5 * invZ}
              />
              <g
                style={{ pointerEvents: 'auto', cursor: 'grab' }}
                onPointerDown={(e) => startGizmoHandleDrag(e, 'rotate')}
              >
                <title>Drag to Rotate around Pivot</title>
                <circle
                  cx={gizmo.rotHandle.x}
                  cy={gizmo.rotHandle.y}
                  r={14 * invZ}
                  fill="transparent"
                />
                <circle
                  cx={gizmo.rotHandle.x}
                  cy={gizmo.rotHandle.y}
                  r={7 * invZ}
                  fill="#0b0d14"
                  stroke="#00f5d4"
                  strokeWidth={2 * invZ}
                />
              </g>

              {/* 4 Corner Scale Nodes */}
              {gizmo.corners.map((c, idx) => {
                const hs = 10 * invZ;
                const cursor = idx === 0 || idx === 2 ? 'nwse-resize' : 'nesw-resize';
                return (
                  <g
                    key={idx}
                    style={{ pointerEvents: 'auto', cursor }}
                    onPointerDown={(e) => startGizmoHandleDrag(e, 'scale')}
                  >
                    <title>Drag corner to Scale</title>
                    <circle cx={c.x} cy={c.y} r={14 * invZ} fill="transparent" />
                    <rect
                      x={c.x - hs / 2}
                      y={c.y - hs / 2}
                      width={hs}
                      height={hs}
                      rx={1.5 * invZ}
                      fill="#0b0d14"
                      stroke="#00f5d4"
                      strokeWidth={1.8 * invZ}
                    />
                  </g>
                );
              })}

              {/* Movable Rotation/Scale Pivot Target */}
              <g
                transform={`translate(${gizmo.worldPivot.x}, ${gizmo.worldPivot.y})`}
                style={{ pointerEvents: 'auto', cursor: 'move' }}
                onPointerDown={(e) => startGizmoHandleDrag(e, 'pivot')}
              >
                <title>Drag to move Rotation/Scale Pivot anywhere</title>
                <circle r={15 * invZ} fill="transparent" />
                <circle
                  r={10 * invZ}
                  fill="rgba(11, 13, 20, 0.72)"
                  stroke="#ffbe0b"
                  strokeWidth={1.8 * invZ}
                />
                <line
                  x1={-6 * invZ}
                  y1={0}
                  x2={6 * invZ}
                  y2={0}
                  stroke="#ffbe0b"
                  strokeWidth={1.4 * invZ}
                />
                <line
                  x1={0}
                  y1={-6 * invZ}
                  x2={0}
                  y2={6 * invZ}
                  stroke="#ffbe0b"
                  strokeWidth={1.4 * invZ}
                />
              </g>
            </g>
          )}

          {/* Compare Handle Pill */}
          {compareEnabled && (
            <g transform={`translate(${splitX * imageWidth}, ${imageHeight / 2})`}>
              <circle
                r={15 / Math.max(zoom, 0.35)}
                fill="#0b0c10"
                stroke="#00f5d4"
                strokeWidth={2 / Math.max(zoom, 0.35)}
              />
              <text
                textAnchor="middle"
                dominantBaseline="central"
                fill="#00f5d4"
                fontSize={12 / Math.max(zoom, 0.35)}
                fontFamily="monospace"
              >
                ⇄
              </text>
            </g>
          )}

          {/* Live Eyedropper Loupe */}
          {eyedropperActive && cursorPt && isOverCanvas && liveHoverColor && (
            <g transform={`translate(${cursorPt.x}, ${cursorPt.y})`}>
              <circle
                r={8 * invZ}
                fill="none"
                stroke="#ffffff"
                strokeWidth={2 * invZ}
              />
              <circle
                cx={18 * invZ}
                cy={-18 * invZ}
                r={11 * invZ}
                fill={liveHoverColor}
                stroke="#ffffff"
                strokeWidth={2 * invZ}
              />
              <rect
                x={32 * invZ}
                y={-27 * invZ}
                width={58 * invZ}
                height={18 * invZ}
                rx={4 * invZ}
                fill="rgba(9, 10, 14, 0.9)"
                stroke="rgba(255,255,255,0.22)"
                strokeWidth={1 * invZ}
              />
              <text
                x={61 * invZ}
                y={-18 * invZ}
                textAnchor="middle"
                dominantBaseline="central"
                fill="#eef1f7"
                fontSize={9.5 * invZ}
                fontFamily="monospace"
              >
                {liveHoverColor.toUpperCase()}
              </text>
            </g>
          )}
        </svg>
      </div>

      {eyedropperActive && (
        <div
          className="empty-mask-banner eyedropper-banner"
          onPointerDown={(e) => e.stopPropagation()}
        >
          <span>Eyedropper — click any pixel on the image to capture its color</span>
          <button className="btn xs" onClick={onCancelEyedropper}>
            Cancel (Esc)
          </button>
        </div>
      )}

      {!eyedropperActive && effectiveTool === 'bezier' && activeBezier && !activeBezier.closed && (
        <div className="crop-action-bar" onPointerDown={(e) => e.stopPropagation()}>
          <span className="control-val">
            Bezier path: {activeBezier.nodes.length} pt{activeBezier.nodes.length === 1 ? '' : 's'}
          </span>
          {activeBezier.nodes.length >= 3 && (
            <button
              className="btn xs active"
              onClick={() => {
                onBezierMutateStart();
                onBezierUpdate(activeBezier.nodes, true, false);
              }}
            >
              Close Path (Enter)
            </button>
          )}
          <button className="btn xs" onClick={onCancelBezier}>
            Cancel (Esc)
          </button>
        </div>
      )}

      {!eyedropperActive && effectiveTool === 'crop' && (
        <div className="crop-action-bar" onPointerDown={(e) => e.stopPropagation()}>
          <span className="control-val">
            Crop: {Math.round(cropRect.w * imageWidth)} × {Math.round(cropRect.h * imageHeight)}px
          </span>
          <button className="btn xs" onClick={onCancelCrop}>
            Cancel
          </button>
          <button className="btn xs primary" onClick={onApplyCrop}>
            Apply Crop
          </button>
        </div>
      )}

      {showEmptyMaskBanner && effectiveTool !== 'crop' && !eyedropperActive && !(effectiveTool === 'bezier' && activeBezier && !activeBezier.closed) && (
        <div className="empty-mask-banner" onPointerDown={(e) => e.stopPropagation()}>
          <span>Mask is empty — paint with Brush/Lasso to reveal effects, or</span>
          <button
            className="btn xs active"
            onClick={(e) => {
              e.stopPropagation();
              onApplyToWholeImage?.();
            }}
          >
            Apply to Whole Image
          </button>
        </div>
      )}

      <div className="stage-hud">
        <span>
          {imageWidth}×{imageHeight}px
        </span>
        <span>•</span>
        <span>{Math.round(zoom * 100)}%</span>
        <span>•</span>
        <span>
          {effectiveTool === 'shape' ? `SHAPE (${shapeKind.toUpperCase()})` : effectiveTool.toUpperCase()}
          {effectiveTool === 'brush' || effectiveTool === 'eraser' ? ` (${brushSize}px)` : ''}
          {effectiveTool === 'pen' ? ` (${penSize}px)` : ''}
        </span>
        <span>•</span>
        <span>N: Bezier · D: Grad · C: Crop · V: Transform · G: Outline</span>
      </div>
    </div>
  );
};
