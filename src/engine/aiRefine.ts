const API_KEY_STORAGE = 'chromalab.geminiApiKey.v1';

export function getStoredGeminiApiKey(): string {
  try {
    return localStorage.getItem(API_KEY_STORAGE) || '';
  } catch {
    return '';
  }
}

export function setStoredGeminiApiKey(key: string): void {
  try {
    if (key.trim()) localStorage.setItem(API_KEY_STORAGE, key.trim());
    else localStorage.removeItem(API_KEY_STORAGE);
  } catch {
    // ignore storage errors
  }
}

export async function checkServerHasEnvKey(): Promise<boolean> {
  try {
    const res = await fetch('/api/gemini-status');
    if (!res.ok) return false;
    const json = (await res.json()) as { hasEnvKey?: boolean };
    return Boolean(json.hasEnvKey);
  } catch {
    return false;
  }
}

function canvasHasNonZeroMask(maskCanvas: HTMLCanvasElement): boolean {
  const ctx = maskCanvas.getContext('2d')!;
  const data = ctx.getImageData(0, 0, maskCanvas.width, maskCanvas.height).data;
  for (let i = 0; i < data.length; i += 16) {
    if (data[i] > 16) return true;
  }
  return false;
}

function renderScaledBase64(
  source: HTMLImageElement | HTMLCanvasElement,
  targetW: number,
  targetH: number,
  mime: 'image/jpeg' | 'image/png'
): string {
  const c = document.createElement('canvas');
  c.width = targetW;
  c.height = targetH;
  c.getContext('2d')!.drawImage(source, 0, 0, targetW, targetH);
  const dataUrl = c.toDataURL(mime, 0.9);
  return dataUrl.split(',')[1] || '';
}

function loadImageFromBase64(base64: string, mimeType = 'image/png'): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = (err) => reject(err);
    img.src = `data:${mimeType};base64,${base64}`;
  });
}

/**
 * Calls the local Vite server middleware (`/api/refine-mask`) which invokes
 * `@google/genai` (`gemini-nano-banana-2.1`) server-side with zero browser CORS issues.
 */
export async function refineMaskWithGemini(
  baseSource: HTMLImageElement | HTMLCanvasElement,
  maskCanvas: HTMLCanvasElement,
  apiKey: string
): Promise<void> {
  if (!canvasHasNonZeroMask(maskCanvas)) {
    throw new Error('Draw a loose selection around an object with Lasso, Brush, or Shape first.');
  }

  const maxSide = 1024;
  const scale = Math.min(1, maxSide / Math.max(maskCanvas.width, maskCanvas.height));
  const sendW = Math.max(64, Math.round(maskCanvas.width * scale));
  const sendH = Math.max(64, Math.round(maskCanvas.height * scale));

  const photoBase64 = renderScaledBase64(baseSource, sendW, sendH, 'image/jpeg');
  const maskBase64 = renderScaledBase64(maskCanvas, sendW, sendH, 'image/png');

  const response = await fetch('/api/refine-mask', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      photoBase64,
      maskBase64,
      apiKey: apiKey.trim() || undefined,
    }),
  });

  const payload = (await response.json().catch(() => ({}))) as {
    data?: string;
    mimeType?: string;
    error?: string;
  };

  if (!response.ok || !payload.data) {
    throw new Error(payload.error || `AI refinement request failed (HTTP ${response.status}).`);
  }

  const refinedImg = await loadImageFromBase64(payload.data, payload.mimeType || 'image/png');

  const ctx = maskCanvas.getContext('2d')!;
  ctx.clearRect(0, 0, maskCanvas.width, maskCanvas.height);
  ctx.drawImage(refinedImg, 0, 0, maskCanvas.width, maskCanvas.height);

  const imgData = ctx.getImageData(0, 0, maskCanvas.width, maskCanvas.height);
  const d = imgData.data;
  for (let i = 0; i < d.length; i += 4) {
    const lum = Math.round(0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]);
    const clean = lum < 12 ? 0 : lum > 242 ? 255 : lum;
    d[i] = clean;
    d[i + 1] = clean;
    d[i + 2] = clean;
    d[i + 3] = 255;
  }
  ctx.putImageData(imgData, 0, 0);
}
