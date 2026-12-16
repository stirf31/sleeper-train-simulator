import * as THREE from 'three';
import type { CabinSystem } from '../systems/cabin';

/**
 * Ground-truth QA (verify/gt/*): export the cabin as the live renderer sees it — geometry, PBR parameters, textures,
 * the fixture / candle rig and the window radiance, all in cabin-local metres — for an offline path-traced reference
 * (Blender Cycles), and read back the live render in LINEAR radiance (no tone mapping, bloom, vignette or grain).
 */
const b64 = (a: ArrayBufferView) => {
  const u = new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
  let s = '';
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000));
  return btoa(s);
};
function texURL(t: THREE.Texture | null | undefined) {
  if (!t) return null;
  const img = t.image as HTMLCanvasElement | HTMLImageElement | ImageBitmap | undefined;
  if (!img || !('width' in img)) return null;
  const c = document.createElement('canvas');
  c.width = img.width; c.height = img.height;
  c.getContext('2d')!.drawImage(img as CanvasImageSource, 0, 0);
  return { url: c.toDataURL('image/png'), repeat: t.repeat.toArray(), offset: t.offset.toArray(), srgb: t.colorSpace === THREE.SRGBColorSpace };
}

export function cabinExport(renderer: THREE.WebGLRenderer, scene: THREE.Scene, cabin: CabinSystem, cam: () => THREE.PerspectiveCamera) {
  return {
    exportCabin() {
      const rig = cabin.qaRig();
      cabin.root.updateMatrixWorld(true);
      const mats = new Map<THREE.Material, number>(), matOut: unknown[] = [], meshes: unknown[] = [];
      const m4 = new THREE.Matrix4(), n3 = new THREE.Matrix3();
      cabin.root.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh || !mesh.visible || (mesh as THREE.Mesh & { isSprite?: boolean }).isSprite) return;
        const mat = mesh.material as THREE.MeshPhysicalMaterial;
        if (Array.isArray(mat) || !mat || !(mat as THREE.MeshStandardMaterial).isMeshStandardMaterial) return;   // shader sprites (flame, smoke, glass) skipped
        let parent: THREE.Object3D | null = mesh, hidden = false;
        while (parent) { if (!parent.visible) hidden = true; parent = parent.parent; }
        if (hidden) return;
        if (!mats.has(mat)) {
          mats.set(mat, matOut.length);
          matOut.push({
            role: rig.roles.get(mat) ?? mat.name ?? '', color: mat.color.toArray(), roughness: mat.roughness, metalness: mat.metalness,
            map: texURL(mat.map), roughnessMap: texURL(mat.roughnessMap), vertexColors: mat.vertexColors,
            opacity: mat.transparent ? mat.opacity : 1, alphaTest: mat.alphaTest, alphaMap: texURL(mat.alphaMap),
            emissive: mat.emissive.toArray(), emissiveIntensity: mat.emissiveIntensity,
            sheen: mat.sheen ?? 0, clearcoat: mat.clearcoat ?? 0, transmission: mat.transmission ?? 0,
            doubleSided: mat.side === THREE.DoubleSide,
          });
        }
        const g = mesh.geometry;
        m4.multiplyMatrices(rig.inv, mesh.matrixWorld);
        const parts = (mesh as THREE.InstancedMesh).isInstancedMesh ? (mesh as THREE.InstancedMesh).count : 1;
        for (let k = 0; k < parts; k++) {
          const mm = m4.clone();
          if ((mesh as THREE.InstancedMesh).isInstancedMesh) { const im = new THREE.Matrix4(); (mesh as THREE.InstancedMesh).getMatrixAt(k, im); mm.multiply(im); }
          n3.getNormalMatrix(mm);
          const P = g.getAttribute('position') as THREE.BufferAttribute, N = g.getAttribute('normal') as THREE.BufferAttribute | undefined;
          const UV = g.getAttribute('uv') as THREE.BufferAttribute | undefined, C = g.getAttribute('color') as THREE.BufferAttribute | undefined;
          const pos = new Float32Array(P.count * 3), nrm = new Float32Array(P.count * 3), v = new THREE.Vector3();
          for (let i = 0; i < P.count; i++) {
            v.fromBufferAttribute(P, i).applyMatrix4(mm); pos.set([v.x, v.y, v.z], i * 3);
            if (N) { v.fromBufferAttribute(N, i).applyMatrix3(n3).normalize(); nrm.set([v.x, v.y, v.z], i * 3); }
          }
          const uv = UV ? new Float32Array(UV.count * 2) : null;
          if (UV && uv) for (let i = 0; i < UV.count; i++) { uv[i * 2] = UV.getX(i); uv[i * 2 + 1] = UV.getY(i); }
          const col = C ? new Float32Array(C.count * 3) : null;
          if (C && col) for (let i = 0; i < C.count; i++) { col[i * 3] = C.getX(i); col[i * 3 + 1] = C.getY(i); col[i * 3 + 2] = C.getZ(i); }
          const idx = g.index ? new Uint32Array(g.index.array) : null;
          meshes.push({ name: mesh.name, mat: mats.get(mat), pos: b64(pos), nrm: N ? b64(nrm) : null, uv: uv ? b64(uv) : null, col: col ? b64(col) : null, idx: idx ? b64(idx) : null });
        }
      });
      const c = cam();
      c.updateMatrixWorld();
      const cm = new THREE.Matrix4().multiplyMatrices(rig.inv, c.matrixWorld);
      return {
        meshes, materials: matOut,
        camera: { matrix: cm.toArray(), fov: c.fov, aspect: c.aspect },
        rig: { ...rig, inv: undefined, roles: undefined },
      };
    },
    /** Calibration: override the approximate-term multipliers (null = restore). */
    setTermK(k: number[] | null) { const v = cabin.uTermK.value; if (!k) { (this as unknown as { _k?: number[] })._k && v.splice(0, 6, ...(this as unknown as { _k: number[] })._k); return v.slice(); } (this as unknown as { _k?: number[] })._k ??= v.slice(); v.splice(0, 6, ...k); return v.slice(); },
    /** The current view rendered to a half-float target with no post: linear RGB, base64 float32, bottom-up rows. */
    linearShot(w = 320, h = 180) {
      const c = cam();
      const rt = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, depthBuffer: true });
      const asp = c.aspect;
      c.aspect = w / h; c.updateProjectionMatrix();
      const prev = renderer.getRenderTarget(), tm = renderer.toneMapping;
      renderer.toneMapping = THREE.NoToneMapping;
      renderer.setRenderTarget(rt);
      renderer.clear();
      renderer.render(scene, c);
      renderer.setRenderTarget(prev);
      renderer.toneMapping = tm;
      c.aspect = asp; c.updateProjectionMatrix();
      const buf = new Uint16Array(w * h * 4);
      renderer.readRenderTargetPixels(rt, 0, 0, w, h, buf);
      rt.dispose();
      const out = new Float32Array(w * h * 3);
      for (let i = 0; i < w * h; i++) for (let k = 0; k < 3; k++) out[i * 3 + k] = THREE.DataUtils.fromHalfFloat(buf[i * 4 + k]);
      return { w, h, rgb: b64(out) };
    },
  };
}
