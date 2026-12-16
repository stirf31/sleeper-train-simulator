import * as THREE from 'three';
import type { CabinSystem } from '../systems/cabin';

/** Window-glass QA hooks for window.__NS (headless shots: verify/glass/*.py). */
export function windowQa(renderer: THREE.WebGLRenderer, cabin: CabinSystem, cam: () => THREE.PerspectiveCamera) {
  return {
    /** Frame the k-th largest sliding drop (or a pane point in mm) from `dist` m inside, at a narrow fov. The rendered
     *  camera is set directly (world space): render without stepping, the rig re-places it on the next step. */
    windowFocus(k = 0, dist = 0.25, fov = 16, xmm?: number, ymm?: number) {
      const sl = cabin.windowSliders;
      const t = xmm !== undefined && ymm !== undefined ? { x: xmm, y: ymm, r: 0 } : sl.sort((a, b) => b.r - a.r)[k % Math.max(1, sl.length)];
      if (!t) return null;
      const { p, n } = cabin.paneFrame(t.x, t.y);
      const c = cam();
      c.position.set(p.x + n.x * dist, p.y + n.y * dist + 0.03, p.z + n.z * dist);
      c.up.set(0, 1, 0); c.lookAt(p); c.fov = fov; c.updateProjectionMatrix(); c.updateMatrixWorld();
      return t;
    },
    /** Window sim counters. */
    windowStats() { return { ...cabin.windowStats }; },
    /** Sim targets as a data URL. drops: R snow · G water (inside the rim) · B |slope|;  trail: R clear · G wet. */
    dumpWindow(which: 'drops' | 'trail' = 'drops') {
      const rt = which === 'drops' ? cabin.windowTargets.drops : cabin.windowTargets.trail;
      const w = rt.width, h = rt.height, buf = new Uint16Array(w * h * 4);
      renderer.readRenderTargetPixels(rt, 0, 0, w, h, buf);
      const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
      const ctx = cv.getContext('2d')!, img = ctx.createImageData(w, h), f = THREE.DataUtils.fromHalfFloat;
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const i = ((h - 1 - y) * w + x) * 4, o = (y * w + x) * 4;
        const r = f(buf[i]), g = f(buf[i + 1]), b = f(buf[i + 2]), a = f(buf[i + 3]);
        if (which === 'drops') {
          img.data[o] = Math.min(255, r * 255); img.data[o + 1] = a > 0.5 ? 255 : 0; img.data[o + 2] = Math.min(255, Math.hypot(g, b) * 160);
        } else { img.data[o] = Math.min(255, r * 255); img.data[o + 1] = Math.min(255, g * 255); img.data[o + 2] = 0; }
        img.data[o + 3] = 255;
      }
      ctx.putImageData(img, 0, 0);
      return cv.toDataURL('image/png');
    },
  };
}
