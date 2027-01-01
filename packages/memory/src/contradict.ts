import { isPast } from "./memory.ts";

/** Duas memórias ativas que não podem ser as duas verdade. */
export interface Clash {
  readonly a: string;
  readonly b: string;
  readonly why: string;
}

interface MemoryLike {
  readonly id: string;
  readonly kind: string;
  readonly content: string;
  readonly validUntil?: string | null;
  readonly past?: boolean;
}

const bare = (word: string) => word.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
const fold = (word: string) => bare(word).replace(/oes$|aes$/, "ao").replace(/([aeo])is$/, "$1l").replace(/ns$/, "m").replace(/([rz])es$/, "$1").replace(/([aeiou])s$/, "$1");

const EMPTY = new Set((
  "a o e um uma de do da no na em por para com sem ao que se ou mas nem ja nao sim tambem ainda so mais menos agora "
  + "ele ela eu voce os as uns umas meu minha seu sua"
).split(" "));

const NEGATIVE = /\b(?:nao|nunca|jamais|nem)\b/;

const PLACE = /\b(?:mora|vive|reside)\s+(?:em|no|na|nos|nas)\s+(.+)$/i;
const NAME = /\bchama-se\s+(.+)$/i;
const CAR = /\bcarro\b.*(?:é|\be\b)\s+(?:um\s+|uma\s+)?(.+)$/i;
const PREFER = /\bprefer[ea]\s+(.+)$/i;

interface Claim {
  readonly id: string;
  readonly subject: string;
  readonly slot: string;
  readonly value: string;
  readonly negative: boolean;
  readonly words: readonly string[];
}

const wordsOf = (text: string) =>
  (text.normalize("NFC").match(/\p{L}[\p{L}\d]*/gu) ?? []).map(fold).filter((word) => word.length > 1 && !EMPTY.has(word) && word !== "nao" && word !== "nunca");

const cleanValue = (text: string) => wordsOf(text.replace(/[.,;:!?].*$/, "")).join(" ");

function subjectOf(content: string, value: string): string {
  const skip = new Set([...wordsOf(value), "mora", "vive", "reside", "chama", "prefere", "preferem", "carro"]);
  return wordsOf(content).filter((word) => !skip.has(word)).sort().join(" ");
}

function claimOf(fact: MemoryLike): Claim {
  const content = fact.content.normalize("NFC").trim();
  const folded = bare(content);
  const negative = NEGATIVE.test(folded);
  const words = wordsOf(content);
  const take = (slot: string, match: RegExpMatchArray | null): Claim | undefined => {
    if (!match?.[1]) return undefined;
    const value = cleanValue(match[1]);
    if (value.length < 2) return undefined;
    return { id: fact.id, subject: subjectOf(content, match[1]), slot, value, negative, words };
  };
  return take("lugar", content.match(PLACE))
    ?? take("nome", content.match(NAME))
    ?? take("carro", content.match(CAR))
    ?? take("preferencia", content.match(PREFER) ?? (fact.kind === "preference" ? content.match(/\bgosta(?:m)?\s+de\s+(.+)$/i) : null))
    ?? { id: fact.id, subject: words.join(" "), slot: "frase", value: words.join(" "), negative, words };
}

const sameWords = (a: readonly string[], b: readonly string[]) => {
  const left = [...a].sort();
  const right = [...b].sort();
  return left.length > 0 && left.length === right.length && left.every((word, i) => word === right[i]);
};

const pair = (a: string, b: string): readonly [string, string] => a < b ? [a, b] : [b, a];

/**
 * Encontra pares que se contradizem, sem modelo: o mesmo assunto com valores diferentes,
 * ou a mesma frase com e sem negação. Duas coisas que podem ser as duas verdade, como
 * gostar de café e de chá, não entram.
 */
export function contradictionsOf(facts: readonly MemoryLike[]): Clash[] {
  const live = facts.filter((fact) => !(fact.past ?? isPast(fact.validUntil ?? null)));
  const claims = live.map(claimOf);
  const found = new Map<string, Clash>();
  const add = (one: Claim, two: Claim, why: string) => {
    const [a, b] = pair(one.id, two.id);
    if (a === b || found.has(`${a}\0${b}`)) return;
    found.set(`${a}\0${b}`, { a, b, why });
  };

  for (let i = 0; i < claims.length; i++) {
    for (const two of claims.slice(i + 1)) {
      const one = claims[i]!;
      if (one.slot !== "frase" && one.slot === two.slot && one.subject === two.subject && one.value !== two.value && one.negative === two.negative) {
        add(one, two, one.slot === "lugar" ? "Dizem sítios diferentes para a mesma pessoa."
          : one.slot === "nome" ? "Dizem nomes diferentes para a mesma pessoa."
          : one.slot === "carro" ? "Dizem carros diferentes."
          : "Dizem preferências diferentes.");
        continue;
      }
      if (one.negative !== two.negative && sameWords(one.words, two.words)) {
        add(one, two, "Uma afirma e a outra nega a mesma coisa.");
      }
    }
  }
  return [...found.values()];
}
