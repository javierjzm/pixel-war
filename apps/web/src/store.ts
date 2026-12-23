import gridUrl from "../../../shared/map/grid.dat?url";
import territories from "../../../shared/map/territories.json";
import topologyUrl from "../../../shared/map/topology.json?url";
import type { GeometryCollection, Topology } from "topojson-specification";
import { COUNTRY_CODES } from "../../../shared/countries.ts";
import { COLS, ROWS } from "../../../shared/grid.ts";

export type Countries = Topology<{ countries: GeometryCollection }>;
export type Share = { flag: number; tiles: number };

export const TERRITORIES: readonly string[] = territories.codes;
const TILES = territories.tiles;
const STRIDE = 256;

/** Live copy of the map. Tiles are numbered in reading order over land, exactly as on the server. */
export class GameStore {
  topology!: Countries;
  /** Territory index + 1 per grid position; 0 is sea. */
  territoryAt!: Uint8Array;
  /** Tile id per grid position; -1 is sea. */
  readonly tileAt = new Int32Array(COLS * ROWS).fill(-1);
  readonly positionOf = new Uint32Array(TILES);
  readonly flags = new Uint8Array(TILES);
  readonly territoryTiles = new Uint32Array(STRIDE);
  version = 0;
  live = false;

  private readonly counts = new Uint32Array(STRIDE * STRIDE);
  private readonly listeners = new Set<() => void>();
  private readonly tileListeners = new Set<(tiles: number[] | null) => void>();
  private notifyQueued = false;
  private socket: WebSocket | null = null;
  private retry = 0;
  private retryTimer = 0;
  private closed = false;

  static async load() {
    const [grid, topology] = await Promise.all([
      fetch(gridUrl).then((res) => {
        if (!res.ok) throw new Error("grid");
        return new Response(res.body!.pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
      }),
      fetch(topologyUrl).then((res) => res.json() as Promise<Countries>),
    ]);
    const store = new GameStore();
    store.topology = topology;
    store.territoryAt = new Uint8Array(grid);
    let tile = 0;
    store.territoryAt.forEach((territory, position) => {
      if (!territory) return;
      store.tileAt[position] = tile;
      store.positionOf[tile++] = position;
      store.territoryTiles[territory]!++;
    });
    store.recount();
    return store;
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };
  getVersion = () => this.version;

  /** Called with the changed tiles, or null when everything may have changed. */
  onTiles(listener: (tiles: number[] | null) => void) {
    this.tileListeners.add(listener);
    return () => void this.tileListeners.delete(listener);
  }

  // Lists re-render at most four times a second, however busy the map is.
  private notify() {
    if (this.notifyQueued) return;
    this.notifyQueued = true;
    setTimeout(() => {
      this.notifyQueued = false;
      this.version++;
      for (const listener of this.listeners) listener();
    }, 250);
  }

  private recount() {
    this.counts.fill(0);
    for (let tile = 0; tile < TILES; tile++) {
      this.counts[this.territoryAt[this.positionOf[tile]!]! * STRIDE + this.flags[tile]!]!++;
    }
  }

  private change(tile: number, flag: number) {
    const before = this.flags[tile]!;
    if (tile >= TILES || before === flag) return false;
    const row = this.territoryAt[this.positionOf[tile]!]! * STRIDE;
    this.counts[row + before]!--;
    this.counts[row + flag]!++;
    this.flags[tile] = flag;
    return true;
  }

  paint(tile: number, flag: number) {
    if (!this.change(tile, flag)) return;
    for (const listener of this.tileListeners) listener([tile]);
    this.notify();
  }

  connect() {
    this.closed = false;
    const url = new URL("/api/live", location.href);
    url.protocol = url.protocol.replace("http", "ws");
    const socket = new WebSocket(url);
    socket.binaryType = "arraybuffer";
    this.socket = socket;
    // Updates that arrive while the snapshot downloads are replayed on top of it.
    let buffered: Uint32Array[] | null = [];

    const apply = (message: Uint32Array) => {
      const changed: number[] = [];
      for (let i = 1; i < message.length; i++) {
        const tile = message[i]! >>> 8;
        if (this.change(tile, message[i]! & 255)) changed.push(tile);
      }
      if (!changed.length) return;
      for (const listener of this.tileListeners) listener(changed);
      this.notify();
    };

    socket.onmessage = ({ data }: MessageEvent<ArrayBuffer>) => {
      const message = new Uint32Array(data);
      if (buffered) buffered.push(message);
      else apply(message);
    };
    socket.onopen = async () => {
      try {
        const res = await fetch("/api/map");
        const body = await res.arrayBuffer();
        if (!res.ok || body.byteLength !== TILES + 4) throw new Error("snapshot");
        if (socket.readyState !== WebSocket.OPEN) return;
        const sequence = new DataView(body).getUint32(0, true);
        this.flags.set(new Uint8Array(body, 4));
        this.recount();
        const missed = buffered!.filter((message) => message[0]! > sequence);
        buffered = null;
        missed.forEach(apply);
        for (const listener of this.tileListeners) listener(null);
        this.live = true;
        this.retry = 0;
        this.notify();
      } catch {
        socket.close();
      }
    };
    socket.onclose = () => {
      if (this.closed || this.socket !== socket) return;
      this.live = false;
      this.notify();
      // Jitter spreads reconnections out after a deploy.
      const delay = Math.min(15_000, 500 * 2 ** this.retry++) * (0.5 + Math.random());
      this.retryTimer = window.setTimeout(() => this.connect(), delay);
    };
  }

  disconnect() {
    this.closed = true;
    this.live = false;
    clearTimeout(this.retryTimer);
    this.socket?.close();
  }

  private sorted(shares: Share[]) {
    return shares.sort(
      (a, b) => b.tiles - a.tiles || COUNTRY_CODES[a.flag - 1]!.localeCompare(COUNTRY_CODES[b.flag - 1]!),
    );
  }

  /** Flags by tiles held anywhere in the world. */
  worldRanking() {
    const totals = new Uint32Array(STRIDE);
    for (let territory = 1; territory <= TERRITORIES.length; territory++) {
      for (let flag = 1; flag <= COUNTRY_CODES.length; flag++) totals[flag]! += this.counts[territory * STRIDE + flag]!;
    }
    return this.sorted(COUNTRY_CODES.map((_, i) => ({ flag: i + 1, tiles: totals[i + 1]! })).filter((s) => s.tiles));
  }

  territoryControl(code: string) {
    const territory = TERRITORIES.indexOf(code) + 1;
    const row = territory * STRIDE;
    const shares = COUNTRY_CODES.map((_, i) => ({ flag: i + 1, tiles: this.counts[row + i + 1]! }));
    return {
      total: this.territoryTiles[territory]!,
      empty: this.counts[row]!,
      shares: this.sorted(shares.filter((s) => s.tiles)),
    };
  }

  territoryOf(tile: number) {
    return TERRITORIES[this.territoryAt[this.positionOf[tile]!]! - 1]!;
  }
}
