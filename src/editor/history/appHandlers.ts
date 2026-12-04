import type { StoreApi } from 'zustand';
import type {
  BlendMode,
  EffectLayer,
  EffectParams,
  ImageAsset,
  LayerTransform,
  MaskComponent,
} from '../../types';
import type { ChromaWebGLEngine } from '../../engine/webglEngine';
import { createMaskCanvas, createPaintCanvas } from '../../engine/maskUtils';
import type { EditorState } from '../store';
import { texturesForLayer } from '../assets';
import type { SnapshotHandler } from './history';

// Builds the SnapshotHandler map from App's refs
export interface AppHistoryDeps {
  store: StoreApi<EditorState>;
  maskCanvases: Map<string, HTMLCanvasElement>;
  maskItemCanvases: Map<string, HTMLCanvasElement>;
  paintCanvases: Map<string, HTMLCanvasElement>;
  getEngine(): ChromaWebGLEngine | null;
  requestComposite(): void;
  rebakeLayerMask(layerId: string, stack: MaskComponent[]): void;
  bumpProjectLoadNonce(): void; // crop restore re-initialises textures
}

export const HISTORY_KINDS = {
  mask: 'mask',
  maskStack: 'maskStack',
  paint: 'paint',
  transform: 'transform',
  effects: 'effects',
  layerList: 'layerList',
  crop: 'crop',
} as const;

/** Nominal byte cost of a snapshot that holds no pixels (plain layer fields). */
const SMALL_SNAPSHOT_BYTES = 1024;

export function cloneMaskStack(stack: MaskComponent[] | undefined): MaskComponent[] {
  if (!stack) return [];
  return stack.map((item) =>
    item.kind === 'bezier' ? { ...item, nodes: item.nodes.map((n) => ({ ...n })) } : { ...item }
  );
}

function cloneLayer(l: EffectLayer): EffectLayer {
  return {
    ...l,
    transform: { ...l.transform },
    effects: { ...l.effects },
    maskStack: cloneMaskStack(l.maskStack),
  };
}

function readPixels(c: HTMLCanvasElement): ImageData {
  return c.getContext('2d')!.getImageData(0, 0, c.width, c.height);
}

function canvasBytes(c: HTMLCanvasElement): number {
  return 4 * c.width * c.height;
}

/** Writes pixels into the canvas at `id`, replacing it with a correctly sized one if needed. */
function writePixels(
  map: Map<string, HTMLCanvasElement>,
  id: string,
  data: ImageData,
  make: (w: number, h: number) => HTMLCanvasElement
): HTMLCanvasElement {
  let c = map.get(id);
  if (!c || c.width !== data.width || c.height !== data.height) {
    c = make(data.width, data.height);
    map.set(id, c);
  }
  c.getContext('2d')!.putImageData(data, 0, 0);
  return c;
}

const makeMask = (w: number, h: number) => createMaskCanvas(w, h, false);

interface MaskStackPayload {
  maskStack: MaskComponent[];
  maskEnabled: boolean;
  invertMask: boolean;
  itemPaints: Record<string, ImageData>;
}

interface EffectsPayload {
  effects: EffectParams;
  blendMode: BlendMode;
  solidColor?: string;
}

interface LayerListPayload {
  layers: EffectLayer[];
  activeLayerId: string | null;
  masks: Map<string, HTMLCanvasElement>;
  maskItems: Map<string, HTMLCanvasElement>;
  paints: Map<string, HTMLCanvasElement>;
}

interface CropPayload {
  baseImage: ImageAsset;
  layers: EffectLayer[];
  masks: Map<string, ImageData>;
  maskItemPaints: Map<string, ImageData>;
  paints: Map<string, ImageData>;
}

