import {
  BezierNode,
  CropRect,
  MaskComponent,
} from '../types';
import { paintShapeMask } from './maskUtils';

interface CachedSourcePixels {
  w: number;
  h: number;
  data: Uint8ClampedArray;
}

const sourcePixelCache = new WeakMap<
  HTMLImageElement | HTMLCanvasElement,
  CachedSourcePixels
>();

let scratchA: HTMLCanvasElement | null = null;
let scratchB: HTMLCanvasElement | null = null;

function getScratchCanvas(slot: 'a' | 'b', w: number, h: number): HTMLCanvasElement {
  let c = slot === 'a' ? scratchA : scratchB;
  if (!c) {
    c = document.createElement('canvas');
    if (slot === 'a') scratchA = c;
    else scratchB = c;
  }
  if (c.width !== w || c.height !== h) {
    c.width = w;
    c.height = h;
  }
  return c;
}

function getSourcePixels(
  source: HTMLImageElement | HTMLCanvasElement,
  w: number,
  h: number
): Uint8ClampedArray {
  const existing = sourcePixelCache.get(source);
  if (existing && existing.w === w && existing.h === h) {
    return existing.data;
  }
  const tmp = document.createElement('canvas');
  tmp.width = w;
  tmp.height = h;
  const ctx = tmp.getContext('2d')!;
  ctx.drawImage(source, 0, 0, w, h);
  const data = ctx.getImageData(0, 0, w, h).data;
  sourcePixelCache.set(source, { w, h, data });
  return data;
}

