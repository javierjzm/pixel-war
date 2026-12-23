import { geoPath } from "d3-geo";
import { select } from "d3-selection";
import { zoom, type ZoomBehavior, zoomIdentity, type ZoomTransform } from "d3-zoom";
import { feature, mesh } from "topojson-client";
import { COUNTRY_CODES } from "../../../shared/countries.ts";
import { COLS, gridProjection, ROWS } from "../../../shared/grid.ts";
import { FLAG_COLORS } from "./colors.ts";
import { loadFlag } from "./flags.tsx";
import { type GameStore, TERRITORIES } from "./store.ts";

type Box = { x0: number; y0: number; x1: number; y1: number };
type Territory = { path: Path2D; box: Box; label: [number, number] };
/** Dominant flag of each block of size x size tiles, and how much of its land is painted. */
type Level = { size: number; cols: number; flags: Uint8Array; alphas: Uint8Array };

const MIN_BLOCK_PX = 4.5;
const FLAG_PX = 16;
const MAX_ZOOM = 48;

export type MapEvents = {
  onTile: (tile: number) => void;
  onTerritory: (code: string) => void;
  /** True when single tiles are big enough to be picked. */
  onPickable: (pickable: boolean) => void;
  labelOf: (code: string) => string;
};

export class MapView {
  events: MapEvents;
  private readonly canvas: HTMLCanvasElement;
  private readonly store: GameStore;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly zoomer: ZoomBehavior<HTMLCanvasElement, unknown>;
  private readonly land = new Path2D();
  private readonly borders = new Path2D();
  private readonly territories = new Map<string, Territory>();
  private readonly levels = new Map<number, Level>();
  private readonly flagImages = new Map<number, HTMLImageElement | null>();
  private readonly cleanups: (() => void)[] = [];
  private transform: ZoomTransform = zoomIdentity;
  private width = 0;
  private height = 0;
  private ratio = 1;
  private frame = 0;
  private hover = -1;
  private selectedTile = -1;
  private territory: string | null = null;
  private pickable = false;

  constructor(canvas: HTMLCanvasElement, store: GameStore, events: MapEvents) {
    this.canvas = canvas;
    this.store = store;
    this.events = events;
    this.ctx = canvas.getContext("2d")!;
    this.buildShapes();

    const selection = select(canvas);
    this.zoomer = zoom<HTMLCanvasElement, unknown>()
      .clickDistance(5)
      .on("zoom", (event: { transform: ZoomTransform }) => {
        this.transform = event.transform;
        const pickable = this.blockSize() === 1;
        if (pickable !== this.pickable) {
          this.pickable = pickable;
          this.events.onPickable(pickable);
        }
        this.redraw();
      });
    selection.call(this.zoomer).on("dblclick.zoom", null);
    selection.on("click", (event: MouseEvent) => this.click(event));
    selection.on("pointermove", (event: PointerEvent) => {
      if (event.pointerType === "mouse") this.setHover(this.tileAt(event));
    });
    selection.on("pointerleave", () => this.setHover(-1));

    const observer = new ResizeObserver(() => this.resize());
    observer.observe(canvas);
    this.cleanups.push(
      () => observer.disconnect(),
      () => selection.on(".zoom", null).on("click", null).on("pointermove", null).on("pointerleave", null),
      store.onTiles((tiles) => this.tilesChanged(tiles)),
      () => cancelAnimationFrame(this.frame),
    );
  }

  destroy() {
    for (const cleanup of this.cleanups) cleanup();
  }

