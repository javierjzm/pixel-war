import { flagUrl } from "./flags.tsx";

async function loadFlag(code: string) {
  // Firefox cannot draw an SVG without explicit dimensions.
  const svg = (await (await fetch(flagUrl(code))).text()).replace("<svg", '<svg width="840" height="630"');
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

type Copy = { intro: string; country: string; username: string; footer: string };

/** 1080x1920 story card with the player's flag rendered as map tiles. */
export async function createStory(code: string, copy: Copy): Promise<File> {
  const [flag] = await Promise.all([
    loadFlag(code),
    document.fonts.load('600 100px "Barlow Condensed"'),
    document.fonts.load('700 100px "Barlow Condensed"'),
    document.fonts.load('500 40px "Inter"'),
  ]);
  const canvas = document.createElement("canvas");
  canvas.width = 1080;
  canvas.height = 1920;
  const ctx = canvas.getContext("2d")!;
  const bg = ctx.createLinearGradient(0, 0, 1080, 1920);
  bg.addColorStop(0, "#142334");
  bg.addColorStop(1, "#050b13");
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 1080, 1920);

  ctx.drawImage(flag, 120, 640, 840, 630);
  ctx.fillStyle = "#0b1520";
  for (let x = 120; x <= 960; x += 30) ctx.fillRect(x - 2, 638, 4, 634);
  for (let y = 640; y <= 1270; y += 30) ctx.fillRect(118, y - 2, 844, 4);

  const text = (value: string, y: number, font: string, color: string) => {
    ctx.font = font;
    ctx.fillStyle = color;
    ctx.fillText(value, 540, y, 900);
  };
  ctx.textAlign = "center";
  text("PIXEL WORLD WAR I", 300, '700 76px "Barlow Condensed"', "#d9f36b");
  text(copy.intro.toUpperCase(), 450, '600 72px "Barlow Condensed"', "#f4f7fb");
  text(copy.country.toUpperCase(), 580, '700 140px "Barlow Condensed"', "#f4f7fb");
  text(copy.username, 1370, '500 46px "Inter"', "#a9b7c6");
  text(copy.footer, 1530, '700 68px "Barlow Condensed"', "#d9f36b");
  text(location.host, 1610, '500 40px "Inter"', "#f4f7fb");

  const blob = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("canvas"))), "image/png"),
  );
  return new File([blob], "pixel-world-war.png", { type: "image/png" });
}

/** Opens the system share sheet, or downloads the image where sharing files is unsupported. */
export async function shareStory(file: File) {
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
      return;
    } catch (error) {
      if ((error as Error).name === "AbortError") return;
    }
  }
  const link = document.createElement("a");
  link.href = URL.createObjectURL(file);
  link.download = file.name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
}
