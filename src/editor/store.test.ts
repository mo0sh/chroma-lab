import { beforeEach, describe, expect, it } from 'vitest';
import type { StoreApi } from 'zustand/vanilla';
import { DOCUMENT_KEYS, VIEW_KEYS, createEditorStore, type DocumentSlice, type EditorState, type ViewSlice } from './store';
import { DEFAULT_BASE_TONE, DEFAULT_TRANSFORM, type EffectLayer, type ImageAsset } from '../types';
import { mergePresetEffects } from '../presets';

const asset = { id: 'img', name: 'img', width: 1, height: 1, source: {}, thumbnailUrl: '' } as unknown as ImageAsset;
const mkLayer = (id: string): EffectLayer => ({
  id, name: id, kind: 'effect', visible: true, opacity: 1, blendMode: 'normal',
  maskEnabled: false, invertMask: false, maskFeather: 0, sourceImageId: null,
  maskStack: [], transform: { ...DEFAULT_TRANSFORM }, effects: mergePresetEffects({}),
});
const layerA = mkLayer('a');
const layerB = mkLayer('b');

const fixture: DocumentSlice & ViewSlice = {
  projectId: 'p1', projectName: 'P', baseImage: asset, layerAssets: {},
  baseTone: { ...DEFAULT_BASE_TONE }, layers: [layerA], activeLayerId: 'a',
  viewMode: 'editor', zoom: 1, pan: { x: 0, y: 0 },
  showMaskOverlay: false, showMaskOutline: true, compareEnabled: false, splitX: 0.5,
};

describe('createEditorStore', () => {
  let store: StoreApi<EditorState>;
  beforeEach(() => { store = createEditorStore(fixture); });

  it('starts with the initial state', () => {
    expect(store.getState().zoom).toBe(1);
    expect(store.getState().layers).toEqual([layerA]);
  });
  it('setters accept a value', () => { store.getState().setZoom(2); expect(store.getState().zoom).toBe(2); });
  it('setters accept an updater of the previous value', () => {
    store.getState().setLayers((prev) => [...prev, layerB]);
    expect(store.getState().layers.map((l) => l.id)).toEqual(['a', 'b']);
  });
  it('setActiveLayerId accepts null', () => {
    store.getState().setActiveLayerId(null);
    expect(store.getState().activeLayerId).toBeNull();
  });
  it('DOCUMENT_KEYS and VIEW_KEYS cover every slice field exactly once', () => {
    expect(new Set([...DOCUMENT_KEYS, ...VIEW_KEYS]).size).toBe(DOCUMENT_KEYS.length + VIEW_KEYS.length);
    expect([...DOCUMENT_KEYS, ...VIEW_KEYS].sort()).toEqual(Object.keys(fixture).sort());
  });
});