export function createAppHistoryHandlers(deps: AppHistoryDeps): Record<string, SnapshotHandler> {
  const { store, maskCanvases, maskItemCanvases, paintCanvases } = deps;

  const findLayer = (id: string): EffectLayer | undefined =>
    store.getState().layers.find((l) => l.id === id);

  const patchLayer = (id: string, patch: (l: EffectLayer) => EffectLayer): void => {
    store.getState().setLayers((prev) => prev.map((l) => (l.id === id ? patch(l) : l)));
  };

  const selectLayer = (id: string): void => {
    store.getState().setActiveLayerId(id);
  };

  const mask: SnapshotHandler = {
    capture(target) {
      const mc = maskCanvases.get(target);
      if (!mc) return null;
      return { payload: readPixels(mc), bytes: canvasBytes(mc) };
    },
    apply(target, payload) {
      const mc = writePixels(maskCanvases, target, payload as ImageData, makeMask);
      deps.getEngine()?.uploadMask(target, mc);
      selectLayer(target);
      deps.requestComposite();
    },
  };

  const maskStack: SnapshotHandler = {
    capture(target) {
      const layer = findLayer(target);
      if (!layer) return null;
      const itemPaints: Record<string, ImageData> = {};
      let bytes = SMALL_SNAPSHOT_BYTES;
      for (const item of layer.maskStack ?? []) {
        if (item.kind !== 'paint') continue;
        const pc = maskItemCanvases.get(item.id);
        if (!pc) continue;
        itemPaints[item.id] = readPixels(pc);
        bytes += canvasBytes(pc);
      }
      const payload: MaskStackPayload = {
        maskStack: cloneMaskStack(layer.maskStack),
        maskEnabled: layer.maskEnabled,
        invertMask: layer.invertMask,
        itemPaints,
      };
      return { payload, bytes };
    },
    apply(target, payload) {
      const p = payload as MaskStackPayload;
      for (const [itemId, data] of Object.entries(p.itemPaints)) {
        writePixels(maskItemCanvases, itemId, data, makeMask);
      }
      const restored = cloneMaskStack(p.maskStack);
      patchLayer(target, (l) => ({
        ...l,
        maskStack: restored,
        maskEnabled: p.maskEnabled,
        invertMask: p.invertMask,
      }));
      selectLayer(target);
      deps.rebakeLayerMask(target, restored);
    },
  };

  const paint: SnapshotHandler = {
    capture(target) {
      const pc = paintCanvases.get(target);
      if (!pc || !findLayer(target)) return null;
      return { payload: readPixels(pc), bytes: canvasBytes(pc) };
    },
    apply(target, payload) {
      const pc = writePixels(paintCanvases, target, payload as ImageData, createPaintCanvas);
      deps.getEngine()?.uploadImage(target, pc);
      selectLayer(target);
      deps.requestComposite();
    },
  };

  const transform: SnapshotHandler = {
    capture(target) {
      const layer = findLayer(target);
      if (!layer) return null;
      return { payload: { ...layer.transform }, bytes: SMALL_SNAPSHOT_BYTES };
    },
    apply(target, payload) {
      const t = payload as LayerTransform;
      patchLayer(target, (l) => ({ ...l, transform: { ...t } }));
      selectLayer(target);
    },
  };

  const effects: SnapshotHandler = {
    capture(target) {
      const layer = findLayer(target);
      if (!layer) return null;
      const payload: EffectsPayload = {
        effects: { ...layer.effects },
        blendMode: layer.blendMode,
        solidColor: layer.solidColor,
      };
      return { payload, bytes: SMALL_SNAPSHOT_BYTES };
    },
    apply(target, payload) {
      const p = payload as EffectsPayload;
      patchLayer(target, (l) => ({
        ...l,
        effects: { ...p.effects },
        blendMode: p.blendMode,
        ...(p.solidColor !== undefined ? { solidColor: p.solidColor } : {}),
      }));
      selectLayer(target);
    },
  };

  /**
   * Bytes a layerList snapshot alone keeps alive: the canvases it references that are no longer
   * in the live maps (a deleted layer's canvases, canvases replaced by a crop), compared by
   * identity. Canvases the document still owns cost nothing extra.
   */
  const measureLayerList = (payload: unknown): number => {
    const p = payload as LayerListPayload;
    const live = new Set<HTMLCanvasElement>([
      ...maskCanvases.values(),
      ...maskItemCanvases.values(),
      ...paintCanvases.values(),
    ]);
    let bytes = SMALL_SNAPSHOT_BYTES;
    for (const map of [p.masks, p.maskItems, p.paints]) {
      for (const c of map.values()) {
        if (!live.has(c)) bytes += canvasBytes(c);
      }
    }
    return bytes;
  };

  const layerList: SnapshotHandler = {
    capture() {
      const s = store.getState();
      const masks = new Map<string, HTMLCanvasElement>();
      const maskItems = new Map<string, HTMLCanvasElement>();
      const paints = new Map<string, HTMLCanvasElement>();
      for (const layer of s.layers) {
        const mc = maskCanvases.get(layer.id);
        if (mc) masks.set(layer.id, mc);
        for (const item of layer.maskStack ?? []) {
          if (item.kind !== 'paint') continue;
          const ic = maskItemCanvases.get(item.id);
          if (ic) maskItems.set(item.id, ic);
        }
        const pc = paintCanvases.get(layer.id);
        if (pc) paints.set(layer.id, pc);
      }
      const payload: LayerListPayload = {
        layers: [...s.layers],
        activeLayerId: s.activeLayerId,
        masks,
        maskItems,
        paints,
      };
      return { payload, bytes: measureLayerList(payload) };
    },
    measure: measureLayerList,
    apply(_target, payload) {
      const p = payload as LayerListPayload;
      const s = store.getState();
      const engine = deps.getEngine();
      const current = new Map(s.layers.map((l) => [l.id, l]));
      const restoredIds = new Set(p.layers.map((l) => l.id));

      // Layers present now and in the snapshot keep their current object and canvases: with a
      // linear history every undoable change since the snapshot has already been reverted, and a
      // crop undo may have replaced the canvas objects the snapshot still references.
      const nextLayers = p.layers.map((l) => current.get(l.id) ?? l);

      // Layers that leave the list (an undone add, a redone delete): drop their canvases and free
      // their mask, paint and (unshared) image textures.
      for (const removed of s.layers) {
        if (restoredIds.has(removed.id)) continue;
        for (const item of removed.maskStack ?? []) {
          if (item.kind === 'paint') maskItemCanvases.delete(item.id);
        }
        maskCanvases.delete(removed.id);
        paintCanvases.delete(removed.id);
        const tex = texturesForLayer(removed, nextLayers);
        engine?.deleteMask(tex.maskId);
        for (const imageId of tex.imageIds) engine?.deleteImage(imageId);
      }

      // Layers that come back (an undone delete): put their canvases back where missing. Only
      // these need texture uploads; layers present before and after keep theirs.
      const restored = new Set<string>();
      for (const layer of nextLayers) {
        if (!current.has(layer.id)) restored.add(layer.id);
        const mc = p.masks.get(layer.id);
        if (mc && !maskCanvases.has(layer.id)) {
          maskCanvases.set(layer.id, mc);
          restored.add(layer.id);
        }
        for (const item of layer.maskStack ?? []) {
          if (item.kind !== 'paint') continue;
          const ic = p.maskItems.get(item.id);
          if (ic && !maskItemCanvases.has(item.id)) maskItemCanvases.set(item.id, ic);
        }
        const pc = p.paints.get(layer.id);
        if (pc && !paintCanvases.has(layer.id)) {
          paintCanvases.set(layer.id, pc);
          restored.add(layer.id);
        }
      }

      s.setLayers(nextLayers);
      s.setActiveLayerId(
        p.activeLayerId === null || restoredIds.has(p.activeLayerId)
          ? p.activeLayerId
          : nextLayers[nextLayers.length - 1]?.id ?? null
      );

      // Upload the restored layers' mask and paint textures, and their image textures from
      // layerAssets (the asset texture was freed with the layer unless another layer shares it).
      if (engine) {
        const assets = s.layerAssets;
        for (const layer of nextLayers) {
          if (!restored.has(layer.id)) continue;
          const mc = maskCanvases.get(layer.id);
          if (mc) engine.uploadMask(layer.id, mc);
          if (layer.kind === 'paint') {
            const pc = paintCanvases.get(layer.id);
            if (pc) engine.uploadImage(layer.id, pc);
          } else if (layer.kind === 'image' && layer.sourceImageId) {
            const asset = assets[layer.sourceImageId];
            if (asset && !engine.hasImage(asset.id)) engine.uploadImage(asset.id, asset.source);
          }
        }
      }
      deps.requestComposite();
    },
  };

  const crop: SnapshotHandler = {
    capture() {
      const s = store.getState();
      const masks = new Map<string, ImageData>();
      const maskItemPaints = new Map<string, ImageData>();
      const paints = new Map<string, ImageData>();
      // The base image asset is held by reference; count it since the snapshot keeps it alive.
      let bytes = SMALL_SNAPSHOT_BYTES + 4 * s.baseImage.width * s.baseImage.height;
      maskCanvases.forEach((c, id) => {
        masks.set(id, readPixels(c));
        bytes += canvasBytes(c);
      });
      maskItemCanvases.forEach((c, id) => {
        maskItemPaints.set(id, readPixels(c));
        bytes += canvasBytes(c);
      });
      paintCanvases.forEach((c, id) => {
        paints.set(id, readPixels(c));
        bytes += canvasBytes(c);
      });
      const payload: CropPayload = {
        baseImage: s.baseImage,
        layers: s.layers.map(cloneLayer),
        masks,
        maskItemPaints,
        paints,
      };
      return { payload, bytes };
    },
    apply(_target, payload) {
      const p = payload as CropPayload;
      const w = p.baseImage.width;
      const h = p.baseImage.height;
      const restore = (
        map: Map<string, HTMLCanvasElement>,
        snap: Map<string, ImageData>,
        make: (w: number, h: number) => HTMLCanvasElement
      ) => {
        map.clear();
        snap.forEach((data, id) => {
          const c = make(w, h);
          c.getContext('2d')!.putImageData(data, 0, 0);
          map.set(id, c);
        });
      };
      restore(maskCanvases, p.masks, makeMask);
      restore(maskItemCanvases, p.maskItemPaints, makeMask);
      restore(paintCanvases, p.paints, createPaintCanvas);

      const s = store.getState();
      s.setBaseImage(p.baseImage);
      s.setLayers(p.layers.map(cloneLayer));
      deps.bumpProjectLoadNonce();
    },
  };

  return {
    [HISTORY_KINDS.mask]: mask,
    [HISTORY_KINDS.maskStack]: maskStack,
    [HISTORY_KINDS.paint]: paint,
    [HISTORY_KINDS.transform]: transform,
    [HISTORY_KINDS.effects]: effects,
    [HISTORY_KINDS.layerList]: layerList,
    [HISTORY_KINDS.crop]: crop,
  };
}
