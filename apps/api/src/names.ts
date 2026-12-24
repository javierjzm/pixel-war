import { z } from "zod";

export const username = z.string().trim().normalize("NFKC").regex(/^[\p{L}\p{N}_.-]{3,20}$/u);

/** Blocked wherever they appear in a name. Only stems that no ordinary name contains. */
const ANYWHERE = `
  gilipoll hijodeput hijaput hijoput putamadre comemierda mamahuevo mamaguevo maricon cabron follar chupapoll
  pederast pedofil heilhit siegheil hitler himmler holocaust sudaca moromierd negrata terrorist kukluxklan
  fuck motherf nigger nigga faggot bitch asshole cocksuck blowjob pedophil paedophil childporn porno
`.trim().split(/\s+/);

/** Blocked only as a whole word, because ordinary ones contain them: "disputa", "Maricarmen", "Scunthorpe". */
const WORDS = new Set(`
  puta puto putas putos putita puton zorra zorras polla pollas cono verga mierda culo tetas marica violador
  nazi nazis kkk cunt whore dick cock shit slut rape raper rapist fag fags retard porn sex sexo xxx
  admin administrador administrator moderador moderator mod oficial official soporte support staff sistema system
`.trim().split(/\s+/));

const LOOKALIKES: Record<string, string> = { 0: "o", 1: "i", 3: "e", 4: "a", 5: "s", 7: "t", 8: "b" };

/** Lowercase, without accents, and with long runs of a letter cut to one: "Púuuta" is "puta". */
const plain = (text: string) =>
  text.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/(.)\1{2,}/g, "$1");
const unmask = (word: string) => word.replace(/[0134578]/g, (digit) => LOOKALIKES[digit]!);

/** Insults, hate and names that pass for the game's staff. A first barrier: the rest is moderation. */
export function isOffensive(name: string) {
  const words = plain(name).split(/[^\p{L}\p{N}]+/u).filter((word) => /\p{L}/u.test(word));
  const candidates = [...words, words.join("")].flatMap((word) => {
    const bare = word.replace(/\d+$/, "");
    return [bare, unmask(bare), unmask(word)];
  });
  return candidates.some((word) => WORDS.has(word) || ANYWHERE.some((stem) => word.includes(stem)));
}
