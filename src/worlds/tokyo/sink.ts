import type * as THREE from 'three';

/** Light candidate sink: train-local straight-track position (x, y, z = d − u), radius, colour, intensity. */
export type LightSink = (x: number, y: number, z: number, r: number, c: THREE.Color, k: number) => void;