  private buildShapes() {
    const { topology } = this.store;
    const path = geoPath(gridProjection());
    const collection = feature(topology, topology.objects.countries);
    this.borders.addPath(new Path2D(path(mesh(topology, topology.objects.countries)) ?? ""));
    for (const shape of collection.features) {
      const outline = new Path2D(path(shape) ?? "");
      this.land.addPath(outline);
      const parts =
        shape.geometry.type === "MultiPolygon"
          ? shape.geometry.coordinates.map((coordinates) => ({ type: "Polygon" as const, coordinates }))
          : [shape.geometry];
      const measured = parts
        .map((part) => {
          const [[x0, y0], [x1, y1]] = path.bounds(part);
          return { part, area: path.area(part), box: { x0, y0, x1, y1 } };
        })
        // Shapes cut by the antimeridian would span the whole map.
        .filter(({ box }) => box.x1 - box.x0 < COLS / 2)
        .sort((a, b) => b.area - a.area);
      const main = measured[0];
      if (!main) continue;
      // Frame the mainland and nearby islands, not overseas territories.
      const box = { ...main.box };
      const reach = Math.max(main.box.x1 - main.box.x0, main.box.y1 - main.box.y0) * 0.3;
      for (const { box: b } of measured) {
        const near =
          b.x0 > main.box.x0 - reach && b.x1 < main.box.x1 + reach && b.y0 > main.box.y0 - reach && b.y1 < main.box.y1 + reach;
        if (!near) continue;
        box.x0 = Math.min(box.x0, b.x0);
        box.y0 = Math.min(box.y0, b.y0);
        box.x1 = Math.max(box.x1, b.x1);
        box.y1 = Math.max(box.y1, b.y1);
      }
      const code = String(shape.id);
      const existing = this.territories.get(code);
      if (existing) existing.path.addPath(outline);
      else this.territories.set(code, { path: outline, box, label: path.centroid(main.part) });
    }
  }

  // --- Aggregated levels -------------------------------------------------

  private level(size: number) {
    let level = this.levels.get(size);
    if (!level) {
      const cols = Math.ceil(COLS / size);
      const rows = Math.ceil(ROWS / size);
      level = { size, cols, flags: new Uint8Array(cols * rows), alphas: new Uint8Array(cols * rows) };
      for (let block = 0; block < level.flags.length; block++) this.updateBlock(level, block);
      this.levels.set(size, level);
    }
    return level;
  }

  private updateBlock(level: Level, block: number) {
    const { size, cols } = level;
    const x0 = (block % cols) * size;
    const y0 = Math.floor(block / cols) * size;
    const counts = new Map<number, number>();
    let land = 0;
    let painted = 0;
    let best = 0;
    for (let y = y0; y < Math.min(ROWS, y0 + size); y++) {
      for (let x = x0; x < Math.min(COLS, x0 + size); x++) {
        const tile = this.store.tileAt[y * COLS + x]!;
        if (tile < 0) continue;
        land++;
        const flag = this.store.flags[tile]!;
        if (!flag) continue;
        painted++;
        const count = (counts.get(flag) ?? 0) + 1;
        counts.set(flag, count);
        if (count > (counts.get(best) ?? 0)) best = flag;
      }
    }
    level.flags[block] = best;
    level.alphas[block] = land ? Math.round(80 + (175 * painted) / land) : 0;
  }

  private tilesChanged(tiles: number[] | null) {
    if (!tiles) this.levels.clear();
    else {
      for (const level of this.levels.values()) {
        const blocks = new Set<number>();
        for (const tile of tiles) {
          const position = this.store.positionOf[tile]!;
          const x = Math.floor((position % COLS) / level.size);
          blocks.add(Math.floor(Math.floor(position / COLS) / level.size) * level.cols + x);
        }
        for (const block of blocks) this.updateBlock(level, block);
      }
    }
    this.redraw();
  }

  /** Smallest power of two whose blocks are visible, without drawing too many at once. */
  private blockSize() {
    const minimum = Math.max(MIN_BLOCK_PX, Math.sqrt((this.width * this.height) / 45_000));
    let size = 1;
    while (size * this.transform.k < minimum && size < 16) size *= 2;
    return size;
  }

  // --- Interaction -------------------------------------------------------

  private positionAt(event: MouseEvent) {
    const rect = this.canvas.getBoundingClientRect();
    const [x, y] = this.transform.invert([event.clientX - rect.left, event.clientY - rect.top]);
    const col = Math.floor(x);
    const row = Math.floor(y);
    return col >= 0 && row >= 0 && col < COLS && row < ROWS ? row * COLS + col : -1;
  }

  private tileAt(event: MouseEvent) {
    const position = this.positionAt(event);
    return position < 0 ? -1 : this.store.tileAt[position]!;
  }

