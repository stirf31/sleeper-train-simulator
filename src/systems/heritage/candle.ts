import * as THREE from 'three';

/**
 * Candle look-dev: a Fresnel-feathered teardrop flame (blue base cup, yellow-white incandescent core, amber edges,
 * sway anchored at the wick), wax maps for a warm sub-surface glow that is brightest at the melted rim and fades down
 * the shaft, and a faint additive halo sprite (the bloom threshold stays high indoors, so the halo carries the glow).
 */
export const FLAME_H = 0.042;

export function flameGeometry() {
  // teardrop: round belly low, long tapering tip; origin at the wick
  const prof = [[0, 0], [0.0035, 0.0015], [0.0068, 0.007], [0.0078, 0.014], [0.0068, 0.021], [0.0048, 0.028], [0.0026, 0.035], [0.0009, 0.04], [0, FLAME_H]];
  return new THREE.LatheGeometry(prof.map(([r, y]) => new THREE.Vector2(r, y)), 24).translate(0, -0.003, 0);
}

export function flameMaterial(uTime: { value: number }) {
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: { uTime, uSway: { value: new THREE.Vector2() }, uLevel: { value: 1 } },
    vertexShader: /* glsl */ `
      uniform float uTime; uniform vec2 uSway;
      varying float vY; varying vec3 vNv; varying vec3 vPv;
      void main() {
        vY = clamp((position.y + 0.003) / ${FLAME_H.toFixed(3)}, 0.0, 1.0);
        vec3 p = position;
        // sway grows with height (anchored at the wick) + a slow lick travelling up the tongue
        float h2 = vY * vY;
        p.x += (uSway.x + 0.0012 * sin(uTime * 7.3 - vY * 5.0)) * h2;
        p.z += (uSway.y + 0.0009 * sin(uTime * 5.1 - vY * 4.0 + 1.3)) * h2;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        vPv = mv.xyz;
        vNv = normalize(normalMatrix * normal);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      uniform float uLevel;
      varying float vY; varying vec3 vNv; varying vec3 vPv;
      void main() {
        float facing = abs(dot(normalize(vNv), normalize(-vPv)));      // 1 at the centre of the silhouette, 0 at its edge
        float edge = smoothstep(0.0, 0.65, facing);                     // feathered: no hard mesh rim
        vec3 blue = vec3(0.10, 0.22, 0.95) * 1.1;
        vec3 amber = vec3(4.2, 1.55, 0.32);
        vec3 core = vec3(7.5, 5.6, 2.9);
        float cup = 1.0 - smoothstep(0.04, 0.22, vY);                   // faint blue base cup
        vec3 c = mix(amber, blue, cup * (1.0 - smoothstep(0.3, 0.8, facing) * 0.5));
        float coreM = smoothstep(0.45, 0.95, facing) * smoothstep(0.14, 0.38, vY) * (1.0 - smoothstep(0.62, 0.92, vY));
        c = mix(c, core, coreM);
        float a = edge * (1.0 - smoothstep(0.72, 1.0, vY) * 0.75) * mix(0.55, 1.0, 1.0 - cup);
        gl_FragColor = vec4(c * a * uLevel, a);
      }`,
  });
}

/** Height-based wax maps along the lathe profile's v (0 base → side → melted rim → pool centre at 1). */
export function waxMaps(vRim0: number, vRim1: number) {
  const n = 256;
  const mk = () => { const c = document.createElement('canvas'); c.width = 4; c.height = n; return c; };
  const ec = mk(), rc = mk();
  const eg = ec.getContext('2d')!, rg = rc.getContext('2d')!;
  for (let i = 0; i < n; i++) {
    const v = 1 - i / n; // canvas row 0 = v 1 (flipY)
    // glow: exponential fall-off below the rim (light scattering down through the wax), pool a little dimmer
    const below = Math.max(0, vRim0 - v);
    let e = v < vRim0 ? Math.exp(-below * 14) : v <= vRim1 ? 1 : 0.75;
    e = Math.pow(e, 1.2);
    eg.fillStyle = `rgb(${Math.round(255 * e)},${Math.round(190 * e)},${Math.round(120 * e)})`;
    eg.fillRect(0, i, 4, 1);
    const r = v < vRim0 ? 0.62 : v <= vRim1 ? 0.4 : 0.16;            // matte shaft, satin rim, glossy melt pool
    rg.fillStyle = `rgb(${Math.round(255 * r)},${Math.round(255 * r)},${Math.round(255 * r)})`;
    rg.fillRect(0, i, 4, 1);
  }
  const t = (c: HTMLCanvasElement, srgb: boolean) => { const x = new THREE.CanvasTexture(c); x.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace; return x; };
  return { emissive: t(ec, true), rough: t(rc, false) };
}

/** Soft radial halo (additive sprite) around the flame. */
export function haloSprite() {
  const n = 128, c = document.createElement('canvas');
  c.width = c.height = n;
  const g = c.getContext('2d')!;
  const gr = g.createRadialGradient(n / 2, n / 2, 0, n / 2, n / 2, n / 2);
  gr.addColorStop(0, 'rgba(255,190,110,1)');
  gr.addColorStop(0.18, 'rgba(255,150,70,0.45)');
  gr.addColorStop(0.5, 'rgba(255,120,50,0.12)');
  gr.addColorStop(1, 'rgba(255,110,40,0)');
  g.fillStyle = gr; g.fillRect(0, 0, n, n);
  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0.22, color: new THREE.Color(1, 0.85, 0.65) }));
  s.scale.set(0.16, 0.16, 1);
  s.renderOrder = 6;
  return s;
}

/** Brushed-metal roughness: fine streaks along u (satin brass instead of a mirror). */
export function brushedRoughness() {
  const w = 256, h = 64, c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d')!;
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let y = 0; y < h; y++) {
    const r = 0.42 + 0.14 * rnd();
    g.fillStyle = `rgb(${Math.round(255 * r)},${Math.round(255 * r)},${Math.round(255 * r)})`;
    g.fillRect(0, y, w, 1);
  }
  for (let k = 0; k < 140; k++) { const y = rnd() * h, r = 0.35 + 0.3 * rnd(); g.fillStyle = `rgba(${Math.round(255 * r)},${Math.round(255 * r)},${Math.round(255 * r)},0.5)`; g.fillRect(rnd() * w, y, 20 + rnd() * 120, 1); }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.NoColorSpace;
  t.repeat.set(6, 6);
  return t;
}
