// Dev-only species line-up (verify/veg): each archetype on a snow plane under a low moon, with its triangle count.
import * as THREE from 'three';
import { U } from '../core/uniforms';
import { buildAtlas } from '../systems/vegetation/atlas';
import { vegetationMaterial } from '../systems/vegetation/material';
import { buildBirch, buildLarch, buildOak, buildShrub, buildSpruce, tris } from '../systems/vegetation/species';

const q = new URLSearchParams(location.search);
const lod = (q.get('lod') === '1' ? 1 : 0) as 0 | 1;
const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setSize(1600, 800);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.3;
document.body.style.margin = '0';
document.body.appendChild(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color(0.08, 0.1, 0.18);
scene.fog = new THREE.Fog(0x141a2c, 60, 160);
U.uMoonDir.value.set(0.45, 0.4, 0.8).normalize();
U.uMoonColor.value.setRGB(0.55, 0.6, 0.75);
const moon = new THREE.DirectionalLight(0xc8d4f0, 2.2); moon.position.copy(U.uMoonDir.value).multiplyScalar(50); scene.add(moon);
scene.add(new THREE.HemisphereLight(0x5a6a99, 0x202538, 0.9));
const ground = new THREE.Mesh(new THREE.PlaneGeometry(400, 400), new THREE.MeshStandardMaterial({ color: 0xdfe6f2, roughness: 0.95 }));
ground.rotation.x = -Math.PI / 2; scene.add(ground);
const mat = vegetationMaterial(buildAtlas(), new THREE.Vector4(-2, -1, 1e4, 2e4));
const geos: [string, THREE.BufferGeometry][] = lod === 0
  ? [['spruce', buildSpruce(11, 0)], ['spruce slim', buildSpruce(23, 0, 0.8)], ['birch ×3', buildBirch(5, 0, 3)], ['birch', buildBirch(9, 0, 1)],
     ['oak', buildOak(3)], ['larch', buildLarch(4, 0)], ['shrub', buildShrub(6)]]
  : [['spruce far', buildSpruce(11, 1)], ['birch far', buildBirch(5, 1, 2)], ['larch far', buildLarch(4, 1)]];
const xs = lod === 0 ? [-30, -21, -11, -1, 11, 23, 31] : [-12, 0, 12];
const info: string[] = [];
geos.forEach(([name, g], i) => {
  const m = new THREE.Mesh(g, mat); m.position.set(xs[i], 0, 0); scene.add(m);
  info.push(`${name}: ${tris(g)} tris`);
});
const cam = new THREE.PerspectiveCamera(40, 2, 0.1, 400);
cam.position.set(0, 7, lod === 0 ? 62 : 40); cam.lookAt(0, 6, 0);
renderer.render(scene, cam);
const zoom = q.get('zoom');
if (zoom) { const k = +zoom; cam.position.set(xs[k], 7, 16); cam.lookAt(xs[k], 6, 0); renderer.render(scene, cam); }
(window as unknown as { __info: string[] }).__info = info;
document.body.dataset.ready = '1';
