import * as THREE from 'three';
import { patchWorldMaterial, type PatchOptions } from './patches';

/**
 * Hard-surface kits authored in Blender (tools/blender/*.py): bevelled pieces with face-weighted normals and a
 * material id per face, served as public/kit/<name>.json (geometry base64 inside). Surfaces come from one tiling material array
 * (tools/textures/kitmaterials.py → kit-albedo / kit-normal .webp, one layer per material id) sampled
 * triplanarly in the piece's own metres, so texel density is the same on every piece and nothing needs UVs.
 *
 * Everything loads asynchronously: callers build their plain fallback first and swap in kit geometry when
 * `loadKit()` resolves (a failed fetch simply keeps the fallback).
 */

export const KIT_MAT = { concrete: 0, concreteDark: 1, paint: 2, galv: 3, led: 4, lamp: 5, rubber: 6, tile: 7, glass: 8, alu: 9, paintLight: 10, rust: 11, yellow: 12, wood: 13 } as const;
const LAYERS = 14;

interface PieceMeta { v0: number; vn: number; i0: number; in: number; min: number[]; max: number[] }
interface KitJson { pieces: Record<string, PieceMeta>; vertexCount: number; vertexBytes: number; indexOffset: number; indexCount: number; data: string }

export interface Kit { name: string; pieces: Map<string, THREE.BufferGeometry> }

const kitCache = new Map<string, Promise<Kit | null>>();

/** Fetch a kit; resolves null when it can't be loaded (the caller keeps its fallback). */
export function loadKit(name: string): Promise<Kit | null> {
  let p = kitCache.get(name);
  if (!p) {
    p = (async () => {
      try {
        const jr = await fetch(`kit/${name}.json`);
        if (!jr.ok) return null;
        const meta = (await jr.json()) as KitJson;
        const bin = atob(meta.data);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        const buf = bytes.buffer;
        const dv = new DataView(buf);
        const pieces = new Map<string, THREE.BufferGeometry>();
        for (const [pname, m] of Object.entries(meta.pieces)) {
          const pos = new Float32Array(m.vn * 3), nrm = new Int8Array(m.vn * 3), mat = new Float32Array(m.vn);
          for (let i = 0; i < m.vn; i++) {
            const o = (m.v0 + i) * 16;
            pos[i * 3] = dv.getFloat32(o, true); pos[i * 3 + 1] = dv.getFloat32(o + 4, true); pos[i * 3 + 2] = dv.getFloat32(o + 8, true);
            nrm[i * 3] = dv.getInt8(o + 12); nrm[i * 3 + 1] = dv.getInt8(o + 13); nrm[i * 3 + 2] = dv.getInt8(o + 14);
            mat[i] = dv.getUint8(o + 15);
          }
          const idx = new Uint32Array(buf, meta.indexOffset + m.i0 * 4, m.in).slice();
          const g = new THREE.BufferGeometry();
          g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
          g.setAttribute('normal', new THREE.BufferAttribute(nrm, 3, true));
          g.setAttribute('aKitMat', new THREE.BufferAttribute(mat, 1));
          g.setIndex(new THREE.BufferAttribute(idx, 1));
          pieces.set(pname, g);
        }
        return { name, pieces };
      } catch {
        return null;
      }
    })();
    kitCache.set(name, p);
  }
  return p;
}

/** The shared material arrays (albedo+roughness, normal+cavity); `px` = layer size (256 on low tier). */
export interface KitTextures { albedo: THREE.DataArrayTexture; normal: THREE.DataArrayTexture }
let texPromise: Promise<KitTextures | null> | null = null;

async function imageLayers(url: string, px: number): Promise<Uint8Array> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(url);
  const bmp = await createImageBitmap(await res.blob());
  const src = bmp.width;
  const n = Math.round(bmp.height / src);
  const cv = document.createElement('canvas');
  cv.width = px; cv.height = px * n;
  const cx = cv.getContext('2d', { willReadFrequently: true })!;
  cx.imageSmoothingQuality = 'high';
  cx.drawImage(bmp, 0, 0, px, px * n);
  bmp.close();
  return new Uint8Array(cx.getImageData(0, 0, px, px * n).data.buffer);
}

