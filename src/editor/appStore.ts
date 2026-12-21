import { useStore, type StoreApi } from 'zustand';
import { createSampleImages } from '../sampleImages';
import { PRESETS, mergePresetEffects } from '../presets';
import { DEFAULT_BASE_TONE, DEFAULT_TRANSFORM, type ImageAsset } from '../types';
import { createEditorStore, type EditorState } from './store';

// Shared with App.tsx (initial active mask item and demo spotlight paint).
export const INITIAL_MASK_ITEM_ID = 'mask-init-1';

export const starterSamples: ImageAsset[] = createSampleImages();

export const editorStore: StoreApi<EditorState> = createEditorStore({
  projectId: `proj-${Date.now()}`,
  projectName: starterSamples[0].name,
  baseImage: starterSamples[0],
  layerAssets: {},
  baseTone: { ...DEFAULT_BASE_TONE },
  layers: [
    {
      id: 'layer-1',
      name: 'Aerochrome Negative',
      kind: 'effect',
      visible: true,
      opacity: 1,
      blendMode: 'normal',
      maskEnabled: true,
      invertMask: false,
      maskFeather: 4,
      sourceImageId: null,
      maskStack: [
        {
          id: INITIAL_MASK_ITEM_ID,
          name: 'Spotlight Paint',
          kind: 'paint',
          op: 'add',
          enabled: true,
          invert: false,
          feather: 0,
          opacity: 1,
        },
      ],
      transform: { ...DEFAULT_TRANSFORM },
      effects: mergePresetEffects(PRESETS[0].effects),
    },
  ],
  activeLayerId: 'layer-1',
  viewMode: 'editor',
  zoom: 0.62,
  pan: { x: 0, y: 0 },
  showMaskOverlay: false,
  showMaskOutline: true,
  compareEnabled: false,
  splitX: 0.5,
});

export function useEditor<T>(selector: (s: EditorState) => T): T {
  return useStore(editorStore, selector);
}