  private click(event: MouseEvent) {
    if (event.defaultPrevented) return;
    const tile = this.tileAt(event);
    if (tile < 0) return;
    if (this.pickable) return this.events.onTile(tile);
    const code = this.store.territoryOf(tile);
    if (code !== this.territory) return this.events.onTerritory(code);
    const position = this.store.positionOf[tile]!;
    this.centerOn((position % COLS) + 0.5, Math.floor(position / COLS) + 0.5, 14);
  }

  private setHover(tile: number) {
    this.canvas.style.cursor = tile < 0 ? "grab" : "pointer";
    if (tile === this.hover) return;
    this.hover = tile;
    if (this.pickable) this.redraw();
  }

  /** Tile next to the selected one, for keyboard control. */
  neighbour(tile: number, dx: number, dy: number) {
    const position = this.store.positionOf[tile]! + dx + dy * COLS;
    return this.store.tileAt[position] ?? -1;
  }

  selectTile(tile: number) {
    this.selectedTile = tile;
    this.redraw();
  }

  selectTerritory(code: string | null) {
    this.territory = code;
    this.frameSelection();
  }

  zoomBy(factor: number) {
    this.zoomer.scaleBy(select(this.canvas), factor);
  }

  private centerOn(x: number, y: number, k: number) {
    const target = zoomIdentity.translate(this.width / 2 - x * k, this.height / 2 - y * k).scale(k);
    this.zoomer.transform(select(this.canvas), target);
  }

  private frameSelection() {
    if (!this.width) return;
    const box = (this.territory && this.territories.get(this.territory)?.box) || { x0: 90, y0: 0, x1: COLS - 90, y1: ROWS };
    const pad = this.territory ? 0.78 : 0.98;
    const k = Math.min(
      MAX_ZOOM / 2,
      Math.min(this.width / (box.x1 - box.x0), this.height / (box.y1 - box.y0)) * pad,
    );
    this.centerOn((box.x0 + box.x1) / 2, (box.y0 + box.y1) / 2, k);
  }

  private resize() {
    const { clientWidth, clientHeight } = this.canvas;
    if (!clientWidth || !clientHeight) return;
    const first = !this.width;
    const wasWorld = !this.territory;
    this.width = clientWidth;
    this.height = clientHeight;
    this.ratio = Math.min(devicePixelRatio, 2);
    this.canvas.width = Math.round(clientWidth * this.ratio);
    this.canvas.height = Math.round(clientHeight * this.ratio);
    const fit = Math.min(clientWidth / COLS, clientHeight / ROWS);
    this.zoomer
      .extent([[0, 0], [clientWidth, clientHeight]])
      .scaleExtent([fit, MAX_ZOOM])
      .translateExtent([[-40, -40], [COLS + 40, ROWS + 40]]);
    if (first || wasWorld) this.frameSelection();
    this.redraw();
  }

  // --- Drawing -----------------------------------------------------------

