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

export type NoiseMode = 'none' | 'film' | 'chroma' | 'perlin' | 'static';

export type ShapeKind = 'rect' | 'ellipse' | 'triangle' | 'diamond' | 'trapezoid' | 'star';

export type MaskTool = 'brush' | 'eraser' | 'shape' | 'lasso' | 'wand' | 'pen' | 'move' | 'pan';

export type LayerKind = 'effect' | 'image' | 'paint';

export interface LayerTransform {
  offsetX: number; // normalized -1 to 1
  offsetY: number; // normalized -1 to 1
  scale: number;   // 0.1 to 3.0
  rotation: number; // -180 to 180 deg
}

export const DEFAULT_TRANSFORM: LayerTransform = {
  offsetX: 0,
  offsetY: 0,
  scale: 1,
  rotation: 0,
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
  // Pixelation & Dither
  pixelMode: PixelMode;
  pixelSize: number;
  ditherStrength: number;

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

export interface SavedProjectRecord {
  id: string;
  name: string;
  updatedAt: number;
  width: number;
  height: number;
  thumbnailDataUrl: string;
  baseImageDataUrl: string;
  baseTone: BaseToneParams;
  layers: EffectLayer[];
  /** layerId -> PNG dataUrl of mask canvas */
  masks: Record<string, string>;
  /** layerId -> PNG dataUrl of paint canvas (for kind === 'paint') */
  paints: Record<string, string>;
  /** assetId -> { name, width, height, dataUrl } for uploaded PNG/SVG layer images */
  assets: Record<string, { name: string; width: number; height: number; dataUrl: string }>;
}

export const DEFAULT_EFFECTS: EffectParams = {
  pixelMode: 'none',
  pixelSize: 12,
  ditherStrength: 0.65,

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
