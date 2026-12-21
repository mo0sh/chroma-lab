export type ChannelSource =
  | 'R'
  | 'G'
  | 'B'
  | 'invR'
  | 'invG'
  | 'invB'
  | 'luma';

export type BlendMode =
  | 'normal'
  | 'difference'
  | 'exclusion'
  | 'screen'
  | 'multiply'
  | 'hardLight'
  | 'colorDodge'
  | 'linearBurn';

export type PixelMode = 'none' | 'square' | 'hex' | 'scanline' | 'dither';

export type DitherType = 'bayer' | 'halftone' | 'lines' | 'noise';

export type BlurMode = 'none' | 'uniform' | 'linear' | 'radial';

export type NoiseMode = 'none' | 'film' | 'chroma' | 'perlin' | 'static';

export type ShapeKind = 'rect' | 'ellipse' | 'triangle' | 'diamond' | 'trapezoid' | 'star';

export type MaskTool =
  | 'brush'
  | 'eraser'
  | 'shape'
  | 'lasso'
  | 'bezier'
  | 'gradient'
  | 'wand'
  | 'pen'
  | 'transform'
  | 'crop'
  | 'pan';

export type LayerKind = 'effect' | 'image' | 'paint' | 'solid';

export type HalationMode = 'object' | 'mask' | 'image';
export type MaskCombineOp = 'add' | 'subtract' | 'intersect';
export type GradientMaskType = 'linear' | 'radial';
export type LumaMaskMode = 'highlights' | 'midtones' | 'shadows';

export interface BezierNode {
  id: string;
  x: number;    // normalized 0..1 of image width
  y: number;    // normalized 0..1 of image height
  inX: number;  // relative offset from (x, y) in normalized coords
  inY: number;
  outX: number;
  outY: number;
  smooth: boolean;
}

export interface MaskComponentBase {
  id: string;
  name: string;
  op: MaskCombineOp;
  enabled: boolean;
  invert: boolean;
  feather: number;  // 0..48 px
  opacity: number;  // 0..1
}

export type MaskComponent =
  | (MaskComponentBase & { kind: 'paint' })
  | (MaskComponentBase & {
      kind: 'luma';
      mode: LumaMaskMode;
      threshold: number; // 0..1
      spread: number;    // 0.05..0.6
    })
  | (MaskComponentBase & {
      kind: 'gradient';
      gradientType: GradientMaskType;
      startX: number;    // normalized 0..1
      startY: number;
      endX: number;
      endY: number;
      midpoint: number;  // 0.05..0.95 (falloff curve position)
      reverse: boolean;
    })
  | (MaskComponentBase & {
      kind: 'shape';
      shapeKind: ShapeKind;
      x0: number;        // normalized 0..1
      y0: number;
      x1: number;
      y1: number;
    })
  | (MaskComponentBase & {
      kind: 'bezier';
      nodes: BezierNode[];
      closed: boolean;
    })
  | (MaskComponentBase & {
      kind: 'color';
      r: number;
      g: number;
      b: number;
      hex: string;
      tolerance: number; // 0.04..0.85
    });

export interface CropRect {
  x: number; // normalized 0..1
  y: number;
  w: number;
  h: number;
}

export type EyedropperTarget =
  | { kind: 'solid'; layerId: string }
  | { kind: 'pen' }
  | { kind: 'halation' };

export interface LayerTransform {
  offsetX: number;  // normalized -1.5 to 1.5
  offsetY: number;  // normalized -1.5 to 1.5
  scale: number;    // 0.1 to 3.0
  rotation: number; // -180 to 180 deg
  pivotX: number;   // normalized 0..1 (default 0.5)
  pivotY: number;   // normalized 0..1 (default 0.5)
}

export const DEFAULT_TRANSFORM: LayerTransform = {
  offsetX: 0,
  offsetY: 0,
  scale: 1,
  rotation: 0,
  pivotX: 0.5,
  pivotY: 0.5,
};

export interface BaseToneParams {
  exposure: number;
  contrast: number;
  vibrance: number;
  saturation: number;
  hueShift: number;
  warmth: number;
}

export const DEFAULT_BASE_TONE: BaseToneParams = {
  exposure: 0,
  contrast: 1.0,
  vibrance: 0,
  saturation: 1.0,
  hueShift: 0,
  warmth: 0,
};

