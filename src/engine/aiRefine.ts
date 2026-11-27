import {
  FilesetResolver,
  InteractiveSegmenterLegacy,
  InteractiveSegmenterLegacyResult,
} from '@mediapipe/tasks-vision';

let segmenterPromise: Promise<InteractiveSegmenterLegacy> | null = null;

async function getSegmenter(): Promise<InteractiveSegmenterLegacy> {
  if (!segmenterPromise) {
    segmenterPromise = (async () => {
      const vision = await FilesetResolver.forVisionTasks(
        'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@latest/wasm'
      );
      return InteractiveSegmenterLegacy.createFromOptions(vision, {
        baseOptions: {
          modelAssetPath:
            'https://storage.googleapis.com/mediapipe-models/interactive_segmenter/magic_touch/float32/1/magic_touch.tflite',
          delegate: 'GPU',
        },
        outputCategoryMask: false,
        outputConfidenceMasks: true,
      });
    })().catch(() => {
      segmenterPromise = (async () => {
        const vision = await FilesetResolver.forVisionTasks(
          'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@latest/wasm'
        );
        return InteractiveSegmenterLegacy.createFromOptions(vision, {
          baseOptions: {
            modelAssetPath:
              'https://storage.googleapis.com/mediapipe-models/interactive_segmenter/magic_touch/float32/1/magic_touch.tflite',
            delegate: 'CPU',
          },
          outputCategoryMask: false,
          outputConfidenceMasks: true,
        });
      })().catch((cpuErr) => {
        segmenterPromise = null;
        throw cpuErr;
      });
      return segmenterPromise;
    });
  }
  return segmenterPromise;
}

interface MaskRegion {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  cx: number;
  cy: number;
}

/**
 * Finds the tight bounding box and center-of-mass of the user's loose preselection mask.
 */
function analyzeMaskRegion(maskCanvas: HTMLCanvasElement): MaskRegion | null {
  const w = maskCanvas.width;
  const h = maskCanvas.height;
  const data = maskCanvas.getContext('2d')!.getImageData(0, 0, w, h).data;

  let minX = w;
  let minY = h;
  let maxX = 0;
  let maxY = 0;
  let sumX = 0;
  let sumY = 0;
  let weight = 0;

  for (let y = 0; y < h; y += 2) {
    for (let x = 0; x < w; x += 2) {
      const val = data[(y * w + x) * 4];
      if (val > 24) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
        const wt = val / 255;
        sumX += x * wt;
        sumY += y * wt;
        weight += wt;
      }
    }
  }

  if (weight < 4 || maxX <= minX || maxY <= minY) return null;
  return {
    minX,
    minY,
    maxX,
    maxY,
    cx: sumX / weight,
    cy: sumY / weight,
  };
}

/**
 * Isolates a specific object/part (shirt, glasses, letters, etc.) strictly INSIDE
 * the user's loose preselection (Lasso / Shape / Brush):
 * 1. Crops the photo tightly around the preselection (+20% context pad) so small
 *    objects fill the model input at maximum resolution.
 * 2. Runs MediaPipe Interactive Segmenter locally in the browser on that crop.
 * 3. Constrains/multiplies the result with the user's loose preselection mask so
 *    it never spills outside the targeted area.
 */
