/** O gráfico do cofre e as ligações das notas. Sem ecrã, para se poder testar. */

/** Mais do que isto não se lê, e demora a arrumar num telemóvel. */
export const MOST_ON_VAULT = 200;

export interface VaultNote { readonly path: string; readonly name: string; readonly at: number; readonly links: readonly string[] }
export interface VaultGraph { readonly notes: readonly VaultNote[]; readonly more: number; readonly total: number }
export interface OpenNote {
  readonly path: string; readonly name: string; readonly at: number; readonly kind: "note" | "canvas" | "base";
  readonly text: string; readonly tooBig?: true; readonly more?: true;
  readonly links: readonly string[]; readonly missing: readonly string[]; readonly linked_from: readonly string[];
}

export interface Dot { readonly id: string; readonly name: string; readonly x: number; readonly y: number }
export interface NoteMap { readonly dots: readonly Dot[]; readonly lines: ReadonlyArray<readonly [number, number]>; readonly size: number }

const TURNS = 220;
const LENGTH = 52;
const GOLDEN = Math.PI * (3 - Math.sqrt(5));
const WIKI = /(!?\[\[)([^\]|#^\n]+)((?:[#^|][^\]\n]*)?\]\])/g;
const CODE = /(?:^|\n)(`{3,}|~{3,})[\s\S]*?(?:\n\1|$)|`[^`\n]*`/g;

const fold = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
const bare = (path: string) => path.replace(/\.md$/i, "");
const baseOf = (path: string) => path.slice(path.lastIndexOf("/") + 1);
const key = (path: string) => bare(path.trim()).normalize("NFC").toLowerCase();

/** Para onde aponta uma ligação do Obsidian, com as notas que a página já tem. */
export function findNote(target: string, from: string, paths: readonly string[]): string | undefined {
  const wanted = key(target.replace(/^\//, ""));
  const dir = from.includes("/") ? from.slice(0, from.lastIndexOf("/")) : "";
  const near = key(dir ? `${dir}/${target}` : target);
  const byPath = new Map(paths.map((path) => [key(path), path]));
  const same = paths.filter((path) => key(baseOf(path)) === key(baseOf(target)));
  return byPath.get(wanted) ?? byPath.get(near) ?? same.filter((path) => key(path).endsWith(`/${wanted}`)).sort((a, b) => a.length - b.length)[0];
}

/** As ligações [[assim]] passam a ligações da página. Dentro de código ficam como estão. */
export function withWikiLinks(text: string, from: string, paths: readonly string[]): string {
  const change = (part: string) => part.replace(WIKI, (all, open: string, target: string, rest: string) => {
    if (open.startsWith("!")) return all;
    const path = findNote(target, from, paths);
    if (path === undefined) return all;
    const label = /\|([^\]|#^\n]+)/.exec(rest)?.[1]?.trim() || target.trim();
    return `[${label.replaceAll("]", "")}](#nota/${encodeURIComponent(path)})`;
  });
  let done = "";
  let at = 0;
  for (const { 0: code, index } of text.matchAll(CODE)) {
    done += change(text.slice(at, index)) + code;
    at = index + code.length;
  }
  return done + change(text.slice(at));
}

/** O caminho de uma ligação interna da nota, se for uma. */
export function noteHref(href: string | undefined): string | undefined {
  if (href === undefined || !href.startsWith("#nota/")) return undefined;
  try { return decodeURIComponent(href.slice("#nota/".length)); } catch { return undefined; }
}

/** Cada nota é um ponto, e cada ligação uma linha. O mesmo cofre dá sempre o mesmo gráfico. */
export function placeVault(notes: readonly VaultNote[]): NoteMap {
  const shown = notes.slice(0, MOST_ON_VAULT);
  const at = new Map(shown.map((note, i) => [note.path, i]));
  const lines: Array<readonly [number, number]> = [];
  const seen = new Set<string>();
  for (const note of shown) {
    for (const link of note.links) {
      const to = at.get(link);
      if (to === undefined) continue;
      const id = note.path < link ? `${note.path}\0${link}` : `${link}\0${note.path}`;
      if (seen.has(id)) continue;
      seen.add(id);
      lines.push([at.get(note.path)!, to]);
    }
  }
  const x = shown.map((_, i) => Math.cos(i * GOLDEN) * 18 * Math.sqrt(i + 1));
  const y = shown.map((_, i) => Math.sin(i * GOLDEN) * 18 * Math.sqrt(i + 1));
  for (let turn = 0; turn < TURNS; turn++) {
    const dx = shown.map(() => 0), dy = shown.map(() => 0);
    const pull = (a: number, b: number, force: number, gapX: number, gapY: number) => {
      dx[a]! += gapX * force; dy[a]! += gapY * force; dx[b]! -= gapX * force; dy[b]! -= gapY * force;
    };
    for (let a = 0; a < shown.length; a++) for (let b = a + 1; b < shown.length; b++) {
      const gapX = x[a]! - x[b]!, gapY = y[a]! - y[b]!;
      pull(a, b, 900 / (gapX * gapX + gapY * gapY + 1), gapX / 10, gapY / 10);
    }
    for (const [a, b] of lines) {
      const gapX = x[a]! - x[b]!, gapY = y[a]! - y[b]!, far = Math.hypot(gapX, gapY) + 0.01;
      pull(a, b, -0.12 * (far - LENGTH) / far, gapX, gapY);
    }
    const most = 14 * (1 - turn / TURNS);
    for (let i = 0; i < shown.length; i++) {
      dx[i]! -= x[i]! * 0.012; dy[i]! -= y[i]! * 0.012;
      const far = Math.hypot(dx[i]!, dy[i]!) + 1e-9, step = Math.min(far, most) / far;
      x[i]! += dx[i]! * step; y[i]! += dy[i]! * step;
    }
  }
  const round = (value: number) => Math.round(value * 10) / 10;
  return {
    dots: shown.map((note, i) => ({ id: note.path, name: note.name, x: round(x[i]!), y: round(y[i]!) })),
    lines,
    size: Math.ceil(Math.max(60, ...x.map(Math.abs), ...y.map(Math.abs), 0)) + 30,
  };
}

/** A nota escolhida e as que lhe estão ligadas. */
export function nearNotes({ dots, lines }: NoteMap, id: string): ReadonlySet<string> {
  const mine = dots.findIndex((dot) => dot.id === id);
  if (mine < 0) return new Set();
  return new Set([id, ...lines.filter((ends) => ends.includes(mine)).map(([a, b]) => dots[a === mine ? b : a]!.id)]);
}

export const matchesNote = (note: VaultNote, wanted: string): boolean => {
  const words = fold(wanted).split(/\s+/).filter(Boolean);
  const text = fold(`${note.name} ${note.path}`);
  return words.every((word) => text.includes(word));
};
