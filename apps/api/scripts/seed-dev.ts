/** Fills the local database with a demo map. Refuses to run anywhere else. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { COLS } from "../../../shared/grid.ts";
import { createDb } from "../src/db.ts";

const url = process.env.DATABASE_URL ?? "";
assert.match(url, /@localhost:5433\/pixelwar$/);
const db = createDb(url);

const shared = new URL("../../../shared/map/", import.meta.url);
const { codes }: { codes: string[] } = JSON.parse(readFileSync(new URL("territories.json", shared), "utf8"));
const grid = gunzipSync(readFileSync(new URL("grid.dat", shared)));

// Territory -> flags and the share of its tiles each one holds.
const plan: Record<string, Record<string, number>> = {
  ES: { ES: 0.48, AR: 0.24, BR: 0.08 },
  AR: { AR: 0.6, BR: 0.05 },
  BR: { BR: 0.35, AR: 0.06, MX: 0.03 },
  MX: { MX: 0.5, US: 0.12 },
  US: { US: 0.14, MX: 0.03, ES: 0.02 },
  FR: { FR: 0.4, ES: 0.2, DE: 0.1 },
  DE: { DE: 0.5, FR: 0.1 },
  CN: { CN: 0.12 },
  IN: { ES: 0.1 },
  AU: { AR: 0.08 },
  ZA: { BR: 0.3 },
  JP: { JP: 0.5 },
};

await db.cell.deleteMany();
await db.user.deleteMany({ where: { email: { endsWith: "@demo.invalid" } } });
const flags = [...new Set(Object.values(plan).flatMap((shares) => Object.keys(shares)))];
const users = new Map(
  await Promise.all(
    flags.map(async (country) => {
      const name = `Demo_${country}`;
      const user = await db.user.create({
        data: { username: name, usernameKey: name.toLowerCase(), email: `${country}@demo.invalid`, emailKey: `${country}@demo.invalid`, country },
      });
      return [country, user.id] as const;
    }),
  ),
);

const cells: { id: number; country: string; userId: string }[] = [];
let tile = 0;
grid.forEach((territory, position) => {
  if (!territory) return;
  const id = tile++;
  const shares = plan[codes[territory - 1]!];
  if (!shares) return;
  // Hash of 3x3 patches mixed with single tiles, for irregular fronts.
  const x = position % COLS;
  const y = Math.floor(position / COLS);
  const noise = (a: number, b: number) => Math.abs(Math.sin(a * 127.1 + b * 311.7) * 43758.5) % 1;
  let roll = noise(x, y) < 0.5 ? noise(Math.floor(x / 3), Math.floor(y / 3)) : noise(y, x);
  for (const [country, share] of Object.entries(shares)) {
    if (roll < share) {
      cells.push({ id, country, userId: users.get(country)! });
      break;
    }
    roll -= share;
  }
});
for (let i = 0; i < cells.length; i += 5000) await db.cell.createMany({ data: cells.slice(i, i + 5000) });
console.log(`${cells.length} tiles painted. Restart the API to load them.`);
await db.$disconnect();