export function makeMaskComponentId(): string {
  return `mc-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

export function makeBezierNodeId(): string {
  return `bn-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

/**
 * Composites an ordered stack of heterogeneous mask components into targetCanvas.
 * Supports add (max), subtract (attenuate), and intersect (multiply) per component,
 * plus per-component invert, feather blur, and opacity.
 */
export function compositeMaskStack(
  targetCanvas: HTMLCanvasElement,
  maskStack: MaskComponent[] | undefined,
  maskItemCanvases: Map<string, HTMLCanvasElement>,
  baseSource: HTMLImageElement | HTMLCanvasElement
): void {
  if (!maskStack || maskStack.length === 0) return;

  const w = targetCanvas.width;
  const h = targetCanvas.height;
  const tctx = targetCanvas.getContext('2d')!;

  const enabledItems = maskStack.filter((c) => c.enabled);
  if (enabledItems.length === 0) {
    tctx.fillStyle = '#000000';
    tctx.fillRect(0, 0, w, h);
    return;
  }

  const totalPx = w * h;
  const acc = new Uint8ClampedArray(totalPx);
  if (enabledItems[0].op === 'subtract') {
    acc.fill(255);
  }

  const canvasA = getScratchCanvas('a', w, h);
  const ctxA = canvasA.getContext('2d')!;

  for (const comp of enabledItems) {
    ctxA.save();
    ctxA.globalCompositeOperation = 'source-over';
    ctxA.filter = 'none';
    ctxA.fillStyle = '#000000';
    ctxA.fillRect(0, 0, w, h);

    if (comp.kind === 'paint') {
      const paintCanvas = maskItemCanvases.get(comp.id);
      if (paintCanvas) {
        ctxA.drawImage(paintCanvas, 0, 0, w, h);
      }
    } else if (comp.kind === 'luma') {
      const srcData = getSourcePixels(baseSource, w, h);
      const out = ctxA.createImageData(w, h);
      const d = out.data;
      const spread = Math.max(0.04, comp.spread);
      const thr = comp.threshold;
      for (let i = 0; i < srcData.length; i += 4) {
        const lum =
          (0.2126 * srcData[i] + 0.7152 * srcData[i + 1] + 0.0722 * srcData[i + 2]) / 255;
        let m = 0;
        if (comp.mode === 'highlights') {
          m = Math.max(0, Math.min(1, (lum - (thr - spread)) / (spread * 2)));
        } else if (comp.mode === 'shadows') {
          m = Math.max(0, Math.min(1, ((thr + spread) - lum) / (spread * 2)));
        } else {
          m = Math.max(0, 1 - Math.abs(lum - thr) / spread);
        }
        const v = Math.round(m * 255);
        d[i] = v;
        d[i + 1] = v;
        d[i + 2] = v;
        d[i + 3] = 255;
      }
      ctxA.putImageData(out, 0, 0);
    } else if (comp.kind === 'gradient') {
      const sx = comp.startX * w;
      const sy = comp.startY * h;
      const ex = comp.endX * w;
      const ey = comp.endY * h;
      const c0 = comp.reverse ? '#000000' : '#ffffff';
      const c1 = comp.reverse ? '#ffffff' : '#000000';
      const mid = Math.max(0.05, Math.min(0.95, comp.midpoint));

      let grad: CanvasGradient;
      if (comp.gradientType === 'radial') {
        const rad = Math.max(2, Math.hypot(ex - sx, ey - sy));
        grad = ctxA.createRadialGradient(sx, sy, 0, sx, sy, rad);
      } else {
        grad = ctxA.createLinearGradient(sx, sy, ex, ey);
      }
      grad.addColorStop(0, c0);
      grad.addColorStop(mid, '#808080');
      grad.addColorStop(1, c1);
      ctxA.fillStyle = grad;
      ctxA.fillRect(0, 0, w, h);
    } else if (comp.kind === 'shape') {
      paintShapeMask(
        canvasA,
        comp.shapeKind,
        comp.x0 * w,
        comp.y0 * h,
        comp.x1 * w,
        comp.y1 * h,
        false
      );
    } else if (comp.kind === 'bezier') {
      if (comp.nodes.length >= 3) {
        ctxA.fillStyle = '#ffffff';
        ctxA.beginPath();
        const first = comp.nodes[0];
        ctxA.moveTo(first.x * w, first.y * h);
        const count = comp.nodes.length;
        for (let i = 0; i < count; i++) {
          const a = comp.nodes[i];
          const b = comp.nodes[(i + 1) % count];
          if (i === count - 1 && !comp.closed) break;
          ctxA.bezierCurveTo(
            (a.x + a.outX) * w,
            (a.y + a.outY) * h,
            (b.x + b.inX) * w,
            (b.y + b.inY) * h,
            b.x * w,
            b.y * h
          );
        }
        ctxA.closePath();
        ctxA.fill();
      }
    } else if (comp.kind === 'color') {
      const srcData = getSourcePixels(baseSource, w, h);
      const out = ctxA.createImageData(w, h);
      const d = out.data;
      const maxDist = Math.max(8, comp.tolerance * 441.67);
      const feather = maxDist * 0.25;
      for (let i = 0; i < srcData.length; i += 4) {
        const dr = srcData[i] - comp.r;
        const dg = srcData[i + 1] - comp.g;
        const db = srcData[i + 2] - comp.b;
        const dist = Math.sqrt(dr * dr * 0.9 + dg * dg * 1.2 + db * db * 0.9);
        const match = Math.max(
          0,
          Math.min(1, 1 - (dist - (maxDist - feather)) / Math.max(feather, 1))
        );
        const v = Math.round(match * 255);
        d[i] = v;
        d[i + 1] = v;
        d[i + 2] = v;
        d[i + 3] = 255;
      }
      ctxA.putImageData(out, 0, 0);
    }
    ctxA.restore();

    let srcData: Uint8ClampedArray;
    if (comp.feather > 0.5) {
      const canvasB = getScratchCanvas('b', w, h);
      const ctxB = canvasB.getContext('2d')!;
      ctxB.save();
      ctxB.filter = 'none';
      ctxB.fillStyle = '#000000';
      ctxB.fillRect(0, 0, w, h);
      ctxB.filter = `blur(${comp.feather}px)`;
      ctxB.drawImage(canvasA, 0, 0);
      ctxB.restore();
      srcData = ctxB.getImageData(0, 0, w, h).data;
    } else {
      srcData = ctxA.getImageData(0, 0, w, h).data;
    }

    const inv = comp.invert;
    const op = comp.op;
    const opacity = comp.opacity;
    const hasOpacity = opacity < 0.999;

    for (let p = 0; p < totalPx; p++) {
      let v = srcData[p * 4];
      if (inv) v = 255 - v;
      if (hasOpacity) v = Math.round(v * opacity);
      if (op === 'add') {
        if (v > acc[p]) acc[p] = v;
      } else if (op === 'subtract') {
        acc[p] = Math.round(acc[p] * (1 - v / 255));
      } else {
        acc[p] = Math.round((acc[p] * v) / 255);
      }
    }
  }

  const finalImg = tctx.createImageData(w, h);
  const fd = finalImg.data;
  for (let p = 0; p < totalPx; p++) {
    const v = acc[p];
    const idx = p * 4;
    fd[idx] = v;
    fd[idx + 1] = v;
    fd[idx + 2] = v;
    fd[idx + 3] = 255;
  }
  tctx.putImageData(finalImg, 0, 0);
}

/**
 * Generates clean starter Bezier curve shapes in normalized 0..1 coordinates.
 */
export function createPresetBezierNodes(preset: 'oval' | 'roundedRect' | 'arch'): BezierNode[] {
  const k = 0.55228;
  if (preset === 'oval') {
    const cx = 0.5;
    const cy = 0.5;
    const rx = 0.28;
    const ry = 0.3;
    return [
      { id: makeBezierNodeId(), x: cx, y: cy - ry, inX: -rx * k, inY: 0, outX: rx * k, outY: 0, smooth: true },
      { id: makeBezierNodeId(), x: cx + rx, y: cy, inX: 0, inY: -ry * k, outX: 0, outY: ry * k, smooth: true },
      { id: makeBezierNodeId(), x: cx, y: cy + ry, inX: rx * k, inY: 0, outX: -rx * k, outY: 0, smooth: true },
      { id: makeBezierNodeId(), x: cx - rx, y: cy, inX: 0, inY: ry * k, outX: 0, outY: -ry * k, smooth: true },
    ];
  }
  if (preset === 'arch') {
    const h = 0.16;
    return [
      { id: makeBezierNodeId(), x: 0.24, y: 0.8, inX: 0, inY: 0, outX: 0, outY: 0, smooth: false },
      { id: makeBezierNodeId(), x: 0.24, y: 0.44, inX: 0, inY: 0, outX: 0, outY: -h, smooth: true },
      { id: makeBezierNodeId(), x: 0.5, y: 0.18, inX: -h, inY: 0, outX: h, outY: 0, smooth: true },
      { id: makeBezierNodeId(), x: 0.76, y: 0.44, inX: 0, inY: -h, outX: 0, outY: 0, smooth: true },
      { id: makeBezierNodeId(), x: 0.76, y: 0.8, inX: 0, inY: 0, outX: 0, outY: 0, smooth: false },
    ];
  }
  // roundedRect
  const t = 0.08;
  return [
    { id: makeBezierNodeId(), x: 0.22, y: 0.28, inX: 0, inY: t, outX: 0, outY: -t, smooth: true },
    { id: makeBezierNodeId(), x: 0.78, y: 0.28, inX: 0, inY: -t, outX: 0, outY: t, smooth: true },
    { id: makeBezierNodeId(), x: 0.78, y: 0.72, inX: 0, inY: -t, outX: 0, outY: t, smooth: true },
    { id: makeBezierNodeId(), x: 0.22, y: 0.72, inX: 0, inY: t, outX: 0, outY: -t, smooth: true },
  ];
}

/**
 * Exact de Casteljau subdivision on cubic Bezier segment `segIdx -> nextIdx` at parameter `t`.
 */
export function insertBezierNodeOnSegment(
  nodes: BezierNode[],
  segIdx: number,
  t: number,
  closed: boolean
): { nodes: BezierNode[]; insertedId: string } {
  const n = nodes.length;
  if (n < 2) return { nodes, insertedId: '' };
  const nextIdx = (segIdx + 1) % n;
  if (!closed && segIdx >= n - 1) return { nodes, insertedId: '' };

  const a = nodes[segIdx];
  const b = nodes[nextIdx];
  const cl = Math.max(0.05, Math.min(0.95, t));
  const mt = 1 - cl;

  const p0 = { x: a.x, y: a.y };
  const p1 = { x: a.x + a.outX, y: a.y + a.outY };
  const p2 = { x: b.x + b.inX, y: b.y + b.inY };
  const p3 = { x: b.x, y: b.y };

  const q0 = { x: p0.x * mt + p1.x * cl, y: p0.y * mt + p1.y * cl };
  const q1 = { x: p1.x * mt + p2.x * cl, y: p1.y * mt + p2.y * cl };
  const q2 = { x: p2.x * mt + p3.x * cl, y: p2.y * mt + p3.y * cl };

  const r0 = { x: q0.x * mt + q1.x * cl, y: q0.y * mt + q1.y * cl };
  const r1 = { x: q1.x * mt + q2.x * cl, y: q1.y * mt + q2.y * cl };
  const s = { x: r0.x * mt + r1.x * cl, y: r0.y * mt + r1.y * cl };

  const insertedId = makeBezierNodeId();
  const isLinear =
    Math.hypot(a.outX, a.outY) < 0.0005 && Math.hypot(b.inX, b.inY) < 0.0005;

  const inserted: BezierNode = {
    id: insertedId,
    x: s.x,
    y: s.y,
    inX: r0.x - s.x,
    inY: r0.y - s.y,
    outX: r1.x - s.x,
    outY: r1.y - s.y,
    smooth: !isLinear,
  };

  const nextNodes = nodes.map((nd, idx) => {
    if (idx === segIdx) {
      return { ...nd, outX: q0.x - a.x, outY: q0.y - a.y };
    }
    if (idx === nextIdx) {
      return { ...nd, inX: q2.x - b.x, inY: q2.y - b.y };
    }
    return nd;
  });
  nextNodes.splice(segIdx + 1, 0, inserted);
  return { nodes: nextNodes, insertedId };
}

/**
 * Toggles a Bezier anchor between sharp corner and smooth tangent handles.
 */
export function toggleBezierNodeSmooth(
  nodes: BezierNode[],
  nodeId: string,
  closed: boolean
): BezierNode[] {
  const idx = nodes.findIndex((n) => n.id === nodeId);
  if (idx === -1) return nodes;
  const target = nodes[idx];
  const hasHandles =
    Math.hypot(target.inX, target.inY) > 0.002 ||
    Math.hypot(target.outX, target.outY) > 0.002;

  if (target.smooth && hasHandles) {
    return nodes.map((nd) =>
      nd.id === nodeId ? { ...nd, inX: 0, inY: 0, outX: 0, outY: 0, smooth: false } : nd
    );
  }

  const count = nodes.length;
  const prev =
    idx > 0
      ? nodes[idx - 1]
      : closed && count > 1
        ? nodes[count - 1]
        : target;
  const next =
    idx < count - 1
      ? nodes[idx + 1]
      : closed && count > 1
        ? nodes[0]
        : target;

  const dx = next.x - prev.x;
  const dy = next.y - prev.y;
  return nodes.map((nd) =>
    nd.id === nodeId
      ? {
          ...nd,
          inX: -dx * 0.22,
          inY: -dy * 0.22,
          outX: dx * 0.22,
          outY: dy * 0.22,
          smooth: true,
        }
      : nd
  );
}

/**
 * Crops any HTMLImageElement or HTMLCanvasElement to exact integer pixel bounds.
 */
export function cropCanvasRegion(
  source: HTMLImageElement | HTMLCanvasElement,
  x: number,
  y: number,
  w: number,
  h: number,
  fillBg?: string
): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  if (fillBg) {
    ctx.fillStyle = fillBg;
    ctx.fillRect(0, 0, w, h);
  }
  ctx.drawImage(source, x, y, w, h, 0, 0, w, h);
  return c;
}

