import * as THREE from 'three';
import { buildArchBridge, type BridgeSpec } from '../systems/bridge';

/**
 * Standalone preview of the gorge bridge (dev only). Bundled with esbuild into dist-bridge/.
 * URL params: ?view=side|below|window|rim  &exp=<exposure>
 */

const LEN = 560;
const WALL = 110;
const FLOOR = -300;

const meanderF = (x: number) => 18 * Math.sin(x / 140) + 8 * Math.sin(x / 47 + 1.3);
const riverZ = (x: number) => -LEN / 2 + meanderF(x) * 1.4;

function ground(x: number, z: number) {
  const meander = meanderF(x);
  const inside = Math.min(-z, z + LEN) + meander * 0.25;
  const n = 4 * Math.sin(x * 0.043 + z * 0.021) + 2.5 * Math.sin(x * 0.11 - z * 0.07) + 1.2 * Math.sin(x * 0.31 + z * 0.23);
  if (inside <= 0) return -1.5 + Math.min(40, -inside * 0.06) + n * 0.3;
  const u = Math.min(1, inside / WALL);
  // convex-concave wall with a rock bench around a third of the way down
  const prof = Math.pow(u, 1.3) + 0.04 * Math.sin(u * Math.PI * 3);
  let y = FLOOR * Math.min(1, prof) + n * (u < 1 ? 1.6 : 0.6);
  // river channel winding along the gorge floor
  const rz = riverZ(x);
  const dr = Math.abs(z - rz);
  if (u >= 1) y -= 3 * Math.max(0, 1 - dr / 22);
  return y;
}

const spec: BridgeSpec = {
  length: LEN,
  deckY: -0.32,
  // springings seated on the mock walls (the module expects the caller's springing to sit on the rock)
  springA: { z: -70, y: (ground(-11, -70) + ground(11, -70)) / 2 + 2 },
  springB: { z: -LEN + 70, y: (ground(-11, -LEN + 70) + ground(11, -LEN + 70)) / 2 + 2 },
  ground,
};

const params = new URLSearchParams(location.search);
const view = params.get('view') ?? 'side';

const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(1);
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = Number(params.get('exp') ?? 1.0);
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color('#1a2640');
scene.fog = new THREE.FogExp2('#1a2640', 0.0012);
scene.add(new THREE.HemisphereLight('#7d94c8', '#1b2130', 0.9));
const moon = new THREE.DirectionalLight('#b8c8ff', 0.9);
moon.position.set(-300, 400, 200);
scene.add(moon);

// crude snow-cap emulation like the caller's patch: whiten upward-facing fragments
function snowy<T extends THREE.MeshStandardMaterial>(m: T, amount = 0.85): T {
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying float vUpN;')
      .replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>\nvUpN = normalize(mat3(modelMatrix) * objectNormal).y;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vUpN;')
      .replace('#include <color_fragment>', `#include <color_fragment>\n diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.86,0.9,0.97), ${amount.toFixed(2)} * smoothstep(0.55, 0.8, vUpN));`);
  };
  return m;
}

// mock gorge terrain
{
  const W = 2400, D = 1500, SX = 240, SZ = 300;
  const g = new THREE.PlaneGeometry(W, D, SX, SZ).rotateX(-Math.PI / 2).translate(0, 0, -LEN / 2);
  const p = g.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) p.setY(i, ground(p.getX(i), p.getZ(i)));
  g.computeVertexNormals();
  const n = g.getAttribute('normal') as THREE.BufferAttribute;
  const col = new Float32Array(p.count * 3);
  const rock = new THREE.Color('#2b2c33'), snow = new THREE.Color('#c9d3e4'), water = new THREE.Color('#0c1422'), c = new THREE.Color();
  for (let i = 0; i < p.count; i++) {
    const ny = n.getY(i), y = p.getY(i);
    c.copy(rock).lerp(snow, THREE.MathUtils.smoothstep(ny, 0.55, 0.85));
    if (Math.abs(p.getZ(i) - riverZ(p.getX(i))) < 16 && y < FLOOR + 6) c.copy(water);
    c.toArray(col, i * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  scene.add(new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 })));
}

const steel = snowy(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7, metalness: 0.3 }));
const concrete = snowy(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 }));
const lampMat = new THREE.MeshStandardMaterial({ vertexColors: true, emissive: '#ff2a10', emissiveIntensity: 3 });
const t0 = performance.now();
const bridge = buildArchBridge(spec, { steel, concrete, lamp: lampMat });
const buildMs = performance.now() - t0;
if (!params.has('nobridge')) scene.add(bridge.group);
for (const lp of bridge.lamps) {
  const l = new THREE.PointLight('#ff4020', 8, 25, 2);
  l.position.copy(lp);
  scene.add(l);
}

// mock rails so the deck reads at window scale
{
  const rail = new THREE.MeshStandardMaterial({ color: '#555a62', metalness: 0.8, roughness: 0.4 });
  for (const x of [-0.7175, 0.7175]) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.15, LEN + 60), rail);
    m.position.set(x, -0.075, -LEN / 2);
    scene.add(m);
  }
  const sl = new THREE.InstancedMesh(new THREE.BoxGeometry(2.4, 0.17, 0.24), new THREE.MeshStandardMaterial({ color: '#3a332e' }), 900);
  const mm = new THREE.Matrix4();
  for (let i = 0; i < 900; i++) { mm.makeTranslation(0, -0.235, 30 - i * 0.68); sl.setMatrixAt(i, mm); }
  scene.add(sl);
}

const cam = new THREE.PerspectiveCamera(50, innerWidth / innerHeight, 0.3, 6000);
const views: Record<string, [THREE.Vector3Tuple, THREE.Vector3Tuple, number]> = {
  side: [[-560, -120, -280], [0, -140, -280], 55],
  below: [[-150, -292, -215], [0, -80, -290], 62],
  window: [[1.5, 2.4, -250], [100, -120, -262], 62],
  window2: [[1.5, 2.4, -120], [70, -95, -190], 62],
  rim: [[-210, 70, 30], [0, -120, -260], 55],
  arch: [[-170, -170, -60], [0, -110, -260], 60],
  bent: [[-70, -80, -175], [0, -100, -120], 60],
  face: [[0, -100, -72], [0, -100, -200], 60],
  deck: [[-14, 3, -210], [0, -6, -300], 55],
};
const v = views[view] ?? views.side;
cam.position.set(...v[0]);
cam.fov = v[2];
cam.updateProjectionMatrix();
cam.lookAt(...v[1]);

renderer.render(scene, cam);
renderer.render(scene, cam);
const info = renderer.info.render;
let tris = 0;
for (const c of bridge.group.children) tris += ((c as THREE.Mesh).geometry.getAttribute('position').count) / 3;
(window as unknown as { __bridge: unknown }).__bridge = {
  tris, meshes: bridge.group.children.length, lamps: bridge.lamps.length, buildMs, frameCalls: info.calls, glError: renderer.getContext().getError(),
};
document.title = 'ready';