export async function isolateObjectInPreselection(
  baseSource: HTMLImageElement | HTMLCanvasElement,
  maskCanvas: HTMLCanvasElement
): Promise<void> {
  const region = analyzeMaskRegion(maskCanvas);
  if (!region) {
    throw new Error(
      'Pre-select a specific region loosely with Lasso, Shape, or Brush first (e.g. around a shirt, glasses, or text).'
    );
  }

  const fullW = maskCanvas.width;
  const fullH = maskCanvas.height;

  const preMaskCopy = document.createElement('canvas');
  preMaskCopy.width = fullW;
  preMaskCopy.height = fullH;
  preMaskCopy.getContext('2d')!.drawImage(maskCanvas, 0, 0);

  const boxW = region.maxX - region.minX;
  const boxH = region.maxY - region.minY;
  const padX = Math.max(16, Math.round(boxW * 0.2));
  const padY = Math.max(16, Math.round(boxH * 0.2));

  const cropX = Math.max(0, region.minX - padX);
  const cropY = Math.max(0, region.minY - padY);
  const cropR = Math.min(fullW, region.maxX + padX);
  const cropB = Math.min(fullH, region.maxY + padY);
  const cropW = Math.max(32, cropR - cropX);
  const cropH = Math.max(32, cropB - cropY);

  const fullPhoto = document.createElement('canvas');
  fullPhoto.width = fullW;
  fullPhoto.height = fullH;
  fullPhoto.getContext('2d')!.drawImage(baseSource, 0, 0, fullW, fullH);

  const maxCropSide = 768;
  const cropScale = Math.min(1, maxCropSide / Math.max(cropW, cropH));
  const inferW = Math.max(64, Math.round(cropW * cropScale));
  const inferH = Math.max(64, Math.round(cropH * cropScale));

  const cropCanvas = document.createElement('canvas');
  cropCanvas.width = inferW;
  cropCanvas.height = inferH;
  cropCanvas.getContext('2d')!.drawImage(fullPhoto, cropX, cropY, cropW, cropH, 0, 0, inferW, inferH);

  const kpX = Math.max(0.02, Math.min(0.98, (region.cx - cropX) / cropW));
  const kpY = Math.max(0.02, Math.min(0.98, (region.cy - cropY) / cropH));

  const segmenter = await getSegmenter();
  let errorMsg: string | null = null;

  segmenter.segment(
    cropCanvas,
    { keypoint: { x: kpX, y: kpY } },
    (result: InteractiveSegmenterLegacyResult) => {
      const masks = result.confidenceMasks;
      const fgMask = masks && masks.length > 1 ? masks[1] : masks?.[0];
      if (!fgMask) {
        errorMsg = 'Could not isolate a distinct part inside that region. Try a tighter preselection.';
        return;
      }

      const mw = fgMask.width;
      const mh = fgMask.height;
      const floats = fgMask.getAsFloat32Array();
      const isInvertedSingle = Boolean(masks && masks.length === 1);

      const segCropCanvas = document.createElement('canvas');
      segCropCanvas.width = mw;
      segCropCanvas.height = mh;
      const sctx = segCropCanvas.getContext('2d')!;
      const outImg = sctx.createImageData(mw, mh);
      const d = outImg.data;

      for (let i = 0; i < floats.length; i++) {
        let prob = isInvertedSingle ? 1 - floats[i] : floats[i];
        prob = Math.max(0, Math.min(1, (prob - 0.2) / 0.6));
        const v = Math.round(prob * 255);
        const idx = i * 4;
        d[idx] = v;
        d[idx + 1] = v;
        d[idx + 2] = v;
        d[idx + 3] = 255;
      }
      sctx.putImageData(outImg, 0, 0);

      const mctx = maskCanvas.getContext('2d')!;
      mctx.fillStyle = '#000000';
      mctx.fillRect(0, 0, fullW, fullH);
      mctx.drawImage(segCropCanvas, 0, 0, mw, mh, cropX, cropY, cropW, cropH);

      const preData = preMaskCopy.getContext('2d')!.getImageData(0, 0, fullW, fullH).data;
      const curImg = mctx.getImageData(0, 0, fullW, fullH);
      const cur = curImg.data;
      for (let i = 0; i < cur.length; i += 4) {
        const constrained = Math.round((cur[i] * preData[i]) / 255);
        cur[i] = constrained;
        cur[i + 1] = constrained;
        cur[i + 2] = constrained;
        cur[i + 3] = 255;
      }
      mctx.putImageData(curImg, 0, 0);
    }
  );

  if (errorMsg) {
    throw new Error(errorMsg);
  }
}
