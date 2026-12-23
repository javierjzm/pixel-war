/** Packs every flag into one image for the map. Run with `npm run build:flags` after adding a country. */
import sharp from "sharp";
import { COUNTRY_CODES } from "../shared/countries.ts";
import { FLAG_SIZE, FLAGS_PER_ROW } from "../shared/flagAtlas.ts";

const flags = await Promise.all(
  COUNTRY_CODES.map(async (code, i) => ({
    input: await sharp(`node_modules/flag-icons/flags/1x1/${code.toLowerCase()}.svg`, { density: 144 })
      .resize(FLAG_SIZE, FLAG_SIZE)
      .png()
      .toBuffer(),
    left: (i % FLAGS_PER_ROW) * FLAG_SIZE,
    top: Math.floor(i / FLAGS_PER_ROW) * FLAG_SIZE,
  })),
);
const { size } = await sharp({
  create: {
    width: FLAGS_PER_ROW * FLAG_SIZE,
    height: Math.ceil(flags.length / FLAGS_PER_ROW) * FLAG_SIZE,
    channels: 4,
    background: "#00000000",
  },
})
  .composite(flags)
  .webp({ quality: 88 })
  .toFile("apps/web/src/assets/flags.webp");
console.log(`${flags.length} flags, ${Math.round(size / 1024)} KB`);
