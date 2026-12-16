import type { Kit } from './kit';

/**
 * Tube icons (original motifs), drawn as bent-glass paths in a box centred at (cx, cy) of size s (design units).
 * Each returns the next free element index so callers can chain staggered ignition.
 */
export type Icon = (k: Kit, cx: number, cy: number, s: number, slot: number, elem: number, slot2?: number) => number;
const TAU = Math.PI * 2;

export const steam: Icon = (k, cx, cy, s, slot, e) => {
  for (let i = -1; i <= 1; i++) k.tubePath(slot, e + i + 1, (g) => {
    const x = cx + i * s * 0.22;
    g.moveTo(x, cy + s * 0.4);
    g.bezierCurveTo(x - s * 0.14, cy + s * 0.15, x + s * 0.14, cy - s * 0.05, x, cy - s * 0.4);
  });
  return e + 3;
};
export const onsen: Icon = (k, cx, cy, s, slot, e, slot2 = slot) => {
  k.tubePath(slot2, e, (g) => g.ellipse(cx, cy + s * 0.28, s * 0.42, s * 0.16, 0, 0.15 * Math.PI, 0.85 * Math.PI, true));
  return steam(k, cx, cy - s * 0.12, s * 0.7, slot, e + 1);
};
export const cup: Icon = (k, cx, cy, s, slot, e, slot2 = slot) => {
  k.tubePath(slot, e, (g) => {
    g.moveTo(cx - s * 0.36, cy - s * 0.08); g.lineTo(cx - s * 0.3, cy + s * 0.3);
    g.quadraticCurveTo(cx, cy + s * 0.42, cx + s * 0.3, cy + s * 0.3); g.lineTo(cx + s * 0.36, cy - s * 0.08); g.closePath();
  });
  k.tubePath(slot, e, (g) => g.arc(cx + s * 0.42, cy + s * 0.08, s * 0.12, -0.5 * Math.PI, 0.5 * Math.PI));
  k.tubePath(slot2, e + 1, (g) => { g.moveTo(cx - s * 0.46, cy + s * 0.46); g.lineTo(cx + s * 0.46, cy + s * 0.46); });
  return steam(k, cx, cy - s * 0.32, s * 0.42, slot2, e + 2);
};
export const star: Icon = (k, cx, cy, s, slot, e) => {
  k.tubePath(slot, e, (g) => {
    for (let i = 0; i < 10; i++) {
      const a = -Math.PI / 2 + (i * TAU) / 10, r = (i & 1 ? 0.2 : 0.48) * s;
      if (i === 0) g.moveTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r); else g.lineTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
    }
    g.closePath();
  });
  return e + 1;
};
export const moon: Icon = (k, cx, cy, s, slot, e) => {
  k.tubePath(slot, e, (g) => {
    g.arc(cx, cy, s * 0.44, 0.35 * Math.PI, 1.65 * Math.PI);
    g.arc(cx + s * 0.2, cy - s * 0.06, s * 0.34, 1.52 * Math.PI, 0.48 * Math.PI, true);
    g.closePath();
  });
  return e + 1;
};
export const rocket: Icon = (k, cx, cy, s, slot, e, slot2 = slot) => {
  k.tubePath(slot, e, (g) => {
    g.moveTo(cx, cy - s * 0.48);
    g.bezierCurveTo(cx + s * 0.2, cy - s * 0.3, cx + s * 0.18, cy + s * 0.1, cx + s * 0.12, cy + s * 0.24);
    g.lineTo(cx - s * 0.12, cy + s * 0.24);
    g.bezierCurveTo(cx - s * 0.18, cy + s * 0.1, cx - s * 0.2, cy - s * 0.3, cx, cy - s * 0.48);
  });
  k.tubePath(slot, e, (g) => g.arc(cx, cy - s * 0.12, s * 0.07, 0, TAU));
  k.tubePath(slot, e + 1, (g) => {
    g.moveTo(cx - s * 0.13, cy + s * 0.06); g.lineTo(cx - s * 0.27, cy + s * 0.3); g.lineTo(cx - s * 0.12, cy + s * 0.24);
    g.moveTo(cx + s * 0.13, cy + s * 0.06); g.lineTo(cx + s * 0.27, cy + s * 0.3); g.lineTo(cx + s * 0.12, cy + s * 0.24);
  });
  k.tubePath(slot2, e + 2, (g) => { g.moveTo(cx - s * 0.06, cy + s * 0.32); g.quadraticCurveTo(cx, cy + s * 0.56, cx + s * 0.06, cy + s * 0.32); });
  return e + 3;
};
export const heart: Icon = (k, cx, cy, s, slot, e) => {
  k.tubePath(slot, e, (g) => {
    g.moveTo(cx, cy + s * 0.42);
    g.bezierCurveTo(cx - s * 0.55, cy + s * 0.02, cx - s * 0.42, cy - s * 0.5, cx, cy - s * 0.2);
    g.bezierCurveTo(cx + s * 0.42, cy - s * 0.5, cx + s * 0.55, cy + s * 0.02, cx, cy + s * 0.42);
  });
  return e + 1;
};
export const fish: Icon = (k, cx, cy, s, slot, e, slot2 = slot) => {
  k.tubePath(slot, e, (g) => {
    g.moveTo(cx - s * 0.46, cy);
    g.bezierCurveTo(cx - s * 0.2, cy - s * 0.34, cx + s * 0.22, cy - s * 0.3, cx + s * 0.3, cy);
    g.lineTo(cx + s * 0.5, cy - s * 0.2); g.lineTo(cx + s * 0.46, cy); g.lineTo(cx + s * 0.5, cy + s * 0.2); g.lineTo(cx + s * 0.3, cy);
    g.bezierCurveTo(cx + s * 0.22, cy + s * 0.3, cx - s * 0.2, cy + s * 0.34, cx - s * 0.46, cy);
  });
  k.tubePath(slot2, e + 1, (g) => { g.arc(cx - s * 0.26, cy - s * 0.05, s * 0.04, 0, TAU); });
  k.tubePath(slot2, e + 1, (g) => { g.moveTo(cx - s * 0.12, cy - s * 0.2); g.quadraticCurveTo(cx - s * 0.04, cy, cx - s * 0.12, cy + s * 0.2); });
  k.tubePath(slot2, e + 2, (g) => { g.moveTo(cx - s * 0.02, cy - s * 0.27); g.quadraticCurveTo(cx + s * 0.06, cy - s * 0.42, cx + s * 0.16, cy - s * 0.26); });
  return e + 3;
};
export const torii: Icon = (k, cx, cy, s, slot, e) => {
  k.tubePath(slot, e, (g) => {
    g.moveTo(cx - s * 0.5, cy - s * 0.36); g.quadraticCurveTo(cx, cy - s * 0.28, cx + s * 0.5, cy - s * 0.36);
    g.moveTo(cx - s * 0.38, cy - s * 0.18); g.lineTo(cx + s * 0.38, cy - s * 0.18);
  });
  k.tubePath(slot, e + 1, (g) => {
    g.moveTo(cx - s * 0.28, cy - s * 0.32); g.lineTo(cx - s * 0.32, cy + s * 0.46);
    g.moveTo(cx + s * 0.28, cy - s * 0.32); g.lineTo(cx + s * 0.32, cy + s * 0.46);
    g.moveTo(cx, cy - s * 0.3); g.lineTo(cx, cy - s * 0.18);
  });
  return e + 2;
};
export const catFace: Icon = (k, cx, cy, s, slot, e, slot2 = slot) => {
  k.tubePath(slot, e, (g) => {
    g.moveTo(cx - s * 0.4, cy + s * 0.05); g.lineTo(cx - s * 0.36, cy - s * 0.44); g.lineTo(cx - s * 0.12, cy - s * 0.24);
    g.quadraticCurveTo(cx, cy - s * 0.28, cx + s * 0.12, cy - s * 0.24); g.lineTo(cx + s * 0.36, cy - s * 0.44); g.lineTo(cx + s * 0.4, cy + s * 0.05);
    g.bezierCurveTo(cx + s * 0.42, cy + s * 0.42, cx - s * 0.42, cy + s * 0.42, cx - s * 0.4, cy + s * 0.05);
  });
  k.tubePath(slot2, e + 1, (g) => {
    g.moveTo(cx - s * 0.24, cy - s * 0.02); g.quadraticCurveTo(cx - s * 0.17, cy - s * 0.09, cx - s * 0.1, cy - s * 0.02);
    g.moveTo(cx + s * 0.1, cy - s * 0.02); g.quadraticCurveTo(cx + s * 0.17, cy - s * 0.09, cx + s * 0.24, cy - s * 0.02);
  });
  k.tubePath(slot2, e + 2, (g) => {
    g.moveTo(cx - s * 0.06, cy + s * 0.12); g.quadraticCurveTo(cx, cy + s * 0.2, cx, cy + s * 0.12); g.quadraticCurveTo(cx, cy + s * 0.2, cx + s * 0.06, cy + s * 0.12);
    for (const sx of [-1, 1]) { g.moveTo(cx + sx * s * 0.18, cy + s * 0.1); g.lineTo(cx + sx * s * 0.5, cy + s * 0.04); g.moveTo(cx + sx * s * 0.18, cy + s * 0.16); g.lineTo(cx + sx * s * 0.5, cy + s * 0.2); }
  });
  return e + 3;
};
export const bowl: Icon = (k, cx, cy, s, slot, e, slot2 = slot) => {
  k.tubePath(slot, e, (g) => {
    g.moveTo(cx - s * 0.48, cy); g.lineTo(cx + s * 0.48, cy);
    g.bezierCurveTo(cx + s * 0.46, cy + s * 0.36, cx - s * 0.46, cy + s * 0.36, cx - s * 0.48, cy);
    g.moveTo(cx - s * 0.16, cy + s * 0.34); g.lineTo(cx + s * 0.16, cy + s * 0.34);
  });
  k.tubePath(slot2, e + 1, (g) => { g.moveTo(cx + s * 0.05, cy + s * 0.05); g.lineTo(cx + s * 0.5, cy - s * 0.42); g.moveTo(cx + s * 0.13, cy + s * 0.08); g.lineTo(cx + s * 0.56, cy - s * 0.34); });
  return steam(k, cx - s * 0.12, cy - s * 0.26, s * 0.42, slot2, e + 2);
};
export const record: Icon = (k, cx, cy, s, slot, e, slot2 = slot) => {
  k.tubePath(slot, e, (g) => g.arc(cx, cy, s * 0.48, 0, TAU));
  k.tubePath(slot, e + 1, (g) => g.arc(cx, cy, s * 0.22, 0, TAU));
  k.tubePath(slot2, e + 2, (g) => g.arc(cx, cy, s * 0.035, 0, TAU));
  k.tubePath(slot2, e + 3, (g) => { g.arc(cx, cy, s * 0.36, -0.2 * Math.PI, 0.25 * Math.PI); g.moveTo(cx + Math.cos(0.8 * Math.PI) * s * 0.3, cy + Math.sin(0.8 * Math.PI) * s * 0.3); g.arc(cx, cy, s * 0.3, 0.8 * Math.PI, 1.15 * Math.PI); });
  return e + 4;
};
export const note: Icon = (k, cx, cy, s, slot, e) => {
  k.tubePath(slot, e, (g) => {
    g.ellipse(cx - s * 0.18, cy + s * 0.3, s * 0.14, s * 0.1, -0.4, 0, TAU);
    g.moveTo(cx - s * 0.05, cy + s * 0.28); g.lineTo(cx - s * 0.05, cy - s * 0.42); g.quadraticCurveTo(cx + s * 0.2, cy - s * 0.3, cx + s * 0.28, cy - s * 0.08);
  });
  return e + 1;
};
export const planet: Icon = (k, cx, cy, s, slot, e, slot2 = slot) => {
  k.tubePath(slot, e, (g) => g.arc(cx, cy, s * 0.26, 0, TAU));
  k.tubePath(slot2, e + 1, (g) => { g.ellipse(cx, cy, s * 0.5, s * 0.14, -0.35, 0.08 * Math.PI, 0.92 * Math.PI, true); });
  return e + 2;
};
export const cocktail: Icon = (k, cx, cy, s, slot, e, slot2 = slot) => {
  k.tubePath(slot, e, (g) => {
    g.moveTo(cx - s * 0.4, cy - s * 0.38); g.lineTo(cx + s * 0.4, cy - s * 0.38); g.lineTo(cx, cy + s * 0.06); g.closePath();
    g.moveTo(cx, cy + s * 0.06); g.lineTo(cx, cy + s * 0.4); g.moveTo(cx - s * 0.2, cy + s * 0.44); g.lineTo(cx + s * 0.2, cy + s * 0.44);
  });
  k.tubePath(slot2, e + 1, (g) => { g.arc(cx + s * 0.22, cy - s * 0.42, s * 0.1, 0, TAU); g.moveTo(cx + s * 0.06, cy - s * 0.2); g.lineTo(cx + s * 0.34, cy - s * 0.56); });
  return e + 2;
};
