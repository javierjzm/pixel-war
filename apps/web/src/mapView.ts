import { select } from "d3-selection";
import { zoom, type ZoomBehavior, zoomIdentity, type ZoomTransform } from "d3-zoom";
import { type Box, COLS, ROWS, SHAPE_PRECISION } from "../../../shared/grid.ts";
import { FLAG_COLORS } from "./colors.ts";
import { gridLine } from "./gridLine.ts";
import { type GameStore, TERRITORIES } from "./store.ts";
import { type Level, TileRenderer } from "./tileRenderer.ts";

type Territory = { path: Path2D; box: Box; label: [number, number] };
type Stroke = { pointer: number; erase: boolean; col: number; row: number; touched: number[] };
type Ring = { points: Float32Array; box: Box };

/** Smallest single tile that can still be picked. */
const MIN_TILE_PX = 4.5;
/** Blocks of several tiles can be larger, so their flag stays readable. */
const MIN_BLOCK_PX = 8;
const MAX_ZOOM = 48;
/** Pixels per tile of the pre-rendered world. */
const WORLD_SCALE = 2;
const SETTLE_MS = 90;
const LAND = "#1c2f3f";
const BORDER = "#7f9bb0";
const MARK = "#d9f36b";

function createLayer(width: number, height: number) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return { canvas, ctx: canvas.getContext("2d")! };
}
type Layer = ReturnType<typeof createLayer>;

export type MapEvents = {
  onTile: (tile: number) => void;
  onTerritory: (code: string) => void;
  /** True when single tiles are big enough to be picked. */
  onPickable: (pickable: boolean) => void;
  /** Tiles marked with the brush, still to be confirmed. */
  onMarks: (count: number) => void;
  labelOf: (code: string) => string;
};

export class MapView {
  events: MapEvents;
  private readonly canvas: HTMLCanvasElement;
  private readonly store: GameStore;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly zoomer: ZoomBehavior<HTMLCanvasElement, unknown>;
  /** Whole-world land mask and borders: exact at low zoom, a placeholder for borders while moving. */
  private readonly landLayer = createLayer(COLS * WORLD_SCALE, ROWS * WORLD_SCALE);
  private readonly borderLayer = createLayer(COLS * WORLD_SCALE, ROWS * WORLD_SCALE);
  /** Borders redrawn sharply for the current view once it stops moving. */
  private readonly sharp = createLayer(1, 1);
  private sharpFor: ZoomTransform | null = null;
  private settleTimer = 0;
  private prepareTimer = 0;
  private readonly borders: Ring[] = [];
  private readonly tiles: TileRenderer;
  private readonly tilesCanvas: HTMLCanvasElement;
  private readonly territories = new Map<string, Territory>();
  private readonly levels = new Map<number, Level>();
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
  /** Flag the brush marks tiles with; 0 when it is off. */
  private brush = 0;
  private brushLimit = 0;
  private readonly marks = new Set<number>();
  private stroke: Stroke | null = null;
  private readonly counts = new Uint32Array(256);

