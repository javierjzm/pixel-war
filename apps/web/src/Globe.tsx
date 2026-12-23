import { geoEquirectangular, geoPath } from "d3-geo";
import { useEffect, useRef } from "react";
import { land } from "./world.ts";

const STEP = 3;
const LEVELS = 8;
const COLORS = [
  [20, 48, 72], // ocean
  [92, 122, 146], // unclaimed land
  [128, 200, 245],
  [205, 232, 98],
  [250, 165, 66],
] as const;
const RAD = Math.PI / 180;

type Tile = { corners: number[]; center: [number, number, number]; color: number };

const vec = (lon: number, lat: number): [number, number, number] => [
  Math.cos(lat * RAD) * Math.sin(lon * RAD),
  Math.sin(lat * RAD),
  Math.cos(lat * RAD) * Math.cos(lon * RAD),
];

function buildTiles(): Tile[] {
  const mask = document.createElement("canvas");
  mask.width = 360;
  mask.height = 180;
  const ctx = mask.getContext("2d", { willReadFrequently: true })!;
  const projection = geoEquirectangular().scale(360 / (2 * Math.PI)).translate([180, 90]);
  ctx.beginPath();
  geoPath(projection, ctx)(land);
  ctx.fill();
  const pixels = ctx.getImageData(0, 0, 360, 180).data;

  const tiles: Tile[] = [];
  for (let lat = -90 + STEP / 2; lat < 90; lat += STEP) {
    const columns = Math.max(4, Math.round((360 / STEP) * Math.cos(lat * RAD)));
    const width = 360 / columns;
    for (let i = 0; i < columns; i++) {
      const lon = -180 + (i + 0.5) * width;
      const isLand = pixels[(Math.floor(90 - lat) * 360 + Math.floor(lon + 180)) * 4 + 3]! > 127;
      let color = 0;
      if (isLand) {
        // Smooth pseudo-noise gives contiguous "territories".
        const n = Math.sin(lon * 0.09 + 1.3) + Math.sin(lat * 0.13 + lon * 0.05) + Math.sin((lon - lat) * 0.21) * 0.6;
        color = n > 1.15 ? 4 : n > 0.55 ? 3 : n < -0.9 ? 2 : 1;
      }
      const w = width * 0.44;
      const h = STEP * 0.44;
      tiles.push({
        color,
        center: vec(lon, lat),
        corners: [vec(lon - w, lat - h), vec(lon + w, lat - h), vec(lon + w, lat + h), vec(lon - w, lat + h)].flat(),
      });
    }
  }
  return tiles;
}

export function Globe() {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current!;
    const ctx = canvas.getContext("2d")!;
    const tiles = buildTiles();
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const tilt = 24 * RAD;
    const [st, ct] = [Math.sin(tilt), Math.cos(tilt)];
    let frame = 0;
    let angle = -12 * RAD;
    let last = 0;

    function draw() {
      const size = canvas.width;
      const c = size / 2;
      const r = size * 0.46;
      const [sa, ca] = [Math.sin(angle), Math.cos(angle)];
      ctx.clearRect(0, 0, size, size);
      const glow = ctx.createRadialGradient(c, c, r * 0.9, c, c, r * 1.08);
      glow.addColorStop(0, "rgba(90,170,230,.5)");
      glow.addColorStop(1, "rgba(90,170,230,0)");
      ctx.fillStyle = glow;
      ctx.fillRect(0, 0, size, size);
      ctx.fillStyle = "#061420";
      ctx.beginPath();
      ctx.arc(c, c, r, 0, 7);
      ctx.fill();

      const buckets: Path2D[] = [];
      for (const { corners, center, color } of tiles) {
        const [x, y, z] = center;
        const rx = x * ca + z * sa;
        const rz = z * ca - x * sa;
        const depth = y * st + rz * ct;
        if (depth < 0.04) continue;
        const height = y * ct - rz * st;
        const light = Math.max(0, Math.min(1, 0.25 + depth * 0.45 + height * 0.3 - rx * 0.12));
        const key = color * LEVELS + Math.min(LEVELS - 1, Math.floor(light * LEVELS));
        const path = (buckets[key] ??= new Path2D());
        const lift = color ? r * 1.012 : r;
        for (let i = 0; i < 12; i += 3) {
          const px = corners[i]! * ca + corners[i + 2]! * sa;
          const pz = corners[i + 2]! * ca - corners[i]! * sa;
          const py = corners[i + 1]! * ct - pz * st;
          if (i) path.lineTo(c + px * lift, c - py * lift);
          else path.moveTo(c + px * lift, c - py * lift);
        }
        path.closePath();
      }
      buckets.forEach((path, key) => {
        const [red, green, blue] = COLORS[Math.floor(key / LEVELS)]!;
        const k = 0.3 + (0.8 * ((key % LEVELS) + 1)) / LEVELS;
        ctx.fillStyle = `rgb(${red * k} ${green * k} ${blue * k})`;
        ctx.fill(path);
      });
    }

    function loop(now: number) {
      frame = requestAnimationFrame(loop);
      const elapsed = now - last;
      if (elapsed < 32) return;
      angle -= Math.min(elapsed, 100) * 0.00006;
      last = now;
      draw();
    }

    const resize = new ResizeObserver(() => {
      canvas.width = canvas.height = Math.round(canvas.clientWidth * Math.min(devicePixelRatio, 2));
      draw();
    });
    resize.observe(canvas);
    const visible = new IntersectionObserver(([entry]) => {
      cancelAnimationFrame(frame);
      if (entry!.isIntersecting && !still) frame = requestAnimationFrame(loop);
    });
    visible.observe(canvas);
    return () => {
      cancelAnimationFrame(frame);
      resize.disconnect();
      visible.disconnect();
    };
  }, []);

  return <canvas ref={ref} className="globe" aria-hidden="true" />;
}
