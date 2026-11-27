import { ShapeKind } from '../types';

/**
 * Offscreen 2D canvas helpers for mask painting, extensible shapes, lasso,
 * luminance auto-masking, color-range selection, copy/paste, and color pen drawing.
 */

export function createMaskCanvas(width: number, height: number, fillWhite = false): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = width;
  c.height = height;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = fillWhite ? '#ffffff' : '#000000';
  ctx.fillRect(0, 0, width, height);
  return c;
}

export function createPaintCanvas(width: number, height: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = width;
  c.height = height;
  return c;
}

export function resizeMaskCanvas(existing: HTMLCanvasElement, width: number, height: number): HTMLCanvasElement {
  if (existing.width === width && existing.height === height) return existing;
  const next = document.createElement('canvas');
  next.width = width;
  next.height = height;
  const ctx = next.getContext('2d')!;
  ctx.drawImage(existing, 0, 0, width, height);
  return next;
}

export function copyMaskCanvas(source: HTMLCanvasElement): HTMLCanvasElement {
  const copy = document.createElement('canvas');
  copy.width = source.width;
  copy.height = source.height;
  copy.getContext('2d')!.drawImage(source, 0, 0);
  return copy;
}

export function pasteMaskCanvas(target: HTMLCanvasElement, clipboard: HTMLCanvasElement): void {
  const ctx = target.getContext('2d')!;
  ctx.clearRect(0, 0, target.width, target.height);
  ctx.drawImage(clipboard, 0, 0, target.width, target.height);
}

export function fillMaskCanvas(canvas: HTMLCanvasElement, value: 'white' | 'black'): void {
  const ctx = canvas.getContext('2d')!;
  ctx.globalCompositeOperation = 'source-over';
  ctx.fillStyle = value === 'white' ? '#ffffff' : '#000000';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
}

export function clearPaintCanvas(canvas: HTMLCanvasElement): void {
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
}

export function invertMaskCanvas(canvas: HTMLCanvasElement): void {
  const ctx = canvas.getContext('2d')!;
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const v = 255 - d[i];
    d[i] = v;
    d[i + 1] = v;
    d[i + 2] = v;
    d[i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
}

export function paintDemoSpotlightMask(canvas: HTMLCanvasElement): void {
  const ctx = canvas.getContext('2d')!;
  const { width: w, height: h } = canvas;
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, w, h);

  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.moveTo(w * 0.42, 0);
  ctx.lineTo(w, 0);
  ctx.lineTo(w, h);
  ctx.lineTo(w * 0.22, h);
  ctx.closePath();
  ctx.fill();
}

export function paintBrushDab(
  canvas: HTMLCanvasElement,
  x: number,
  y: number,
  radius: number,
  hardness: number,
  erase: boolean
): void {
  const ctx = canvas.getContext('2d')!;
  const r = Math.max(1, radius);
  const inner = Math.max(0, Math.min(0.98, hardness)) * r;
  const col = erase ? '0,0,0' : '255,255,255';

  const g = ctx.createRadialGradient(x, y, inner, x, y, r);
  g.addColorStop(0, `rgba(${col}, 1)`);
  g.addColorStop(1, `rgba(${col}, 0)`);

  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
}

export function paintBrushSegment(
  canvas: HTMLCanvasElement,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  radius: number,
  hardness: number,
  erase: boolean
): void {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const dist = Math.hypot(dx, dy);
  const step = Math.max(1.5, radius * 0.2);
  const steps = Math.max(1, Math.ceil(dist / step));
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    paintBrushDab(canvas, x0 + dx * t, y0 + dy * t, radius, hardness, erase);
  }
}

/**
 * Colored Pen drawing on a transparent RGBA paint canvas.
 */
