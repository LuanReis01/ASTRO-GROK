import { posix } from "node:path";
import { parse } from "yaml";
import { bare, baseOf, fold } from "./names.ts";

const WIKI = /(!?\[\[)([^\]|#^\n]+)((?:[#^|][^\]\n]*)?\]\])/g;
const MARKDOWN = /(\]\()([^()\s:#]+\.(?:md|canvas|base))((?:#[^()\s]*)?\))/gi;
/** Dentro de código, `[[isto]]` é só texto. */
const CODE = /(?:^|\n)(`{3,}|~{3,})[\s\S]*?(?:\n\1|$)|`[^`\n]*`/g;

const decoded = (path: string) => { try { return decodeURI(path); } catch { return path; } };
/** Como o Obsidian compara: sem maiúsculas, e com os acentos escritos de uma só maneira. */
const key = (path: string) => bare(path.trim()).normalize("NFC").toLowerCase();

/** Para onde apontam as ligações: pelo caminho, ou só pelo nome quando basta. */
export class Names {
  readonly #paths = new Map<string, string>();
  readonly #bases = new Map<string, string[]>();
  constructor(paths: readonly string[]) {
    for (const path of paths) {
      this.#paths.set(key(path), path);
      this.#bases.set(key(baseOf(path)), [...this.#bases.get(key(baseOf(path))) ?? [], path]);
    }
  }
  find(target: string, from: string): string | undefined {
    const wanted = key(target.replace(/^\//, ""));
    const near = key(posix.join(posix.dirname(from), target));
    const same = this.#bases.get(key(baseOf(target))) ?? [];
    return this.#paths.get(wanted) ?? this.#paths.get(near) ?? same.filter((path) => key(path).endsWith(`/${wanted}`)).sort((a, b) => a.length - b.length)[0];
  }
}

/** As ligações de uma nota, de um quadro ou de uma base. O quadro aponta pelo caminho escrito no JSON. */
export function linksFrom(text: string, from: string, names: Names, paths: readonly string[]): { found: string[]; missing: string[] } {
  if (/\.canvas$/i.test(from)) return { found: paths.filter((path) => path !== from && text.includes(JSON.stringify(path))), missing: [] };
  if (/\.md$/i.test(from)) return linksOf(text, from, names);
  return { found: [], missing: [] };
}

/** As notas a que esta se liga. As que ainda não existem vêm tal como estão escritas. */
export function linksOf(text: string, from: string, names: Names): { found: string[]; missing: string[] } {
  const clean = text.replace(CODE, " ");
  const targets = [...[...clean.matchAll(WIKI)].map(([, , target]) => target!.trim()), ...[...clean.matchAll(MARKDOWN)].map(([, , target]) => decoded(target!))];
  const found = new Set<string>();
  const missing = new Set<string>();
  for (const target of targets) {
    const path = names.find(target, from);
    if (path === undefined) missing.add(target); else if (path !== from) found.add(path);
  }
  return { found: [...found], missing: [...missing] };
}

/** Passa as ligações de um nome para o outro. Fora do código, onde `[[isto]]` é só texto. */
export function relink(text: string, from: string, names: Names, old: string, next: string): string {
  const unique = names.find(baseOf(next), "") === undefined;
  const swap = (target: string, encode: boolean): string => {
    if (names.find(encode ? decoded(target) : target, from) !== old) return target;
    const byName = !(encode ? decoded(target) : target.trim()).includes("/");
    if (byName && fold(baseOf(old)) === fold(baseOf(next)) && !encode) return target;
    const plain = byName && unique && !encode ? baseOf(next) : next;
    return encode ? encodeURI(plain) : bare(plain);
  };
  const change = (part: string) => part.replace(WIKI, (_all, open: string, target: string, rest: string) => open + swap(target, false) + rest)
    .replace(MARKDOWN, (_all, open: string, target: string, rest: string) => open + swap(target, true) + rest);
  let done = "";
  let at = 0;
  for (const { 0: code, index } of text.matchAll(CODE)) {
    done += change(text.slice(at, index)) + code;
    at = index + code.length;
  }
  return done + change(text.slice(at));
}

/** As etiquetas, das propriedades e do texto. */
export function tagsOf(text: string): string[] {
  const tags = new Set<string>();
  const front = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(text);
  try {
    const own = (front ? parse(front[1]!) as { tags?: unknown } | null : null)?.tags;
    for (const tag of Array.isArray(own) ? own : typeof own === "string" ? own.split(/[,\s]+/) : []) if (tag) tags.add(String(tag).replace(/^#/, ""));
  } catch { /* Propriedades mal escritas não têm etiquetas. */ }
  for (const [, tag] of text.slice(front?.[0].length ?? 0).replace(CODE, " ").matchAll(/(?:^|\s)#([\p{L}\p{N}_/-]*\p{L}[\p{L}\p{N}_/-]*)/gu)) tags.add(tag!);
  return [...tags];
}
