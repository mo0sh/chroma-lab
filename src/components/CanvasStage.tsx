import React, { useRef, useState, useCallback, useEffect } from 'react';
import { LayerTransform, MaskTool, ShapeKind } from '../types';
import { getShapePolygonPoints } from '../engine/maskUtils';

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

interface CanvasStageProps {
  canvasRef: React.RefObject<HTMLCanvasElement>;
  imageWidth: number;
  imageHeight: number;
  zoom: number;
  setZoom: React.Dispatch<React.SetStateAction<number>>;
  pan: Point;
  setPan: React.Dispatch<React.SetStateAction<Point>>;
  tool: MaskTool;
  shapeKind: ShapeKind;
  shapeSubtract: boolean;
  brushSize: number;
  penSize: number;
  penColor: string;
  penErase: boolean;
  compareEnabled: boolean;
  splitX: number;
  setSplitX: (x: number) => void;
  spaceHeld: boolean;

  activeTransform: LayerTransform | null;
  activeLayerSourceSize: { width: number; height: number } | null;
  onTransformStart?: () => void;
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
  shapeSubtract,
  brushSize,
  penSize,
  penColor,
  penErase,
  compareEnabled,
  splitX,
  setSplitX,
  spaceHeld,
  activeTransform,
  activeLayerSourceSize,
  onTransformStart,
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

  const lastPtRef = useRef<Point | null>(null);
  const gizmoDragRef = useRef<GizmoDragState | null>(null);
  const panStartRef = useRef<{ x: number; y: number; px: number; py: number } | null>(null);
  const shapeStartRef = useRef<Point | null>(null);
  const [shapeCurrent, setShapeCurrent] = useState<Point | null>(null);
  const [lassoPoints, setLassoPoints] = useState<Point[]>([]);

  const effectiveTool: MaskTool = spaceHeld ? 'pan' : tool;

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

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button === 1 || effectiveTool === 'pan') {
      e.currentTarget.setPointerCapture(e.pointerId);
      setIsPanning(true);
      panStartRef.current = { x: e.clientX, y: e.clientY, px: pan.x, py: pan.y };
      return;
    }

    const pt = clientToImage(e.clientX, e.clientY);
    if (!pt) return;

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
      setIsOverCanvas(pt.x >= 0 && pt.x <= imageWidth && pt.y >= 0 && pt.y <= imageHeight);
    } else {
      setIsOverCanvas(false);
    }

    if (isDraggingSplit && pt) {
      setSplitX(Math.max(0.02, Math.min(0.98, pt.x / imageWidth)));
      return;
    }

    if (!isDragging || !pt) return;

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

    if (effectiveTool === 'transform') {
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
    isPanning || effectiveTool === 'pan'
      ? isPanning
        ? 'grabbing'
        : 'grab'
      : effectiveTool === 'transform'
        ? 'move'
        : usesCustomRing
          ? 'none'
          : 'crosshair';

  const shapeStroke = shapeSubtract ? '#ff2a5f' : '#00f5d4';
  const shapeFill = shapeSubtract ? 'rgba(255,42,95,0.18)' : 'rgba(0,245,212,0.18)';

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

  return (
    <div
      ref={containerRef}
      className="stage-container"
      style={{ cursor: containerCursor }}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerLeave={() => {
        setCursorPt(null);
        setIsOverCanvas(false);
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
        </svg>
      </div>

      {showEmptyMaskBanner && (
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
        <span>X: Brush/Eraser · P: Pen · S: Shape · V: Transform · G: Outline</span>
      </div>
    </div>
  );
};