function hexToRgbTuple(hex: string): [number, number, number] {
  const c = hex.replace('#', '');
  const full = c.length === 3 ? c.split('').map((x) => x + x).join('') : c.padEnd(6, '0');
  const n = parseInt(full, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function paintColorPenDab(
  canvas: HTMLCanvasElement,
  x: number,
  y: number,
  radius: number,
  colorHex: string,
  opacity: number,
  hardness: number,
  erase: boolean
): void {
  const ctx = canvas.getContext('2d')!;
  const r = Math.max(1, radius);
  const inner = Math.max(0, Math.min(0.98, hardness)) * r;
  ctx.save();
  if (erase) {
    ctx.globalCompositeOperation = 'destination-out';
    const g = ctx.createRadialGradient(x, y, inner, x, y, r);
    g.addColorStop(0, `rgba(0,0,0,${opacity})`);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
  } else {
    ctx.globalCompositeOperation = 'source-over';
    const [cr, cg, cb] = hexToRgbTuple(colorHex);
    const g = ctx.createRadialGradient(x, y, inner, x, y, r);
    g.addColorStop(0, `rgba(${cr},${cg},${cb},${opacity})`);
    g.addColorStop(1, `rgba(${cr},${cg},${cb},0)`);
    ctx.fillStyle = g;
  }
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

export function paintColorPenSegment(
  canvas: HTMLCanvasElement,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  radius: number,
  colorHex: string,
  opacity: number,
  hardness: number,
  erase: boolean
): void {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const dist = Math.hypot(dx, dy);
  const step = Math.max(1.2, radius * 0.18);
  const steps = Math.max(1, Math.ceil(dist / step));
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    paintColorPenDab(canvas, x0 + dx * t, y0 + dy * t, radius, colorHex, opacity, hardness, erase);
  }
}

/**
 * Generates polygon vertices for extensible shapes inside bounding box (x0,y0)-(x1,y1).
 */
export function getShapePolygonPoints(
  shape: ShapeKind,
  x0: number,
  y0: number,
  x1: number,
  y1: number
): Array<{ x: number; y: number }> {
  const left = Math.min(x0, x1);
  const right = Math.max(x0, x1);
  const top = Math.min(y0, y1);
  const bottom = Math.max(y0, y1);
  const w = right - left;
  const h = bottom - top;
  const cx = (left + right) / 2;
  const cy = (top + bottom) / 2;

  if (shape === 'rect') {
    return [
      { x: left, y: top },
      { x: right, y: top },
      { x: right, y: bottom },
      { x: left, y: bottom },
    ];
  }
  if (shape === 'triangle') {
    return [
      { x: cx, y: top },
      { x: right, y: bottom },
      { x: left, y: bottom },
    ];
  }
  if (shape === 'diamond') {
    return [
      { x: cx, y: top },
      { x: right, y: cy },
      { x: cx, y: bottom },
      { x: left, y: cy },
    ];
  }
  if (shape === 'trapezoid') {
    return [
      { x: left + w * 0.2, y: top },
      { x: right - w * 0.2, y: top },
      { x: right, y: bottom },
      { x: left, y: bottom },
    ];
  }
  if (shape === 'star') {
    const pts: Array<{ x: number; y: number }> = [];
    const rxOuter = w / 2;
    const ryOuter = h / 2;
    const rxInner = rxOuter * 0.42;
    const ryInner = ryOuter * 0.42;
    for (let i = 0; i < 10; i++) {
      const angle = -Math.PI / 2 + (i * Math.PI) / 5;
      const rx = i % 2 === 0 ? rxOuter : rxInner;
      const ry = i % 2 === 0 ? ryOuter : ryInner;
      pts.push({ x: cx + Math.cos(angle) * rx, y: cy + Math.sin(angle) * ry });
    }
    return pts;
  }
  return [];
}

export function paintShapeMask(
  canvas: HTMLCanvasElement,
  shape: ShapeKind,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  erase: boolean
): void {
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = erase ? '#000000' : '#ffffff';

  if (shape === 'ellipse') {
    const cx = (x0 + x1) / 2;
    const cy = (y0 + y1) / 2;
    const rx = Math.abs(x1 - x0) / 2;
    const ry = Math.abs(y1 - y0) / 2;
    if (rx < 1 || ry < 1) return;
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();
    return;
  }

  const pts = getShapePolygonPoints(shape, x0, y0, x1, y1);
  if (pts.length < 3) return;
  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length; i++) {
    ctx.lineTo(pts[i].x, pts[i].y);
  }
  ctx.closePath();
  ctx.fill();
}

export function paintLassoMask(
  canvas: HTMLCanvasElement,
  points: Array<{ x: number; y: number }>,
  erase: boolean
): void {
  if (points.length < 3) return;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = erase ? '#000000' : '#ffffff';
  ctx.beginPath();
  ctx.moveTo(points[0].x, points[0].y);
  for (let i = 1; i < points.length; i++) {
    ctx.lineTo(points[i].x, points[i].y);
  }
  ctx.closePath();
  ctx.fill();
}

export function generateLuminanceMask(
  maskCanvas: HTMLCanvasElement,
  source: HTMLImageElement | HTMLCanvasElement,
  mode: 'highlights' | 'shadows' | 'midtones',
  threshold = 0.5
): void {
  const w = maskCanvas.width;
  const h = maskCanvas.height;
  const tmp = document.createElement('canvas');
  tmp.width = w;
  tmp.height = h;
  const tctx = tmp.getContext('2d')!;
  tctx.drawImage(source, 0, 0, w, h);
  const srcData = tctx.getImageData(0, 0, w, h).data;

  const mctx = maskCanvas.getContext('2d')!;
  const out = mctx.createImageData(w, h);
  const d = out.data;

  for (let i = 0; i < srcData.length; i += 4) {
    const lum = (0.2126 * srcData[i] + 0.7152 * srcData[i + 1] + 0.0722 * srcData[i + 2]) / 255;
    let m = 0;
    if (mode === 'highlights') {
      m = Math.max(0, Math.min(1, (lum - (threshold - 0.15)) / 0.3));
    } else if (mode === 'shadows') {
      m = Math.max(0, Math.min(1, ((threshold + 0.15) - lum) / 0.3));
    } else {
      m = Math.max(0, 1 - Math.abs(lum - threshold) * 3.2);
    }
    const v = Math.round(m * 255);
    d[i] = v;
    d[i + 1] = v;
    d[i + 2] = v;
    d[i + 3] = 255;
  }
  mctx.putImageData(out, 0, 0);
}

export function samplePixelColor(
  source: HTMLImageElement | HTMLCanvasElement,
  canvasWidth: number,
  canvasHeight: number,
  x: number,
  y: number
): { r: number; g: number; b: number; hex: string } {
  const tmp = document.createElement('canvas');
  tmp.width = canvasWidth;
  tmp.height = canvasHeight;
  const ctx = tmp.getContext('2d')!;
  ctx.drawImage(source, 0, 0, canvasWidth, canvasHeight);
  const px = Math.max(0, Math.min(canvasWidth - 1, Math.round(x)));
  const py = Math.max(0, Math.min(canvasHeight - 1, Math.round(y)));
  const data = ctx.getImageData(px, py, 1, 1).data;
  const r = data[0];
  const g = data[1];
  const b = data[2];
  const hex =
    '#' +
    [r, g, b]
      .map((v) => v.toString(16).padStart(2, '0'))
      .join('');
  return { r, g, b, hex };
}

export function applyColorRangeMask(
  maskCanvas: HTMLCanvasElement,
  source: HTMLImageElement | HTMLCanvasElement,
  target: { r: number; g: number; b: number },
  tolerance: number,
  mode: 'replace' | 'add' | 'subtract'
): void {
  const w = maskCanvas.width;
  const h = maskCanvas.height;
  const tmp = document.createElement('canvas');
  tmp.width = w;
  tmp.height = h;
  const tctx = tmp.getContext('2d')!;
  tctx.drawImage(source, 0, 0, w, h);
  const srcData = tctx.getImageData(0, 0, w, h).data;

  const mctx = maskCanvas.getContext('2d')!;
  const existing = mctx.getImageData(0, 0, w, h);
  const d = existing.data;

  const maxDist = Math.max(8, tolerance * 441.67);
  const feather = maxDist * 0.25;

  for (let i = 0; i < srcData.length; i += 4) {
    const dr = srcData[i] - target.r;
    const dg = srcData[i + 1] - target.g;
    const db = srcData[i + 2] - target.b;
    const dist = Math.sqrt(dr * dr * 0.9 + dg * dg * 1.2 + db * db * 0.9);
    const match = Math.max(0, Math.min(1, 1 - (dist - (maxDist - feather)) / Math.max(feather, 1)));
    const matchByte = Math.round(match * 255);

    let nextVal = matchByte;
    if (mode === 'add') {
      nextVal = Math.max(d[i], matchByte);
    } else if (mode === 'subtract') {
      nextVal = Math.max(0, d[i] - matchByte);
    }

    d[i] = nextVal;
    d[i + 1] = nextVal;
    d[i + 2] = nextVal;
    d[i + 3] = 255;
  }
  mctx.putImageData(existing, 0, 0);
}

/**
 * Fast check for whether a mask canvas is completely empty (all black).
 */
export function isMaskCanvasEmpty(maskCanvas: HTMLCanvasElement): boolean {
  const ctx = maskCanvas.getContext('2d');
  if (!ctx) return true;
  const data = ctx.getImageData(0, 0, maskCanvas.width, maskCanvas.height).data;
  // Sample every 4th pixel for speed
  for (let i = 0; i < data.length; i += 16) {
    if (data[i] > 8) return false;
  }
  return true;
}
