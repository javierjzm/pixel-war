import { feature, mesh } from "topojson-client";
import type { GeometryCollection, Topology } from "topojson-specification";
import data from "world-atlas/countries-110m.json";

const topology = data as unknown as Topology<{ countries: GeometryCollection; land: GeometryCollection }>;

export const land = feature(topology, topology.objects.land);
export const borders = mesh(topology, topology.objects.countries);
