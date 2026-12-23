import { readFileSync } from "node:fs";
import { promisify } from "node:util";
import { gzip } from "node:zlib";
import { COUNTRY_CODES } from "../../../shared/countries.ts";
import type { Db } from "./db.ts";

const gzipAsync = promisify(gzip);

export const TILE_COUNT: number = JSON.parse(
  readFileSync(new URL("../../../shared/map/territories.json", import.meta.url), "utf8"),
).tiles;

const flagIndex = new Map(COUNTRY_CODES.map((code, i) => [code, i + 1]));
const FLUSH_MS = 200;

export type LiveClient = { send(data: Uint8Array): void; bufferedAmount: number; terminate(): void };

/**
 * In-memory copy of the map, one byte per tile (0 = unpainted, n = COUNTRY_CODES[n - 1]).
 * Postgres is the source of truth; this only ever changes after a commit.
 *
 * Snapshot: uint32 sequence, then one byte per tile.
 * Update:   uint32 sequence, then a uint32 per change (tile << 8 | flag). Little endian.
 */
export class LiveMap {
  readonly clients = new Set<LiveClient>();
  private readonly flags = new Uint8Array(TILE_COUNT);
  private readonly lastPaint = new Float64Array(TILE_COUNT);
  private pending = new Map<number, number>();
  private sequence = 0;
  private cached: Promise<Buffer> | null = null;
  private timer: NodeJS.Timeout | null = null;

  async load(db: Db) {
    const cells = await db.cell.findMany({ select: { id: true, country: true } });
    for (const { id, country } of cells) this.flags[id] = flagIndex.get(country) ?? 0;
  }

  /** Paint ids grow with commit order per tile, so a late, older paint never overwrites a newer one. */
  set(tile: number, country: string, paintId: number) {
    if (paintId <= this.lastPaint[tile]!) return;
    this.lastPaint[tile] = paintId;
    this.flags[tile] = flagIndex.get(country)!;
    this.pending.set(tile, this.flags[tile]!);
    this.timer ??= setTimeout(() => this.flush(), FLUSH_MS);
  }

  private flush() {
    this.timer = null;
    this.sequence++;
    this.cached = null;
    const message = new Uint32Array(1 + this.pending.size);
    message[0] = this.sequence;
    let i = 1;
    for (const [tile, flag] of this.pending) message[i++] = tile * 256 + flag;
    this.pending = new Map();
    const bytes = new Uint8Array(message.buffer);
    for (const client of this.clients) {
      // A client that cannot keep up reconnects and downloads a fresh snapshot.
      if (client.bufferedAmount > 1_000_000) client.terminate();
      else client.send(bytes);
    }
  }

  /** Gzipped snapshot, compressed at most once per update batch. */
  snapshot() {
    if (!this.cached) {
      const body = new Uint8Array(4 + TILE_COUNT);
      new DataView(body.buffer).setUint32(0, this.sequence, true);
      body.set(this.flags, 4);
      this.cached = gzipAsync(body, { level: 4 });
    }
    return this.cached;
  }

  close() {
    if (this.timer) clearTimeout(this.timer);
    for (const client of this.clients) client.terminate();
  }
}
