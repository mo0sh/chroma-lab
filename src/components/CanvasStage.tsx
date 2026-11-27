import React, { useRef, useState, useCallback, useEffect } from 'react';
import { MaskTool, ShapeKind } from '../types';
import { getShapePolygonPoints } from '../engine/maskUtils';

interface Point {
  x: number;
  y: number;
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
  onLayerMoveDelta: (dxNorm: number, dyNorm: number) => void;
  onDropFiles: (files: FileList) => void;
  showEmptyMaskBanner?: boolean;
  onApplyToWholeImage?: () => void;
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
  onStrokeStart,
  onStrokeMove,
  onStrokeEnd,
  onPenStart,
  onPenMove,
  onPenEnd,
  onShapeComplete,
  onColorRangePick,
  onLayerMoveDelta,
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

    if (effectiveTool === 'move') {
      lastPtRef.current = pt;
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

    if (effectiveTool === 'move') {
      if (lastPtRef.current) {
        const dxNorm = (pt.x - lastPtRef.current.x) / imageWidth;
        const dyNorm = (pt.y - lastPtRef.current.y) / imageHeight;
        onLayerMoveDelta(dxNorm, dyNorm);
      }
      lastPtRef.current = pt;
    } else if (effectiveTool === 'brush' || effectiveTool === 'eraser') {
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

    if (effectiveTool === 'move') {
      lastPtRef.current = null;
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
      : effectiveTool === 'move'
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
              strokeWidth={1.6 / Math.max(zoom, 0.25)}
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
              strokeWidth={1.8 / Math.max(zoom, 0.25)}
            />
          )}

          {/* Live Shape Preview (Ellipse or Extensible Polygon) */}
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
                strokeWidth={2 / Math.max(zoom, 0.25)}
                strokeDasharray={`${6 / zoom} ${4 / zoom}`}
              />
            )}

          {effectiveTool === 'shape' && shapePreviewPts.length >= 3 && (
            <polygon
              points={shapePreviewPts.map((p) => `${p.x},${p.y}`).join(' ')}
              fill={shapeFill}
              stroke={shapeStroke}
              strokeWidth={2 / Math.max(zoom, 0.25)}
              strokeDasharray={`${6 / zoom} ${4 / zoom}`}
            />
          )}

          {/* Live Lasso Selection Preview */}
          {effectiveTool === 'lasso' && lassoPoints.length > 1 && (
            <polygon
              points={lassoPoints.map((p) => `${p.x},${p.y}`).join(' ')}
              fill={shapeFill}
              stroke={shapeStroke}
              strokeWidth={2 / Math.max(zoom, 0.25)}
              strokeDasharray={`${6 / zoom} ${4 / zoom}`}
            />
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
        <div
          className="empty-mask-banner"
          onPointerDown={(e) => e.stopPropagation()}
        >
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
        <span>X: Brush/Eraser · P: Pen · S: Shape · W: Color · G: Outline</span>
      </div>
    </div>
  );
};
