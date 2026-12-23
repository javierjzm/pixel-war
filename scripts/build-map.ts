/**
 * Rasterises Natural Earth countries into the game grid. Run with `npm run build:map`.
 * Changing the output renumbers tiles, so never regenerate it once the game has started.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { geoPath } from "d3-geo";
import isoCountries from "i18n-iso-countries";
import { feature } from "topojson-client";
import type { GeometryCollection, Topology } from "topojson-specification";
import { COLS, gridProjection, ROWS } from "../shared/grid.ts";

type Countries = Topology<{ countries: GeometryCollection<{ name: string }>; land?: GeometryCollection }>;
const topology: Countries = JSON.parse(readFileSync("node_modules/world-atlas/countries-50m.json", "utf8"));

// Shapes without an ISO code of their own. Siachen Glacier is left out: it has no assigned country.
const special: Record<string, string> = {
  Somaliland: "SO",
  Kosovo: "XK",
  "N. Cyprus": "CY",
  "Indian Ocean Ter.": "AU",
};

const countries = topology.objects.countries;
countries.geometries = countries.geometries.flatMap((geometry) => {
  const name = geometry.properties!.name;
  const code = geometry.id ? isoCountries.numericToAlpha2(geometry.id) : special[name];
  if (!code) {
    console.warn(`Skipped: ${name}`);
    return [];
  }
  const { properties, ...rest } = geometry;
  return [{ ...rest, id: code }];
});
delete topology.objects.land;

const codes = [...new Set(countries.geometries.map((g) => String(g.id)))].sort();
if (codes.length > 255) throw new Error("Territory indexes must fit in one byte");

const grid = new Uint8Array(COLS * ROWS);
const projection = gridProjection();

/** Projected rings, already cut at the antimeridian by d3. */
function projectedRings(object: Parameters<ReturnType<typeof geoPath>>[0]) {
  const rings: [number, number][][] = [];
  geoPath(projection, {
    beginPath() {},
    moveTo: (x: number, y: number) => void rings.push([[x, y]]),
    lineTo: (x: number, y: number) => void rings.at(-1)!.push([x, y]),
    arc() {},
    closePath() {},
  })(object);
  return rings;
}

const pending: { index: number; x: number; y: number }[] = [];
for (const geometry of countries.geometries) {
  const index = codes.indexOf(String(geometry.id)) + 1;
  const shape = feature(topology, geometry);
  const rings = projectedRings(shape);
  const crossings: number[][] = Array.from({ length: ROWS }, () => []);
  for (const ring of rings) {
    for (let i = 0; i < ring.length; i++) {
      const [x1, y1] = ring[i]!;
      const [x2, y2] = ring[(i + 1) % ring.length]!;
      const [top, bottom] = y1 < y2 ? [y1, y2] : [y2, y1];
      for (let row = Math.max(0, Math.ceil(top - 0.5)); row + 0.5 < bottom && row < ROWS; row++) {
        crossings[row]!.push(x1 + ((row + 0.5 - y1) / (y2 - y1)) * (x2 - x1));
      }
    }
  }
  crossings.forEach((xs, row) => {
    xs.sort((a, b) => a - b);
    for (let i = 0; i + 1 < xs.length; i += 2) {
      for (let col = Math.ceil(xs[i]! - 0.5); col + 0.5 < xs[i + 1]!; col++) grid[row * COLS + col] = index;
    }
  });
  const [x, y] = geoPath(projection).centroid(shape);
  pending.push({ index, x, y });
}

// Microstates smaller than a tile still get one: the closest that is not another territory's only tile.
const counts = new Map<number, number>();
for (const value of grid) counts.set(value, (counts.get(value) ?? 0) + 1);
for (const { index, x, y } of pending) {
  if (counts.has(index)) continue;
  let best = -1;
  let bestDistance = Infinity;
  for (let row = Math.floor(y) - 3; row <= y + 3; row++) {
    for (let col = Math.floor(x) - 3; col <= x + 3; col++) {
      const position = row * COLS + col;
      const owner = grid[position]!;
      if (owner && counts.get(owner)! < 2) continue;
      const distance = Math.hypot(col + 0.5 - x, row + 0.5 - y);
      if (distance < bestDistance) [best, bestDistance] = [position, distance];
    }
  }
  if (best < 0) throw new Error(`No room for ${codes[index - 1]}`);
  counts.set(grid[best]!, counts.get(grid[best]!)! - 1);
  grid[best] = index;
  counts.set(index, 1);
}

const totals = new Map<string, number>();
for (const value of grid) if (value) totals.set(codes[value - 1]!, (totals.get(codes[value - 1]!) ?? 0) + 1);
const tiles = [...totals.values()].reduce((a, b) => a + b, 0);
const missing = codes.filter((code) => !totals.has(code));
if (missing.length) throw new Error(`Territories without tiles: ${missing}`);

mkdirSync("shared/map", { recursive: true });
writeFileSync("shared/map/grid.dat", gzipSync(grid, { level: 9 }));
writeFileSync("shared/map/topology.json", JSON.stringify(topology));
writeFileSync("shared/map/territories.json", `${JSON.stringify({ tiles, codes })}\n`);
console.log({ tiles, territories: codes.length, ES: totals.get("ES"), AR: totals.get("AR"), RU: totals.get("RU"), AQ: totals.get("AQ"), MC: totals.get("MC") });
