import { COUNTRY_CODES } from "../../../shared/countries.ts";

// Colours from the approved designs.
const fixed: Record<string, string> = {
  ES: "#fbbf5e",
  AR: "#86c7f5",
  BR: "#a9d66d",
  MX: "#4fbf94",
  US: "#e8934a",
  CN: "#e2707c",
  DE: "#c9b458",
  FR: "#7a9cf0",
};

/** One colour per flag, spread around the wheel by the golden angle. Index 0 is an unpainted tile. */
export const FLAG_COLORS = [
  "#40566d",
  ...COUNTRY_CODES.map((code, i) => fixed[code] ?? `hsl(${Math.round(i * 137.508) % 360} 62% ${60 + (i % 3) * 7}%)`),
];
