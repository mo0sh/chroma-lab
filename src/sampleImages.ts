import { ImageAsset } from './types';

/**
 * Generates crisp, high-contrast procedural photographic-style scenes
 * so users can experiment with masks, pixelation, and negative-film shaders immediately.
 */
export function createSampleImages(): ImageAsset[] {
  return [
    buildNeonArchitectureSample(),
    buildBotanicalStudioSample(),
    buildPrismPortraitSample(),
  ];
}

function buildNeonArchitectureSample(): ImageAsset {
  const w = 1280;
  const h = 860;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  // Rich twilight sky gradient
  const sky = ctx.createLinearGradient(0, 0, w * 0.8, h);
  sky.addColorStop(0, '#0f172a');
  sky.addColorStop(0.35, '#3b1d5e');
  sky.addColorStop(0.68, '#be3455');
  sky.addColorStop(1, '#f59e0b');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, w, h);

  // Glowing sun/moon orb
  const sun = ctx.createRadialGradient(w * 0.64, h * 0.34, 20, w * 0.64, h * 0.34, 240);
  sun.addColorStop(0, '#fffbeb');
  sun.addColorStop(0.35, '#fde047');
  sun.addColorStop(0.7, 'rgba(249, 115, 22, 0.45)');
  sun.addColorStop(1, 'rgba(249, 115, 22, 0)');
  ctx.fillStyle = sun;
  ctx.beginPath();
  ctx.arc(w * 0.64, h * 0.34, 240, 0, Math.PI * 2);
  ctx.fill();

  // Architectural brutalist monoliths with lit facades & shadows
  const buildings = [
    { x: 60, y: 240, bw: 210, bh: 620, c1: '#1e293b', c2: '#0f172a', accent: '#38bdf8' },
    { x: 240, y: 140, bw: 230, bh: 720, c1: '#312e81', c2: '#111827', accent: '#f43f5e' },
    { x: 450, y: 310, bw: 190, bh: 550, c1: '#1e1b4b', c2: '#090d16', accent: '#facc15' },
    { x: 760, y: 180, bw: 260, bh: 680, c1: '#172554', c2: '#020617', accent: '#2dd4bf' },
    { x: 990, y: 290, bw: 240, bh: 570, c1: '#3b0764', c2: '#0f172a', accent: '#fb7185' },
  ];

  for (const b of buildings) {
    const g = ctx.createLinearGradient(b.x, b.y, b.x + b.bw, b.y + b.bh);
    g.addColorStop(0, b.c1);
    g.addColorStop(1, b.c2);
    ctx.fillStyle = g;
    ctx.fillRect(b.x, b.y, b.bw, b.bh);

    // Side rim light
    ctx.fillStyle = b.accent;
    ctx.globalAlpha = 0.7;
    ctx.fillRect(b.x, b.y, 7, b.bh);
    ctx.globalAlpha = 1;

    // Illuminated window grid
    const cols = Math.floor((b.bw - 36) / 28);
    const rows = Math.floor((b.bh - 60) / 34);
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const seed = Math.sin(b.x * 12.9 + r * 78.2 + c * 43.1) * 43758.5;
        const frac = seed - Math.floor(seed);
        if (frac > 0.38) {
          ctx.fillStyle = frac > 0.82 ? '#fef08a' : frac > 0.62 ? b.accent : '#e2e8f0';
          ctx.globalAlpha = 0.25 + frac * 0.7;
          ctx.fillRect(b.x + 22 + c * 28, b.y + 28 + r * 34, 16, 20);
        }
      }
    }
    ctx.globalAlpha = 1;
  }

  // Reflective water / wet street foreground
  const waterY = h * 0.74;
  ctx.fillStyle = 'rgba(2, 6, 23, 0.75)';
  ctx.fillRect(0, waterY, w, h - waterY);
  for (let i = 0; i < 48; i++) {
    const ry = waterY + (i / 48) * (h - waterY);
    const rx = (Math.sin(i * 1.9) * 0.4 + 0.5) * w;
    const rw = 80 + (i * 19) % 240;
    ctx.fillStyle = i % 3 === 0 ? '#f43f5e' : i % 3 === 1 ? '#38bdf8' : '#fde047';
    ctx.globalAlpha = 0.25 + (i % 5) * 0.1;
    ctx.fillRect(rx - rw / 2, ry, rw, 3);
  }
  ctx.globalAlpha = 1;

  return {
    id: 'sample-arch',
    name: 'Twilight Brutalism',
    width: w,
    height: h,
    source: canvas,
    thumbnailUrl: canvas.toDataURL('image/jpeg', 0.6),
  };
}

