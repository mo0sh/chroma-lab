import type { EffectLayer, ImageAsset } from '../types';

/** Revoke an asset's thumbnail URL if (and only if) it is a blob: URL. */
export function releaseAssetUrl(
  asset: ImageAsset,
  revoke: (url: string) => void = (u) => URL.revokeObjectURL(u)
): void {
  if (asset.thumbnailUrl.startsWith('blob:')) revoke(asset.thumbnailUrl);
}

/** GPU textures a layer owns and that can be freed when it is deleted. */
export function texturesForLayer(
  layer: EffectLayer,
  allLayers: EffectLayer[]
): { maskId: string; imageIds: string[] } {
  const imageIds: string[] = [];
  if (layer.kind === 'paint') {
    imageIds.push(layer.id);
  } else if (layer.kind === 'image' && layer.sourceImageId) {
    const src = layer.sourceImageId;
    if (!allLayers.some((l) => l.id !== layer.id && l.sourceImageId === src)) imageIds.push(src);
  }
  return { maskId: layer.id, imageIds };
}
