const urls = import.meta.glob<string>("../../../node_modules/flag-icons/flags/4x3/*.svg", {
  eager: true,
  query: "?url",
  import: "default",
});

export const flagUrl = (code: string) =>
  urls[`../../../node_modules/flag-icons/flags/4x3/${code.toLowerCase()}.svg`] ?? "";

export const Flag = ({ code }: { code: string }) => (
  <img className="flag" src={flagUrl(code)} alt="" width={28} height={21} />
);

/** Flag as an image that can be drawn on a canvas. */
export async function loadFlag(code: string, width: number) {
  // Firefox cannot draw an SVG without explicit dimensions.
  const svg = (await (await fetch(flagUrl(code))).text()).replace(
    "<svg",
    `<svg width="${width}" height="${width * 0.75}"`,
  );
  const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return img;
  } finally {
    URL.revokeObjectURL(url);
  }
}