function buildBotanicalStudioSample(): ImageAsset {
  const w = 1280;
  const h = 860;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  // Studio backdrop
  const bg = ctx.createRadialGradient(w * 0.5, h * 0.45, 60, w * 0.5, h * 0.5, 760);
  bg.addColorStop(0, '#fef3c7');
  bg.addColorStop(0.55, '#d97706');
  bg.addColorStop(1, '#1c1917');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  // Diagonal dramatic window shadow stripes
  ctx.save();
  ctx.fillStyle = 'rgba(15, 23, 42, 0.35)';
  for (let i = -3; i < 10; i++) {
    ctx.beginPath();
    ctx.moveTo(i * 180, 0);
    ctx.lineTo(i * 180 + 70, 0);
    ctx.lineTo(i * 180 - 190, h);
    ctx.lineTo(i * 180 - 260, h);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();

  // Layered sculptural botanical fronds & blooms
  const drawLeaf = (cx: number, cy: number, angle: number, len: number, wid: number, c1: string, c2: string) => {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(angle);
    const g = ctx.createLinearGradient(0, 0, len, 0);
    g.addColorStop(0, c1);
    g.addColorStop(1, c2);
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.bezierCurveTo(len * 0.35, -wid, len * 0.75, -wid * 0.6, len, 0);
    ctx.bezierCurveTo(len * 0.75, wid * 0.6, len * 0.35, wid, 0, 0);
    ctx.fill();

    // Central vein
    ctx.strokeStyle = 'rgba(255,255,255,0.35)';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(len * 0.92, 0);
    ctx.stroke();
    ctx.restore();
  };

  const cx = w * 0.5;
  const cy = h * 0.88;
  drawLeaf(cx, cy, -2.3, 520, 110, '#064e3b', '#10b981');
  drawLeaf(cx, cy, -1.9, 640, 125, '#065f46', '#34d399');
  drawLeaf(cx, cy, -1.55, 680, 130, '#047857', '#6ee7b7');
  drawLeaf(cx, cy, -1.15, 600, 120, '#0f766e', '#2dd4bf');
  drawLeaf(cx, cy, -0.78, 500, 105, '#115e59', '#14b8a6');

  // High-contrast crimson/coral flowers
  const flowers = [
    { x: w * 0.34, y: h * 0.38, r: 95, c: '#e11d48' },
    { x: w * 0.56, y: h * 0.28, r: 115, c: '#f43f5e' },
    { x: w * 0.68, y: h * 0.54, r: 85, c: '#fb7185' },
  ];
  for (const f of flowers) {
    for (let p = 0; p < 8; p++) {
      const a = (p / 8) * Math.PI * 2;
      ctx.save();
      ctx.translate(f.x, f.y);
      ctx.rotate(a);
      const pg = ctx.createRadialGradient(f.r * 0.4, 0, 5, f.r * 0.45, 0, f.r * 0.75);
      pg.addColorStop(0, '#fff1f2');
      pg.addColorStop(0.4, f.c);
      pg.addColorStop(1, '#4c0519');
      ctx.fillStyle = pg;
      ctx.beginPath();
      ctx.ellipse(f.r * 0.52, 0, f.r * 0.55, f.r * 0.28, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
    ctx.fillStyle = '#fde047';
    ctx.beginPath();
    ctx.arc(f.x, f.y, f.r * 0.22, 0, Math.PI * 2);
    ctx.fill();
  }

  return {
    id: 'sample-botanical',
    name: 'Botanical Contrast',
    width: w,
    height: h,
    source: canvas,
    thumbnailUrl: canvas.toDataURL('image/jpeg', 0.6),
  };
}

function buildPrismPortraitSample(): ImageAsset {
  const w = 1280;
  const h = 860;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  // Deep studio gradient
  const bg = ctx.createLinearGradient(0, 0, w, h);
  bg.addColorStop(0, '#020617');
  bg.addColorStop(0.5, '#1e1b4b');
  bg.addColorStop(1, '#0f172a');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  // Chromatic studio gel lights
  const gels = [
    { x: w * 0.25, y: h * 0.4, r: 440, c: 'rgba(236, 72, 153, 0.65)' },
    { x: w * 0.75, y: h * 0.45, r: 460, c: 'rgba(6, 182, 212, 0.65)' },
    { x: w * 0.5, y: h * 0.75, r: 380, c: 'rgba(245, 158, 11, 0.5)' },
  ];
  for (const g of gels) {
    const rg = ctx.createRadialGradient(g.x, g.y, 10, g.x, g.y, g.r);
    rg.addColorStop(0, g.c);
    rg.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = rg;
    ctx.fillRect(0, 0, w, h);
  }

  // Sculptural geometric bust / optical spheres for vivid color play
  const drawSphere = (x: number, y: number, r: number, hi: string, mid: string, dark: string) => {
    const sg = ctx.createRadialGradient(x - r * 0.35, y - r * 0.35, r * 0.08, x, y, r);
    sg.addColorStop(0, hi);
    sg.addColorStop(0.45, mid);
    sg.addColorStop(1, dark);
    ctx.fillStyle = sg;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  };

  drawSphere(w * 0.5, h * 0.46, 230, '#ffffff', '#6366f1', '#020617');
  drawSphere(w * 0.3, h * 0.62, 140, '#fef08a', '#ec4899', '#3b0764');
  drawSphere(w * 0.71, h * 0.34, 120, '#ecfeff', '#06b6d4', '#083344');

  // Optical prism glass bars
  ctx.save();
  ctx.globalCompositeOperation = 'screen';
  for (let i = 0; i < 9; i++) {
    ctx.fillStyle = `hsla(${i * 38}, 95%, 60%, 0.28)`;
    ctx.fillRect(140 + i * 115, 110 + (i % 3) * 55, 58, 620);
  }
  ctx.restore();

  return {
    id: 'sample-prism',
    name: 'Chromatic Spheres',
    width: w,
    height: h,
    source: canvas,
    thumbnailUrl: canvas.toDataURL('image/jpeg', 0.6),
  };
}
