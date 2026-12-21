import { describe, expect, it } from 'vitest';
import { releaseAssetUrl, texturesForLayer } from './assets';
import { DEFAULT_TRANSFORM, type EffectLayer, type ImageAsset } from '../types';
import { mergePresetEffects } from '../presets';

const asset = { id: 'asset-1', name: 'a', width: 1, height: 1, source: {}, thumbnailUrl: '' } as unknown as ImageAsset;
const mk = (id: string, kind: EffectLayer['kind'], sourceImageId: string | null): EffectLayer => ({
  id, name: id, kind, visible: true, opacity: 1, blendMode: 'normal',
  maskEnabled: false, invertMask: false, maskFeather: 0, sourceImageId,
  maskStack: [], transform: { ...DEFAULT_TRANSFORM }, effects: mergePresetEffects({}),
});
const imgA = mk('a', 'image', 'asset-1');
const imgADuplicate = mk('a2', 'image', 'asset-1');
const paint = mk('p', 'paint', 'p');

describe('assets', () => {
  it('revokes blob thumbnails only', () => {
    const revoked: string[] = [];
    releaseAssetUrl({ ...asset, thumbnailUrl: 'blob:x' }, (u) => revoked.push(u));
    releaseAssetUrl({ ...asset, thumbnailUrl: 'data:image/png;base64,AA' }, (u) => revoked.push(u));
    expect(revoked).toEqual(['blob:x']);
  });
  it('keeps a shared image texture while a duplicate still uses it', () => {
    expect(texturesForLayer(imgA, [imgA, imgADuplicate]).imageIds).toEqual([]);
    expect(texturesForLayer(imgA, [imgA]).imageIds).toEqual(['asset-1']);
  });
  it('a paint layer owns its texture', () => {
    expect(texturesForLayer(paint, [paint]).imageIds).toEqual([paint.id]);
    expect(texturesForLayer(paint, [paint]).maskId).toBe('p');
  });
});
