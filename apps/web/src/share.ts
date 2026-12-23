import { loadFlag } from "./flags.tsx";

type Copy = { intro: string; country: string; username: string; footer: string; link: string };

const FLAG_TOP = 565;

/**
 * 1080x1920 story card with the player's flag rendered as map tiles. The strip below the link is
 * left empty for the link sticker, which only the player can add.
 */
export async function createStory(code: string, copy: Copy): Promise<File> {
  const [flag] = await Promise.all([
    loadFlag(code, 840),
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

  ctx.drawImage(flag, 120, FLAG_TOP, 840, 630);
  ctx.fillStyle = "#0b1520";
  for (let x = 120; x <= 960; x += 30) ctx.fillRect(x - 2, FLAG_TOP - 2, 4, 634);
  for (let y = FLAG_TOP; y <= FLAG_TOP + 630; y += 30) ctx.fillRect(118, y - 2, 844, 4);

  const text = (value: string, y: number, font: string, color: string) => {
    ctx.font = font;
    ctx.fillStyle = color;
    ctx.fillText(value, 540, y, 900);
  };
  ctx.textAlign = "center";
  text("PIXEL WORLD WAR I", 262, '700 76px "Barlow Condensed"', "#d9f36b");
  text(copy.intro.toUpperCase(), 366, '600 72px "Barlow Condensed"', "#f4f7fb");
  text(copy.country.toUpperCase(), 526, '700 140px "Barlow Condensed"', "#f4f7fb");
  text(copy.username, 1272, '500 46px "Inter"', "#a9b7c6");
  text(copy.footer, 1375, '700 68px "Barlow Condensed"', "#d9f36b");
  text(copy.link, 1445, '500 40px "Inter"', "#f4f7fb");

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