  /**
   * Tiles go on their own canvas, below the one with borders, labels and interaction.
   * A `still` map shows the live world but does not react to the player.
   */
  constructor(
    canvas: HTMLCanvasElement,
    tilesCanvas: HTMLCanvasElement,
    store: GameStore,
    events: MapEvents,
    { still = false } = {},
  ) {
    this.canvas = canvas;
    this.store = store;
    this.events = events;
    this.ctx = canvas.getContext("2d")!;
    this.buildShapes();
    this.tilesCanvas = tilesCanvas;
    this.tiles = new TileRenderer(tilesCanvas, this.landLayer.canvas, () => this.redraw());

    const selection = select(canvas);
    this.zoomer = zoom<HTMLCanvasElement, unknown>()
      .clickDistance(5)
      .filter((event: MouseEvent | TouchEvent) => {
        if (event.type === "wheel") return true;
        // The brush takes one finger and the left button; two fingers or the right button move the map.
        if (this.brushing) return "touches" in event ? event.touches.length > 1 : event.button === 2;
        return !event.ctrlKey && !("button" in event && event.button);
      })
      .on("zoom", (event: { transform: ZoomTransform }) => {
        this.transform = event.transform;
        const pickable = this.blockSize() === 1;
        if (pickable !== this.pickable) {
          this.pickable = pickable;
          this.stroke = null;
          this.events.onPickable(pickable);
        }
        this.redraw();
      });
    if (!still) {
      selection.call(this.zoomer).on("dblclick.zoom", null);
      selection.on("click", (event: MouseEvent) => this.click(event));
      selection.on("pointerdown", (event: PointerEvent) => this.strokeStart(event));
      selection.on("pointermove", (event: PointerEvent) => {
        if (event.pointerType === "mouse") this.setHover(this.tileAt(event));
        if (event.pointerId === this.stroke?.pointer) this.strokeTo(event);
      });
      selection.on("pointerup", (event: PointerEvent) => {
        if (event.pointerId === this.stroke?.pointer) this.stroke = null;
      });
      selection.on("pointercancel", () => this.undoStroke());
      selection.on("pointerleave", () => this.setHover(-1));
      selection.on("contextmenu", (event: MouseEvent) => this.brushing && event.preventDefault());
    }

    const observer = new ResizeObserver(() => this.resize());
    observer.observe(canvas);
    this.prepareLevels();
    this.cleanups.push(
      () => observer.disconnect(),
      () => {
        for (const type of ["click", "pointerdown", "pointermove", "pointerup", "pointercancel", "pointerleave", "contextmenu"]) {
          selection.on(type, null);
        }
        selection.on(".zoom", null);
      },
      store.onTiles((tiles) => this.tilesChanged(tiles)),
      () => cancelAnimationFrame(this.frame),
      () => this.tiles.destroy(),
      () => clearTimeout(this.settleTimer),
      () => clearTimeout(this.prepareTimer),
    );
  }

  destroy() {
    for (const cleanup of this.cleanups) cleanup();
  }

  private buildShapes() {
    const { shapes } = this.store;
    const land = this.landLayer.ctx;
    land.scale(WORLD_SCALE, WORLD_SCALE);
    land.fillStyle = LAND;
    for (const [code, { rings, box, label }] of Object.entries(shapes.territories)) {
      const path = new Path2D();
      for (const ring of rings) {
        let x = ring[0]! / SHAPE_PRECISION;
        let y = ring[1]! / SHAPE_PRECISION;
        path.moveTo(x, y);
        for (let i = 2; i < ring.length; i += 2) {
          path.lineTo((x += ring[i]! / SHAPE_PRECISION), (y += ring[i + 1]! / SHAPE_PRECISION));
        }
        path.closePath();
      }
      land.fill(path);
      this.territories.set(code, { path, box, label });
    }
    for (const line of shapes.borders) this.addBorder(line);
    const { ctx } = this.borderLayer;
    ctx.scale(WORLD_SCALE, WORLD_SCALE);
    this.strokeBorders(ctx, { x0: 0, y0: 0, x1: COLS, y1: ROWS }, WORLD_SCALE, 1);
  }

  /** Splits a border into short pieces, so that only those on screen need drawing. */
  private addBorder(line: number[]) {
    const count = line.length / 2;
    const all = new Float32Array(line.length);
    let x = 0;
    let y = 0;
    for (let i = 0; i < count; i++) {
      all[i * 2] = (x += line[i * 2]!) / SHAPE_PRECISION;
      all[i * 2 + 1] = (y += line[i * 2 + 1]!) / SHAPE_PRECISION;
    }
    for (let start = 0; start < count - 1; start += 63) {
      const points = all.subarray(start * 2, Math.min(count, start + 64) * 2);
      const box = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
      for (let i = 0; i < points.length; i += 2) {
        box.x0 = Math.min(box.x0, points[i]!);
        box.x1 = Math.max(box.x1, points[i]!);
        box.y0 = Math.min(box.y0, points[i + 1]!);
        box.y1 = Math.max(box.y1, points[i + 1]!);
      }
      this.borders.push({ points, box });
    }
  }

