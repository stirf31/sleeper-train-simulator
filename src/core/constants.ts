// Train layout shared by train, cabin, weather (flake culling) and the window-spill shader.
export const TRAIN = {
  carriageLength: 21.6,
  gap: 1.0,
  count: 3,
  halfWidth: 1.47,
  bodyBottom: 0.98,
  roofTop: 4.12,
  floorY: 1.15,
  /** Compartment windows on the scenic (+X) side: centres every `compartmentPitch` from the carriage centre. */
  compartmentPitch: 3.9,
  compartmentsPerSide: 2, // -> windows at 0, ±3.9, ±7.8
  scenicWindow: { width: 1.7, height: 1.0, centerY: 2.45 },
  /** Corridor windows on the -X side. */
  corridorPitch: 2.6,
  corridorWindow: { width: 1.1, height: 0.82, centerY: 2.5 },
  /** Index of our carriage (centre). */
  ourCarriage: 1,
} as const;

export const CARRIAGE_PITCH = TRAIN.carriageLength + TRAIN.gap;
export const carriageCenterZ = (i: number) => (i - (TRAIN.count - 1) / 2) * CARRIAGE_PITCH;
export const TRAIN_HALF_EXTENT = (TRAIN.count * CARRIAGE_PITCH) / 2;

/** Compartment interior bounds (train-local, our carriage centred at z = 0). */
export const CABIN = {
  xCorridor: -0.62,
  xOuter: 1.36,
  zMin: -1.92,
  zMax: 1.92,
  floorY: TRAIN.floorY,
  ceilingY: 3.42,
  window: { zMin: -0.85, zMax: 0.85, yMin: 1.95, yMax: 2.95 },
} as const;

/** Floating-origin step for scrolling world objects (golden-line render/origin.js pattern). */
export const ORIGIN_STEP = 1024;
