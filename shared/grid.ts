import { geoEqualEarth } from "d3-geo";

/** Side of a tile in km. Equal Earth is an equal-area projection, so every tile covers the same land. */
const TILE_KM = 20;
const EARTH_RADIUS_KM = 6371;

export const COLS = 1726;
export const ROWS = 841;

/** Steps per tile in the coordinates of shapes.json. */
export const SHAPE_PRECISION = 20;

export type Box = { x0: number; y0: number; x1: number; y1: number };
/** Pre-projected outlines. Lines are flat lists: absolute x, y, then deltas, in 1 / SHAPE_PRECISION tiles. */
export type Shapes = {
  territories: Record<string, { rings: number[][]; box: Box; label: [number, number] }>;
  borders: number[][];
};

/** Projects [lon, lat] to grid units: tile (col, row) spans [col, col + 1] x [row, row + 1]. */
export const gridProjection = () =>
  geoEqualEarth()
    .scale(EARTH_RADIUS_KM / TILE_KM)
    .translate([COLS / 2, ROWS / 2])
    .precision(0.05);