  /** Strokes the borders inside `view`, skipping points closer than half a pixel. */
  private strokeBorders(ctx: CanvasRenderingContext2D, view: Box, scale: number, lineWidth: number) {
    const minimum = (0.5 / scale) ** 2;
    ctx.beginPath();
    for (const { points, box } of this.borders) {
      if (box.x1 < view.x0 || box.x0 > view.x1 || box.y1 < view.y0 || box.y0 > view.y1) continue;
      let x = points[0]!;
      let y = points[1]!;
      ctx.moveTo(x, y);
      for (let i = 2; i < points.length; i += 2) {
        const nx = points[i]!;
        const ny = points[i + 1]!;
        if (i < points.length - 2 && (nx - x) ** 2 + (ny - y) ** 2 < minimum) continue;
        ctx.lineTo((x = nx), (y = ny));
      }
    }
    ctx.lineJoin = "round";
    ctx.strokeStyle = BORDER;
    ctx.lineWidth = lineWidth / scale;
    ctx.stroke();
  }

  // --- Aggregated levels -------------------------------------------------

  private level(size: number) {
    let level = this.levels.get(size);
    if (!level) {
      const cols = Math.ceil(COLS / size);
      const rows = Math.ceil(ROWS / size);
      level = { size, cols, rows, data: new Uint8Array(cols * rows * 2) };
      for (let block = 0; block < cols * rows; block++) this.writeBlock(level, block);
      this.levels.set(size, level);
    }
    return level;
  }

  /** Builds one level per task ahead of time, so zooming never has to wait for them. */
  private prepareLevels() {
    clearTimeout(this.prepareTimer);
    const next = [1, 2, 4, 8, 16].find((size) => !this.levels.has(size));
    if (!next) return;
    this.prepareTimer = window.setTimeout(() => {
      this.level(next);
      this.prepareLevels();
    }, 30);
  }

