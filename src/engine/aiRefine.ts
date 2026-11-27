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

/**
 * Computes the normalized center-of-mass (0..1) of the user's loose painted mask.
 */
function findMaskCentroid(maskCanvas: HTMLCanvasElement): { x: number; y: number } | null {
  const w = maskCanvas.width;
  const h = maskCanvas.height;
  const data = maskCanvas.getContext('2d')!.getImageData(0, 0, w, h).data;

  let sumX = 0;
  let sumY = 0;
  let weight = 0;

  for (let y = 0; y < h; y += 2) {
    for (let x = 0; x < w; x += 2) {
      const val = data[(y * w + x) * 4];
      if (val > 24) {
        const wt = val / 255;
        sumX += x * wt;
        sumY += y * wt;
        weight += wt;
      }
    }
  }

  if (weight < 1) return null;
  return {
    x: Math.max(0.01, Math.min(0.99, sumX / weight / w)),
    y: Math.max(0.01, Math.min(0.99, sumY / weight / h)),
  };
}

/**
 * Runs Google MediaPipe Interactive Segmenter (`magic_touch.tflite`) 100% locally
 * in the browser (free, zero API keys, zero server costs). Uses the centroid of the
 * user's loose Lasso/Brush/Shape mask to snap onto the object's silhouette.
 */
export async function refineMaskInBrowser(
  baseSource: HTMLImageElement | HTMLCanvasElement,
  maskCanvas: HTMLCanvasElement
): Promise<void> {
  const centroid = findMaskCentroid(maskCanvas);
  if (!centroid) {
    throw new Error('Draw a loose selection around an object with Lasso, Brush, or Shape first.');
  }

  const segmenter = await getSegmenter();

  const maxSide = 1024;
  const scale = Math.min(1, maxSide / Math.max(maskCanvas.width, maskCanvas.height));
  const sw = Math.max(64, Math.round(maskCanvas.width * scale));
  const sh = Math.max(64, Math.round(maskCanvas.height * scale));

  const photoCanvas = document.createElement('canvas');
  photoCanvas.width = sw;
  photoCanvas.height = sh;
  photoCanvas.getContext('2d')!.drawImage(baseSource, 0, 0, sw, sh);

  let errorMsg: string | null = null;

  segmenter.segment(
    photoCanvas,
    { keypoint: { x: centroid.x, y: centroid.y } },
    (result: InteractiveSegmenterLegacyResult) => {
      const masks = result.confidenceMasks;
      const fgMask = masks && masks.length > 1 ? masks[1] : masks?.[0];
      if (!fgMask) {
        errorMsg = 'Could not detect an object at that selection. Try circling the subject again.';
        return;
      }

      const mw = fgMask.width;
      const mh = fgMask.height;
      const floats = fgMask.getAsFloat32Array();
      const isInvertedSingle = Boolean(masks && masks.length === 1);

      const tmpMask = document.createElement('canvas');
      tmpMask.width = mw;
      tmpMask.height = mh;
      const tctx = tmpMask.getContext('2d')!;
      const outImg = tctx.createImageData(mw, mh);
      const d = outImg.data;

      for (let i = 0; i < floats.length; i++) {
        let prob = isInvertedSingle ? 1 - floats[i] : floats[i];
        prob = Math.max(0, Math.min(1, (prob - 0.18) / 0.64));
        const v = Math.round(prob * 255);
        const idx = i * 4;
        d[idx] = v;
        d[idx + 1] = v;
        d[idx + 2] = v;
        d[idx + 3] = 255;
      }
      tctx.putImageData(outImg, 0, 0);

      const mctx = maskCanvas.getContext('2d')!;
      mctx.clearRect(0, 0, maskCanvas.width, maskCanvas.height);
      mctx.drawImage(tmpMask, 0, 0, maskCanvas.width, maskCanvas.height);
    }
  );

  if (errorMsg) {
    throw new Error(errorMsg);
  }
}
