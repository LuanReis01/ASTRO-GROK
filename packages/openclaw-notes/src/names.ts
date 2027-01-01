import { posix } from "node:path";

/** O que correu mal, em palavras que o ASTRO pode dizer à pessoa. */
export class Refused extends Error {}

export const fold = (text: string): string => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
const NOTE = /\.(?:md|canvas|base)$/i;
export const isNote = (path: string): boolean => NOTE.test(path);
export const isMarkdown = (path: string): boolean => /\.md$/i.test(path);
export const bare = (path: string): string => path.replace(/\.md$/i, "");
export const baseOf = (path: string): string => posix.basename(path);
/** O nome que se lê no gráfico e no título, sem a extensão do Obsidian. */
export const titleOf = (path: string): string => baseOf(path).replace(NOTE, "");

const RESERVED = /^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i;

/**
 * Um caminho que veio de um aparelho. Fica com as letras tal como vieram: o iPhone pode escrever os acentos
 * de outra maneira, e mudá-los fazia o Obsidian ver duas notas. As pastas escondidas ficam de fora, porque em
 * `.obsidian` há programas que os outros aparelhos correriam.
 */
export function safePath(path: string): string | undefined {
  const parts = path.split("/").filter((part) => part !== "");
  const fine = parts.length > 0 && parts.length <= 20 && path.length <= 800
    && parts.every((part) => !part.startsWith(".") && !/[\\\p{Cc}\p{Cs}]/u.test(part) && Buffer.byteLength(part) <= 240);
  return fine ? parts.join("/") : undefined;
}

/** Um caminho escolhido pelo ASTRO: tem de servir no Windows, no iPhone e dentro de uma ligação do Obsidian. */
export function newPath(path: string): string {
  const text = path.normalize("NFC").trim();
  const full = NOTE.test(text) ? text : `${text}.md`;
  const parts = full.split("/").map((part) => part.trim()).filter((part) => part !== "");
  const bad = parts.find((part) => /[<>:"|?*\\#^[\]\p{C}]/u.test(part) || /^[._]|[. ]$/.test(part) || RESERVED.test(part) || part.length > 120 || Buffer.byteLength(part) > 200);
  if (bad !== undefined || !parts.length || parts.length > 8 || safePath(parts.join("/")) === undefined) {
    throw new Refused("Esse nome não serve no Obsidian. Use letras, números, espaços e hífens, e / só para separar pastas.");
  }
  const file = parts.join("/");
  if (bare(parts.at(-1)!) === "") throw new Refused("Falta o nome da nota.");
  return file;
}