export function loadKitTextures(px = 512): Promise<KitTextures | null> {
  if (!texPromise) {
    texPromise = (async () => {
      try {
        const [a, n] = await Promise.all([imageLayers('kit/kit-albedo.webp', px), imageLayers('kit/kit-normal.webp', px)]);
        const mk = (data: Uint8Array) => {
          const t = new THREE.DataArrayTexture(data, px, px, LAYERS);
          t.format = THREE.RGBAFormat;
          t.type = THREE.UnsignedByteType;
          t.wrapS = t.wrapT = THREE.RepeatWrapping;
          t.minFilter = THREE.LinearMipmapLinearFilter;
          t.magFilter = THREE.LinearFilter;
          t.generateMipmaps = true;
          t.anisotropy = 4;
          t.needsUpdate = true;
          return t;
        };
        return { albedo: mk(a), normal: mk(n) };
      } catch {
        return null;
      }
    })();
  }
  return texPromise;
}

/**
 * Triplanar kit shading for a patchWorldMaterial: albedo / roughness / normal / cavity from the material array in
 * object-space metres (vKitP, vKitN set in the vertex stage), emissive LED and lamp lenses. Exposes to the
 * caller's own GLSL (`after`): kitAlb, kitRough, kitMat, kitEm, kitN (object-space detail normal), kitCav.
 */
export const KIT_VERTEX_HEAD = /* glsl */ `
attribute float aKitMat;
varying vec3 vKitP;
varying vec3 vKitN;
varying float vKitMat;
varying vec3 vKitV0;
varying vec3 vKitV1;
varying vec3 vKitV2;
`;
export const KIT_VERTEX_BODY = /* glsl */ `
vKitP = position;
vKitN = normal;
vKitMat = aKitMat;
mat3 kitNM = normalMatrix;
#ifdef USE_INSTANCING
  vKitP = (instanceMatrix * vec4(position, 1.0)).xyz;
  vKitN = mat3(instanceMatrix) * normal;
#endif
// object → view rotation for the detail normal (the fragment stage has no normalMatrix)
vKitV0 = kitNM[0]; vKitV1 = kitNM[1]; vKitV2 = kitNM[2];
`;
export const KIT_FRAGMENT_HEAD = /* glsl */ `
precision highp sampler2DArray;
uniform sampler2DArray uKitAlb;
uniform sampler2DArray uKitNrm;
uniform float uKitScale;
varying vec3 vKitP;
varying vec3 vKitN;
varying float vKitMat;
varying vec3 vKitV0;
varying vec3 vKitV1;
varying vec3 vKitV2;
vec3 kitAlb = vec3(0.5);
float kitRough = 0.8;
float kitCav = 1.0;
float kitMat = 0.0;
vec3 kitEm = vec3(0.0);
vec3 kitN = vec3(0.0, 1.0, 0.0);
vec3 kit_srgb(vec3 c) { return pow(c, vec3(2.2)); }
void kit_sample() {
  kitMat = floor(vKitMat + 0.5);
  vec3 n = normalize(vKitN);
  vec3 w = pow(abs(n), vec3(4.0));
  w /= (w.x + w.y + w.z);
  vec3 p = vKitP * uKitScale;
  // planar projections: x-facing → (z, y), y-facing → (x, z), z-facing → (x, y)
  vec2 uvx = p.zy, uvy = p.xz, uvz = p.xy;
  vec4 ax = texture(uKitAlb, vec3(uvx, kitMat)), ay = texture(uKitAlb, vec3(uvy, kitMat)), az = texture(uKitAlb, vec3(uvz, kitMat));
  vec4 a = ax * w.x + ay * w.y + az * w.z;
  kitAlb = kit_srgb(a.rgb);
  kitRough = a.a;
  vec4 nx = texture(uKitNrm, vec3(uvx, kitMat)), ny = texture(uKitNrm, vec3(uvy, kitMat)), nz = texture(uKitNrm, vec3(uvz, kitMat));
  kitCav = nx.b * w.x + ny.b * w.y + nz.b * w.z;
  // whiteout-style blend of the three tangent normals into object space
  vec2 tx = nx.rg * 2.0 - 1.0, ty = ny.rg * 2.0 - 1.0, tz = nz.rg * 2.0 - 1.0;
  vec3 dn = vec3(0.0, tx.y, tx.x) * w.x * sign(n.x) + vec3(ty.x, 0.0, ty.y) * w.y * sign(n.y) + vec3(tz.x, tz.y, 0.0) * w.z * sign(n.z);
  kitN = normalize(n + dn);
  if (kitMat > 3.5 && kitMat < 5.5) kitEm = kitAlb * 2.0;   // LED diffuser / lamp lens glow (callers scale)
}
`;

