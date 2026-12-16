import * as THREE from 'three';

const checked = new WeakMap<THREE.Texture, number>();
/** Reduce decoded GPU texture dimensions, preserving UVs, color spaces and shared materials.
 * Original downloads are unchanged; compressed source variants require a separate art pipeline. */
export function capSceneTextures(root: THREE.Object3D, maxSize: number): void {
  root.traverse(object => {
    const mesh = object as THREE.Mesh;
    if (!mesh.material) return;
    for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
      for (const value of Object.values(material)) {
        if (!(value instanceof THREE.Texture) || value.isRenderTargetTexture ||
            value instanceof THREE.DataTexture || value instanceof THREE.CompressedTexture) continue;
        if ((checked.get(value) ?? Infinity) <= maxSize) continue;
        const image = value.image as CanvasImageSource & { width: number; height: number } | undefined;
        if (!image?.width || !image?.height) continue;
        checked.set(value, maxSize);
        const factor = Math.min(1, maxSize / Math.max(image.width, image.height));
        if (factor === 1) continue;
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(image.width * factor));
        canvas.height = Math.max(1, Math.round(image.height * factor));
        const ctx = canvas.getContext('2d');
        if (!ctx) continue;
        try {
          ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
          value.dispose();
          value.image = canvas;
          value.needsUpdate = true;
        } catch { /* unsupported texture source: retain the original */ }
      }
    }
  });
}
