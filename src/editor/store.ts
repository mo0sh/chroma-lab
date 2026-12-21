import { createStore, type StoreApi } from 'zustand/vanilla';
import type { BaseToneParams, EffectLayer, ImageAsset } from '../types';

export type Updater<T> = T | ((prev: T) => T);

export interface DocumentSlice {
  projectId: string;
  projectName: string;
  baseImage: ImageAsset;
  layerAssets: Record<string, ImageAsset>;
  baseTone: BaseToneParams;
  layers: EffectLayer[];
  activeLayerId: string | null;
}

export interface ViewSlice {
  viewMode: 'editor' | 'dashboard';
  zoom: number;
  pan: { x: number; y: number };
  showMaskOverlay: boolean;
  showMaskOutline: boolean;
  compareEnabled: boolean;
  splitX: number;
}

export interface EditorActions {
  setProjectId(u: Updater<string>): void;
  setProjectName(u: Updater<string>): void;
  setBaseImage(u: Updater<ImageAsset>): void;
  setLayerAssets(u: Updater<Record<string, ImageAsset>>): void;
  setBaseTone(u: Updater<BaseToneParams>): void;
  setLayers(u: Updater<EffectLayer[]>): void;
  setActiveLayerId(u: Updater<string | null>): void;
  setViewMode(u: Updater<'editor' | 'dashboard'>): void;
  setZoom(u: Updater<number>): void;
  setPan(u: Updater<{ x: number; y: number }>): void;
  setShowMaskOverlay(u: Updater<boolean>): void;
  setShowMaskOutline(u: Updater<boolean>): void;
  setCompareEnabled(u: Updater<boolean>): void;
  setSplitX(u: Updater<number>): void;
}

export type EditorState = DocumentSlice & ViewSlice & EditorActions;

export const DOCUMENT_KEYS: readonly (keyof DocumentSlice)[] = [
  'projectId', 'projectName', 'baseImage', 'layerAssets', 'baseTone', 'layers', 'activeLayerId',
];
export const VIEW_KEYS: readonly (keyof ViewSlice)[] = [
  'viewMode', 'zoom', 'pan', 'showMaskOverlay', 'showMaskOutline', 'compareEnabled', 'splitX',
];

type SliceKey = keyof (DocumentSlice & ViewSlice);

/** Fields read by the composite pass (or uploaded for it): a change re-composites. */
export const COMPOSITE_KEYS: readonly SliceKey[] = ['baseImage', 'layerAssets', 'baseTone', 'layers'];
/** Fields read only by the display pass (the active layer's mask overlay / outline): re-present. */
export const PRESENT_KEYS: readonly SliceKey[] = [...VIEW_KEYS, 'activeLayerId'];
/** Fields that never change pixels (no render). */
export const NON_RENDER_KEYS: readonly SliceKey[] = ['projectId', 'projectName'];

function resolve<T>(u: Updater<T>, prev: T): T {
  return typeof u === 'function' ? (u as (p: T) => T)(prev) : u;
}

export function createEditorStore(initial: DocumentSlice & ViewSlice): StoreApi<EditorState> {
  return createStore<EditorState>()((set) => {
    // Same semantics as React's useState setter: a function is treated as an updater.
    const setter =
      <K extends keyof (DocumentSlice & ViewSlice)>(key: K) =>
      (u: Updater<(DocumentSlice & ViewSlice)[K]>) =>
        set((s) => ({ [key]: resolve(u, s[key]) }) as Pick<EditorState, K>);
    return {
      ...initial,
      setProjectId: setter('projectId'),
      setProjectName: setter('projectName'),
      setBaseImage: setter('baseImage'),
      setLayerAssets: setter('layerAssets'),
      setBaseTone: setter('baseTone'),
      setLayers: setter('layers'),
      setActiveLayerId: setter('activeLayerId'),
      setViewMode: setter('viewMode'),
      setZoom: setter('zoom'),
      setPan: setter('pan'),
      setShowMaskOverlay: setter('showMaskOverlay'),
      setShowMaskOutline: setter('showMaskOutline'),
      setCompareEnabled: setter('compareEnabled'),
      setSplitX: setter('splitX'),
    };
  });
}
