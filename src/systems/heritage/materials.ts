import * as THREE from 'three';
import type { QualityTier } from '../../types/world';
import { brushedRoughness } from './candle';
import { burlTextures, latticeAlpha, leatherTextures, marquetryTexture, sageCarpetTextures, sageWeaveTexture, shadeTexture, stringingTexture, tartanTexture } from './textures';

/**
 * PBR materials for the heritage interior. Wood is clearcoated (satin varnish over the grain), brass is brushed
 * and aged, fabrics use sheen. Fixture materials (glass pendants, linen / pleated shades, reading-light lenses)
 * carry an emissive term that HeritageLights drives per lighting mode.
 */
export function heritageMaterials(tier: QualityTier, env: THREE.Texture, walnutMap: THREE.Texture, walnutNormal: THREE.Texture) {
  const low = tier === 'low';
  const burl = burlTextures(low ? 256 : 512);
  const carpet = sageCarpetTextures();
  const leather = leatherTextures();
  const shade = shadeTexture();
  const lattice = latticeAlpha();
  const brushed = brushedRoughness();
  const N = (s: number) => new THREE.Vector2(s, s);
  const phys = (p: THREE.MeshPhysicalMaterialParameters) => new THREE.MeshPhysicalMaterial({ envMap: env, ...p });
  const H = {
    /** polished walnut for ribs, beams, frames, mouldings (darker than the panelling) */
    // oiled / waxed satin wood: no clearcoat, so lamps spread as soft warm gradients instead of round specular spots
    walnut: phys({ map: walnutMap, normalMap: walnutNormal, normalScale: N(0.22), color: '#80604a', roughness: 0.8, specularIntensity: 0.6, envMapIntensity: 0.25 }),
    burl: phys({ map: burl.map, normalMap: low ? null : burl.normal, normalScale: N(0.08), roughness: 0.6, specularIntensity: 0.7, envMapIntensity: 0.35 }),
    stringing: phys({ map: stringingTexture(), roughness: 0.74, specularIntensity: 0.65, envMapIntensity: 0.3 }),
    marq0: phys({ map: marquetryTexture(0), roughness: 0.72, specularIntensity: 0.65, envMapIntensity: 0.3 }),
    marq1: phys({ map: marquetryTexture(1), roughness: 0.72, specularIntensity: 0.65, envMapIntensity: 0.3 }),
    ceiling: new THREE.MeshStandardMaterial({ color: '#e4dccd', roughness: 0.9 }),
    carpet: new THREE.MeshStandardMaterial({ map: carpet.map, normalMap: low ? null : carpet.normal, normalScale: N(0.6), roughness: 0.97 }),
    brass: new THREE.MeshStandardMaterial({ color: '#b8925a', metalness: 1, roughness: 1, roughnessMap: brushed, envMap: env, envMapIntensity: 0.5 }),
    brassDark: new THREE.MeshStandardMaterial({ color: '#7d5f35', metalness: 1, roughness: 0.45, envMap: env, envMapIntensity: 0.8 }),
    lattice: new THREE.MeshStandardMaterial({ color: '#b48a4e', metalness: 1, roughness: 0.38, alphaMap: lattice, alphaTest: 0.5, envMap: env, envMapIntensity: 0.9 }),
    recess: new THREE.MeshStandardMaterial({ color: '#120c08', roughness: 0.9 }),
    leather: phys({ map: leather.map, normalMap: low ? null : leather.normal, normalScale: N(0.5), roughness: 0.55, clearcoat: 0.2, clearcoatRoughness: 0.5, envMapIntensity: 0.35 }),
    tartan: phys({ map: tartanTexture(), roughness: 0.92, sheen: 0.7, sheenColor: new THREE.Color('#7fa6a0'), sheenRoughness: 0.5 }),
    sage: phys({ map: sageWeaveTexture(), roughness: 0.94, sheen: 0.6, sheenColor: new THREE.Color('#c9d6b2'), sheenRoughness: 0.55 }),
    headboard: phys({ map: shade, color: '#d6a550', roughness: 0.85, sheen: 0.8, sheenColor: new THREE.Color('#ffd98a'), sheenRoughness: 0.45 }),
    silver: new THREE.MeshStandardMaterial({ color: '#d8d6d2', metalness: 1, roughness: 0.18, envMap: env, envMapIntensity: 1.1 }),
    // dim aged mirror glass (no planar reflector): a dark warm tint and soft roughness, so lamps read as gentle
    // smudges of light rather than pinpoint orbs floating in an env reflection
    mirror: new THREE.MeshStandardMaterial({ color: '#5a4c40', metalness: 1, roughness: 0.32, envMap: env, envMapIntensity: 0.45 }),
    crystal: phys({ color: '#f4f6f8', roughness: 0.03, metalness: 0, transparent: true, opacity: 0.32, depthWrite: false, clearcoat: 1, envMapIntensity: 2.2, specularIntensity: 1 }),
    /** emissive fixtures (intensity driven per mode) */
    pendantGlass: phys({ color: '#fff4e2', roughness: 0.08, transparent: true, opacity: 0.82, emissive: new THREE.Color(1, 0.8, 0.55), emissiveIntensity: 0, clearcoat: 1, envMapIntensity: 1.6 }),
    pleatShade: new THREE.MeshStandardMaterial({ map: shade, roughness: 0.95, emissive: new THREE.Color(1, 0.8, 0.55), emissiveMap: shade, emissiveIntensity: 0, side: THREE.DoubleSide }),
    linenShade: new THREE.MeshStandardMaterial({ map: shade, roughness: 0.92, emissive: new THREE.Color(1, 0.8, 0.55), emissiveMap: shade, emissiveIntensity: 0 }),
    lens: new THREE.MeshStandardMaterial({ color: '#f6ead6', roughness: 0.3, emissive: new THREE.Color(1, 0.85, 0.6), emissiveIntensity: 0 }),
    /** EPDM weatherstrip seating the glass: dark, matte, a faint broad sheen */
    rubber: new THREE.MeshStandardMaterial({ color: '#141312', roughness: 0.72, metalness: 0, envMap: env, envMapIntensity: 0.15 }),
    blind: new THREE.MeshStandardMaterial({ map: shade, color: '#f0e4cc', roughness: 0.92 }),
    stem: new THREE.MeshStandardMaterial({ color: '#56703f', roughness: 0.7 }),
    petal: new THREE.MeshStandardMaterial({ color: '#f1ede2', roughness: 0.6, side: THREE.DoubleSide }),
  };
  for (const m of [H.burl, H.stringing]) m.map!.repeat.set(1, 1);
  return H;
}
export type HMats = ReturnType<typeof heritageMaterials>;