export interface KitMaterialOptions extends Omit<PatchOptions, 'vertexHead' | 'vertexBody' | 'fragmentHead'> {
  vertexHead?: string; vertexBody?: string; fragmentHead?: string;
  /** Texels per metre scale: 1 = one material tile per metre. */
  scale?: number;
}

/**
 * A MeshStandardMaterial for kit geometry. The caller's `fragmentAfterMap` runs after kit_sample() and should
 * write diffuseColor.rgb (default: kitAlb × cavity); roughness and the detail normal are applied here.
 */
export function makeKitMaterial(tex: KitTextures, o: KitMaterialOptions = {}): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, metalness: 0 });
  patchWorldMaterial(mat, {
    ...o,
    vertexHead: KIT_VERTEX_HEAD + (o.vertexHead ?? ''),
    vertexBody: KIT_VERTEX_BODY + (o.vertexBody ?? ''),
    fragmentHead: KIT_FRAGMENT_HEAD + (o.fragmentHead ?? ''),
    // the patch's snow cap ran before us (it blends into the map colour): re-apply it over the kit albedo
    fragmentAfterMap: `kit_sample();\ndiffuseColor.rgb = kitAlb * mix(0.55, 1.0, kitCav) * (1.0 - 0.1 * uWet);\n` +
      (o.snowCap !== undefined ? 'diffuseColor.rgb = mix(diffuseColor.rgb, uSnowCapColor, nsCap);\nkitRough = mix(kitRough, 0.85, nsCap);\n' : '') +
      (o.fragmentAfterMap ?? ''),
    fragmentRoughness: `roughnessFactor = kitRough;\n${o.fragmentRoughness ?? ''}`,
    fragmentNormal: `{
      normal = normalize(mat3(vKitV0, vKitV1, vKitV2) * kitN);
      #ifdef DOUBLE_SIDED
        normal *= faceDirection;
      #endif
      ${o.fragmentNormal ?? ''}
    }`,
    extraUniforms: { uKitAlb: { value: tex.albedo }, uKitNrm: { value: tex.normal }, uKitScale: { value: o.scale ?? 1 }, ...o.extraUniforms },
  });
  const key = mat.customProgramCacheKey.bind(mat);
  mat.customProgramCacheKey = () => 'ns-kit|' + key();
  return mat;
}

/** Merge copies of kit pieces: [piece, matrix][] → one geometry (one draw). */
export function placePieces(kit: Kit, placements: [string, THREE.Matrix4][]): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  for (const [name, m] of placements) {
    const g = kit.pieces.get(name);
    if (!g) continue;
    const c = g.clone().applyMatrix4(m);
    if (m.determinant() < 0) {                                    // mirrored: flip each triangle back to CCW
      const ix = c.index!.array as Uint32Array;
      for (let i = 0; i < ix.length; i += 3) { const t = ix[i + 1]; ix[i + 1] = ix[i + 2]; ix[i + 2] = t; }
    }
    parts.push(c);
  }
  return mergeIndexed(parts);
}

function mergeIndexed(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  let nv = 0, ni = 0;
  for (const p of parts) { nv += p.getAttribute('position').count; ni += p.index!.count; }
  const pos = new Float32Array(nv * 3), nrm = new Float32Array(nv * 3), mat = new Float32Array(nv);
  const idx = nv > 65535 ? new Uint32Array(ni) : new Uint16Array(ni);
  let vo = 0, io = 0;
  for (const p of parts) {
    const pa = p.getAttribute('position'), na = p.getAttribute('normal'), ma = p.getAttribute('aKitMat'), ix = p.index!;
    for (let i = 0; i < pa.count; i++) {
      pos[(vo + i) * 3] = pa.getX(i); pos[(vo + i) * 3 + 1] = pa.getY(i); pos[(vo + i) * 3 + 2] = pa.getZ(i);
      nrm[(vo + i) * 3] = na.getX(i); nrm[(vo + i) * 3 + 1] = na.getY(i); nrm[(vo + i) * 3 + 2] = na.getZ(i);
      mat[vo + i] = ma.getX(i);
    }
    for (let i = 0; i < ix.count; i++) idx[io + i] = ix.getX(i) + vo;
    vo += pa.count; io += ix.count;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  g.setAttribute('aKitMat', new THREE.BufferAttribute(mat, 1));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  return g;
}