  redraw() {
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      if (this.width) this.draw();
    });
  }

  private flagImage(flag: number) {
    if (!this.flagImages.has(flag)) {
      this.flagImages.set(flag, null);
      loadFlag(COUNTRY_CODES[flag - 1]!, 64).then(
        (image) => {
          this.flagImages.set(flag, image);
          this.redraw();
        },
        () => {}, // The flat colour stays.
      );
    }
    return this.flagImages.get(flag);
  }

  private draw() {
    const { ctx, ratio, width, height, transform } = this;
    const { k, x: tx, y: ty } = transform;
    const toGrid = () => ctx.setTransform(ratio * k, 0, 0, ratio * k, ratio * tx, ratio * ty);
    const toScreen = () => ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    toScreen();
    ctx.clearRect(0, 0, width, height);

    toGrid();
    ctx.fillStyle = "#1c2f3f";
    ctx.fill(this.land);

    const size = this.blockSize();
    if (size === 1) {
      toScreen();
      this.drawTiles();
    } else {
      ctx.save();
      ctx.clip(this.land);
      toScreen();
      this.drawBlocks(this.level(size));
      ctx.restore();
      toGrid();
    }

    toGrid();
    ctx.lineJoin = "round";
    ctx.strokeStyle = "#7f9bb0";
    ctx.lineWidth = 0.6 / k;
    ctx.stroke(this.borders);
    const selected = this.territory && this.territories.get(this.territory);
    if (selected) {
      ctx.strokeStyle = "#ffdc8a";
      ctx.lineWidth = 2 / k;
      ctx.stroke(selected.path);
    }

    toScreen();
    if (size === 1) {
      this.outline(this.hover, "rgba(255,255,255,.7)", 1.5);
      this.outline(this.selectedTile, "#ffffff", 3);
    }
    this.drawLabels();
  }

  private visible(size: number) {
    const { transform, width, height } = this;
    const [x0, y0] = transform.invert([0, 0]);
    const [x1, y1] = transform.invert([width, height]);
    return {
      x0: Math.max(0, Math.floor(x0 / size)),
      y0: Math.max(0, Math.floor(y0 / size)),
      x1: Math.min(Math.ceil(COLS / size), Math.ceil(x1 / size)),
      y1: Math.min(Math.ceil(ROWS / size), Math.ceil(y1 / size)),
    };
  }

  private drawTiles() {
    const { ctx, store, transform } = this;
    const { k, x: tx, y: ty } = transform;
    const { x0, y0, x1, y1 } = this.visible(1);
    const gap = Math.min(2, k * 0.14);
    let current = -1;
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const tile = store.tileAt[y * COLS + x]!;
        if (tile < 0) continue;
        const flag = store.flags[tile]!;
        const left = tx + x * k + gap / 2;
        const top = ty + y * k + gap / 2;
        const side = k - gap;
        const image = flag && k >= FLAG_PX ? this.flagImage(flag) : null;
        if (image) {
          // Centre crop of the 4:3 flag, at full strength.
          ctx.globalAlpha = 1;
          current = -1;
          ctx.drawImage(image, image.width / 8, 0, image.height, image.height, left, top, side, side);
          continue;
        }
        if (flag !== current) {
          ctx.fillStyle = FLAG_COLORS[flag]!;
          ctx.globalAlpha = flag ? 0.9 : 0.55;
          current = flag;
        }
        ctx.fillRect(left, top, side, side);
      }
    }
    ctx.globalAlpha = 1;
  }

  private drawBlocks(level: Level) {
    const { ctx, transform } = this;
    const { x0, y0, x1, y1 } = this.visible(level.size);
    const side = level.size * transform.k;
    const gap = Math.min(1.2, side * 0.18);
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const block = y * level.cols + x;
        const flag = level.flags[block]!;
        const alpha = level.alphas[block]!;
        if (!alpha) continue;
        ctx.globalAlpha = flag ? alpha / 255 : 0.28;
        ctx.fillStyle = FLAG_COLORS[flag]!;
        ctx.fillRect(transform.x + x * side + gap / 2, transform.y + y * side + gap / 2, side - gap, side - gap);
      }
    }
    ctx.globalAlpha = 1;
  }

  private outline(tile: number, color: string, lineWidth: number) {
    if (tile < 0) return;
    const { ctx, transform } = this;
    const position = this.store.positionOf[tile]!;
    ctx.strokeStyle = color;
    ctx.lineWidth = lineWidth;
    ctx.strokeRect(
      transform.x + (position % COLS) * transform.k,
      transform.y + Math.floor(position / COLS) * transform.k,
      transform.k,
      transform.k,
    );
  }

  private drawLabels() {
    const { ctx, transform, width, height } = this;
    if (transform.k < 2) return;
    ctx.font = '11px "Space Mono", monospace';
    ctx.textAlign = "center";
    ctx.lineWidth = 3;
    ctx.strokeStyle = "rgba(10,22,36,.85)";
    ctx.fillStyle = "#dbe5ee";
    for (const code of TERRITORIES) {
      const territory = this.territories.get(code);
      if (!territory || code === this.territory) continue;
      const [x, y] = transform.apply(territory.label);
      if (x < 0 || y < 0 || x > width || y > height) continue;
      const text = this.events.labelOf(code).toUpperCase();
      if ((territory.box.x1 - territory.box.x0) * transform.k < text.length * 6) continue;
      ctx.strokeText(text, x, y);
      ctx.fillText(text, x, y);
    }
  }
}