export interface EffectParams {
  // Shaders & Pixelation
  pixelMode: PixelMode;
  pixelSize: number;
  ditherType: DitherType;
  ditherStrength: number;
  halation: number;
  halationMode: HalationMode;
  halationColor: string;
  blurMode: BlurMode;
  blurAmount: number;
  blurFocus: number;

  // Noise & Texture Shader
  noiseMode: NoiseMode;
  noiseAmount: number;
  noiseScale: number;

  // RGB Channels & Negative Film
  invertR: boolean;
  invertG: boolean;
  invertB: boolean;
  channelR: ChannelSource;
  channelG: ChannelSource;
  channelB: ChannelSource;
  rgbShift: number;
  rgbShiftAngle: number;
  solarize: number;
  solarizeThreshold: number;

  // Tricolor Film Palette Map
  gradientMapAmount: number;
  colorShadow: string;
  colorMid: string;
  colorHighlight: string;

  // Vivid Tone & Contrast
  exposure: number;
  contrast: number;
  vibrance: number;
  saturation: number;
  hueShift: number;
  posterize: number;
  grain: number;
}

export interface EffectLayer {
  id: string;
  name: string;
  kind: LayerKind;
  visible: boolean;
  opacity: number;
  blendMode: BlendMode;
  maskEnabled: boolean;
  invertMask: boolean;
  maskFeather: number;
  /** null = base image; for 'image' = uploaded asset id; for 'paint' = layer id */
  sourceImageId: string | null;
  solidColor?: string;
  maskStack?: MaskComponent[];
  transform: LayerTransform;
  effects: EffectParams;
}

export interface ImageAsset {
  id: string;
  name: string;
  width: number;
  height: number;
  source: HTMLImageElement | HTMLCanvasElement;
  thumbnailUrl: string;
}

export interface Preset {
  id: string;
  name: string;
  tagline: string;
  swatch: [string, string, string];
  blendMode: BlendMode;
  effects: Partial<EffectParams>;
  isCustom?: boolean;
}

/**
 * Stored image data: a PNG Blob (DB v2 saves) or a data URL string (pre-v2 records and
 * portable JSON files). Readers must accept both.
 */
export type ImageRef = string | Blob;

/** Field names are unchanged since v1 for back-compat, even where they now hold Blobs. */
export interface SavedProjectRecord {
  id: string;
  name: string;
  updatedAt: number;
  width: number;
  height: number;
  /** Small JPEG data URL (always a string, so the dashboard can show it directly). */
  thumbnailDataUrl: string;
  baseImageDataUrl: ImageRef;
  baseTone: BaseToneParams;
  layers: EffectLayer[];
  /** layerId -> PNG of mask canvas */
  masks: Record<string, ImageRef>;
  /** maskComponentId -> PNG of paint mask component */
  maskItemPaints?: Record<string, ImageRef>;
  /** layerId -> PNG of paint canvas (for kind === 'paint') */
  paints: Record<string, ImageRef>;
  /** assetId -> { name, width, height, dataUrl } for uploaded PNG/SVG layer images */
  assets: Record<string, { name: string; width: number; height: number; dataUrl: ImageRef }>;
}

/** Dashboard listing entry, kept in its own store so listing never reads full records. */
export interface ProjectMeta {
  id: string;
  name: string;
  updatedAt: number;
  width: number;
  height: number;
  thumbnailDataUrl: string;
  /** Layer count for the dashboard card. Optional so a meta entry without it still reads. */
  layerCount?: number;
}

export const DEFAULT_EFFECTS: EffectParams = {
  pixelMode: 'none',
  pixelSize: 12,
  ditherType: 'bayer',
  ditherStrength: 0.65,
  halation: 0,
  halationMode: 'object',
  halationColor: '#ff3d1a',
  blurMode: 'none',
  blurAmount: 0.4,
  blurFocus: 0.5,

  noiseMode: 'none',
  noiseAmount: 0.35,
  noiseScale: 2,

  invertR: false,
  invertG: false,
  invertB: false,
  channelR: 'R',
  channelG: 'G',
  channelB: 'B',
  rgbShift: 0,
  rgbShiftAngle: 15,
  solarize: 0,
  solarizeThreshold: 0.5,

  gradientMapAmount: 0,
  colorShadow: '#08051a',
  colorMid: '#ff1493',
  colorHighlight: '#00f5d4',

  exposure: 0,
  contrast: 1.0,
  vibrance: 0,
  saturation: 1.0,
  hueShift: 0,
  posterize: 0,
  grain: 0,
};