  /** Writes the dominant flag of a block, stronger the more of its land is painted. */
  private writeBlock({ size, cols, data }: Level, block: number) {
    const { tileAt, flags } = this.store;
    let best = 0;
    let alpha = 0;
    if (size === 1) {
      const tile = tileAt[block]!;
      if (tile >= 0) {
        best = this.marks.has(tile) ? this.brush : flags[tile]!;
        alpha = best ? 255 : 140;
      }
    } else {
      const x0 = (block % cols) * size;
      const y0 = Math.floor(block / cols) * size;
      const x1 = Math.min(COLS, x0 + size);
      const y1 = Math.min(ROWS, y0 + size);
      const { counts } = this;
      let land = 0;
      let painted = 0;
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          const tile = tileAt[y * COLS + x]!;
          if (tile < 0) continue;
          land++;
          const flag = flags[tile]!;
          if (!flag) continue;
          painted++;
          if (++counts[flag]! > counts[best]! || !best) best = flag;
        }
      }
      if (painted) counts.fill(0);
      if (land) alpha = best ? Math.round(120 + (135 * painted) / land) : 70;
    }
    data[block * 2] = best;
    data[block * 2 + 1] = alpha;
  }

  private tilesChanged(changed: number[] | null) {
    if (!changed) {
      for (const level of this.levels.values()) this.tiles.forget(level);
      this.levels.clear();
      this.prepareLevels();
    } else {
      for (const level of this.levels.values()) this.refresh(level, changed);
    }
    // A mark that somebody with the same flag painted first would cost nothing.
    if (this.marks.size) this.unmark([...this.marks].filter((tile) => this.store.flags[tile] === this.brush));
    this.redraw();
  }

  private refresh(level: Level, changed: number[]) {
    const blocks = new Set<number>();
    for (const tile of changed) {
      const position = this.store.positionOf[tile]!;
      const x = Math.floor((position % COLS) / level.size);
      blocks.add(Math.floor(Math.floor(position / COLS) / level.size) * level.cols + x);
    }
    for (const block of blocks) this.writeBlock(level, block);
    this.tiles.update(level, blocks, blocks.size);
  }

  /** Smallest power of two whose blocks are big enough to see. */
  private blockSize() {
    if (this.transform.k >= MIN_TILE_PX) return 1;
    let size = 2;
    while (size * this.transform.k < MIN_BLOCK_PX && size < 16) size *= 2;
    return size;
  }

  // --- Interaction -------------------------------------------------------

  private cellAt(event: MouseEvent) {
    const rect = this.canvas.getBoundingClientRect();
    const [x, y] = this.transform.invert([event.clientX - rect.left, event.clientY - rect.top]);
    return [Math.floor(x), Math.floor(y)] as const;
  }

  private tileIn(col: number, row: number) {
    return col >= 0 && row >= 0 && col < COLS && row < ROWS ? this.store.tileAt[row * COLS + col]! : -1;
  }

  private tileAt(event: MouseEvent) {
    return this.tileIn(...this.cellAt(event));
  }

  private click(event: MouseEvent) {
    if (event.defaultPrevented || this.brushing) return;
    const tile = this.tileAt(event);
    if (tile < 0) return;
    if (this.pickable) return this.events.onTile(tile);
    const code = this.store.territoryOf(tile);
    if (code !== this.territory) return this.events.onTerritory(code);
    const position = this.store.positionOf[tile]!;
    this.centerOn((position % COLS) + 0.5, Math.floor(position / COLS) + 0.5, 14);
  }

  private setHover(tile: number) {
    this.canvas.style.cursor = this.brushing ? "crosshair" : tile < 0 ? "grab" : "pointer";
    if (tile === this.hover) return;
    this.hover = tile;
    if (this.pickable) this.redraw();
  }

  // --- Brush -------------------------------------------------------------

  private get brushing() {
    return this.brush > 0 && this.pickable;
  }

  /** Marks up to `limit` tiles with a flag, or stops and forgets the marks when the flag is 0. */
  setBrush(flag: number, limit: number) {
    if (flag !== this.brush) {
      this.stroke = null;
      this.unmark([...this.marks]);
      this.brush = flag;
    }
    this.brushLimit = limit;
    this.unmark([...this.marks].slice(limit));
  }

  get marked() {
    return [...this.marks];
  }

  unmark(tiles: number[]) {
    this.marksChanged(tiles.filter((tile) => this.marks.delete(tile)));
  }

  private marksChanged(tiles: number[]) {
    if (!tiles.length) return;
    const level = this.levels.get(1);
    if (level) this.refresh(level, tiles);
    this.events.onMarks(this.marks.size);
    this.redraw();
  }

  /** A stroke that starts on a marked tile removes marks; any other adds them. */
  private strokeStart(event: PointerEvent) {
    // A second finger means the player wants to move the map.
    if (this.stroke) return this.undoStroke();
    if (!this.brushing || !event.isPrimary || event.button) return;
    this.canvas.setPointerCapture(event.pointerId);
    const [col, row] = this.cellAt(event);
    this.stroke = { pointer: event.pointerId, erase: this.marks.has(this.tileIn(col, row)), col, row, touched: [] };
    this.strokeTo(event);
  }

  private strokeTo(event: PointerEvent) {
    const { stroke, marks } = this;
    if (!stroke) return;
    const [col, row] = this.cellAt(event);
    const changed: number[] = [];
    for (const [x, y] of gridLine(stroke.col, stroke.row, col, row)) {
      const tile = this.tileIn(x, y);
      if (tile < 0 || marks.has(tile) !== stroke.erase) continue;
      if (stroke.erase) marks.delete(tile);
      else if (marks.size < this.brushLimit && this.store.flags[tile] !== this.brush) marks.add(tile);
      else continue;
      changed.push(tile);
    }
    stroke.col = col;
    stroke.row = row;
    stroke.touched.push(...changed);
    this.marksChanged(changed);
  }

  private undoStroke() {
    const { stroke, marks } = this;
    if (!stroke) return;
    this.stroke = null;
    for (const tile of stroke.touched) {
      if (stroke.erase) marks.add(tile);
      else marks.delete(tile);
    }
    this.marksChanged(stroke.touched);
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
    for (const canvas of [this.tilesCanvas, this.sharp.canvas]) {
      canvas.width = this.canvas.width;
      canvas.height = this.canvas.height;
    }
    this.sharpFor = null;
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

  private draw() {
    const { ctx, ratio, width, height, transform } = this;
    const { k, x: tx, y: ty } = transform;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, width, height);

    const size = this.blockSize();
    const moving = this.sharpFor !== transform;
    if (this.tiles.ready) this.tiles.draw({ level: this.level(size), scale: k, x: tx, y: ty, ratio });
    else this.drawPlainTiles(this.level(size));

    if (!moving) ctx.drawImage(this.sharp.canvas, 0, 0, width, height);
    else {
      this.drawWorld(ctx, this.borderLayer);
      clearTimeout(this.settleTimer);
      this.settleTimer = window.setTimeout(() => this.sharpen(), SETTLE_MS);
    }

    const selected = this.territory && this.territories.get(this.territory);
    if (selected) {
      ctx.setTransform(ratio * k, 0, 0, ratio * k, ratio * tx, ratio * ty);
      ctx.lineJoin = "round";
      ctx.strokeStyle = "#ffdc8a";
      ctx.lineWidth = 2 / k;
      ctx.stroke(selected.path);
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    }
    this.drawMarks();
    if (size === 1) {
      this.outline(this.hover, "rgba(255,255,255,.7)", 1.5);
      this.outline(this.selectedTile, "#ffffff", 3);
    }
    this.drawLabels();
  }

  private sharpen() {
    const { ratio, transform, width, height } = this;
    const { ctx, canvas } = this.sharp;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const scale = ratio * transform.k;
    ctx.setTransform(scale, 0, 0, scale, ratio * transform.x, ratio * transform.y);
    const [x0, y0] = transform.invert([0, 0]);
    const [x1, y1] = transform.invert([width, height]);
    this.strokeBorders(ctx, { x0, y0, x1, y1 }, scale, 0.7 * ratio);
    this.sharpFor = transform;
    this.redraw();
  }

  /** Draws a whole-world layer in the current view. */
  private drawWorld(ctx: CanvasRenderingContext2D, layer: Layer) {
    const { k, x, y } = this.transform;
    ctx.imageSmoothingEnabled = true;
    // The finer filter is only worth its cost on a still image.
    ctx.imageSmoothingQuality = this.sharpFor === this.transform ? "medium" : "low";
    ctx.drawImage(layer.canvas, x, y, COLS * k, ROWS * k);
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

  /** Flat colours, for browsers without WebGL 2 and until the flags load. */
  private drawPlainTiles({ size, cols, data }: Level) {
    const { ctx, transform } = this;
    this.drawWorld(ctx, this.landLayer);
    const { x0, y0, x1, y1 } = this.visible(size);
    const side = size * transform.k;
    const gap = Math.min(2, side * 0.16);
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const block = (y * cols + x) * 2;
        const flag = data[block]!;
        if (!flag) continue;
        ctx.globalAlpha = data[block + 1]! / 255;
        ctx.fillStyle = FLAG_COLORS[flag]!;
        ctx.fillRect(transform.x + x * side + gap / 2, transform.y + y * side + gap / 2, side - gap, side - gap);
      }
    }
    ctx.globalAlpha = 1;
  }

  private drawMarks() {
    const { ctx, transform } = this;
    const { k } = transform;
    // Inside the tile when it can be seen, a dot big enough to notice otherwise.
    const line = Math.min(2, k / 4);
    const side = this.pickable ? k - line : Math.max(k, 2);
    ctx.strokeStyle = ctx.fillStyle = MARK;
    ctx.lineWidth = line;
    for (const tile of this.marks) {
      const position = this.store.positionOf[tile]!;
      const x = transform.x + (position % COLS) * k;
      const y = transform.y + Math.floor(position / COLS) * k;
      if (this.pickable) ctx.strokeRect(x + line / 2, y + line / 2, side, side);
      else ctx.fillRect(x, y, side, side);
    }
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
