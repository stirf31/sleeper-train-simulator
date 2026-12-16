import type { PaletteId, SignAnim, SignDesign, SignFamily, SignLibrary, AspectClass } from '../../../types/signLibrary';

/**
 * Small MOCK SignLibrary for testing layoutSigns() before Agent 2's real library lands (same interface).
 * Shapes / palettes roughly follow what the real families will look like:
 *  kanji-column 0.16–0.3, lightbox-blade 0.3–0.55 (vertical) · marquee 2.6–5, neon-script 1.8–3.2, synthwave 1.6–1.9,
 *  telemetry 6–10 (wide) · emblem 0.85–1.15 (square) · holo-portrait 0.55–1.0 (hero).
 */
const F: [SignFamily, AspectClass, number[], PaletteId[], SignAnim[]][] = [
  ['kanji-column', 'vertical', [0.17, 0.2, 0.24, 0.28, 0.19, 0.22, 0.26, 0.3], ['vermilion', 'amber', 'white', 'cyan', 'magenta', 'vermilion', 'green', 'violet'], ['powerup', 'none']],
  ['lightbox-blade', 'vertical', [0.32, 0.38, 0.45, 0.5, 0.35, 0.42, 0.55, 0.4], ['white', 'amber', 'vermilion', 'blue', 'white', 'mixed', 'amber', 'cyan'], ['none', 'buzz']],
  ['marquee', 'wide', [2.8, 3.5, 4.2, 5.0, 3.0, 4.6], ['amber', 'vermilion', 'white', 'magenta', 'mixed', 'cyan'], ['chase']],
  ['neon-script', 'wide', [1.9, 2.4, 2.9, 3.2, 2.2], ['magenta', 'cyan', 'vermilion', 'violet', 'amber'], ['powerup', 'cycle']],
  ['synthwave', 'wide', [1.6, 1.78, 1.9, 1.7], ['violet', 'magenta', 'mixed', 'blue'], ['scroll', 'frames']],
  ['telemetry', 'wide', [6, 8, 10, 7], ['cyan', 'blue', 'cyan', 'green'], ['scroll']],
  ['emblem', 'square', [1.0, 0.9, 1.1, 1.0, 0.95, 1.05], ['vermilion', 'amber', 'cyan', 'magenta', 'white', 'green'], ['pulse', 'powerup']],
  ['holo-portrait', 'vertical', [0.6, 0.7], ['violet', 'cyan'], ['frames']],
  ['holo-portrait', 'square', [1.0], ['magenta'], ['frames']],
];

export function makeMockLibrary(): SignLibrary {
  const designs: SignDesign[] = [];
  for (const [family, aspect, ratios, pals, anims] of F) {
    ratios.forEach((ratio, i) => designs.push({
      id: `${family}-${aspect[0]}${i}`, family, aspect, ratio, palette: pals[i % pals.length], hero: family === 'holo-portrait', anims, weight: 1,
    }));
  }
  const map = new Map(designs.map((d) => [d.id, d]));
  return { designs, byId: (id) => map.get(id) };
}