/**
 * Remaps normalized coordinates inside a layer's MaskStack when the document is cropped.
 */
export function remapMaskStackForCrop(
  stack: MaskComponent[] | undefined,
  crop: CropRect
): MaskComponent[] | undefined {
  if (!stack) return stack;
  const invW = 1 / Math.max(crop.w, 0.001);
  const invH = 1 / Math.max(crop.h, 0.001);

  return stack.map((comp) => {
    if (comp.kind === 'gradient') {
      return {
        ...comp,
        startX: (comp.startX - crop.x) * invW,
        startY: (comp.startY - crop.y) * invH,
        endX: (comp.endX - crop.x) * invW,
        endY: (comp.endY - crop.y) * invH,
      };
    }
    if (comp.kind === 'shape') {
      return {
        ...comp,
        x0: (comp.x0 - crop.x) * invW,
        y0: (comp.y0 - crop.y) * invH,
        x1: (comp.x1 - crop.x) * invW,
        y1: (comp.y1 - crop.y) * invH,
      };
    }
    if (comp.kind === 'bezier') {
      return {
        ...comp,
        nodes: comp.nodes.map((nd) => ({
          ...nd,
          x: (nd.x - crop.x) * invW,
          y: (nd.y - crop.y) * invH,
          inX: nd.inX * invW,
          inY: nd.inY * invH,
          outX: nd.outX * invW,
          outY: nd.outY * invH,
        })),
      };
    }
    return comp;
  });
}
