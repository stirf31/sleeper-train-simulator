import * as THREE from 'three';
import { buildArchBridge } from '../../src/systems/bridge';
const g = (x: number, z: number) => { const ins = Math.min(-z, z + 560); if (ins <= 0) return -1.5; const u = Math.min(1, ins / 110); return -300 * Math.pow(u, 1.3); };
const m = new THREE.MeshStandardMaterial();
const b = buildArchBridge({ length: 560, deckY: -0.32, springA: { z: -70, y: g(0,-70)+2 }, springB: { z: -490, y: g(0,-490)+2 }, ground: g }, { steel: m, concrete: m, lamp: m });
let bad = 0;
for (const mesh of b.group.children as THREE.Mesh[]) {
  const p = mesh.geometry.getAttribute('position');
  for (let i = 0; i < p.count; i += 3) {
    // conservative: any triangle whose bbox intrudes into |x|<1.75, y>deckY+1e-3
    let x0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let k = 0; k < 3; k++) { x0 = Math.min(x0, p.getX(i + k)); x1 = Math.max(x1, p.getX(i + k)); y1 = Math.max(y1, p.getY(i + k)); }
    if (y1 > -0.32 + 1e-3 && x1 > -1.75 && x0 < 1.75) bad++;
  }
}
console.log('corridor intrusions', bad, 'tris', b.group.children.map((m) => (m as THREE.Mesh).geometry.getAttribute('position').count / 3), 'lamps', b.lamps.map((v) => v.toArray().map((q) => q.toFixed(1)).join(',')).join(' '));
