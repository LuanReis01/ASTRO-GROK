import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, readFileSync } from "node:fs";
import { lstat, mkdir, readdir, readFile, rename, rm, rmdir, utimes, writeFile } from "node:fs/promises";
import { dirname, join, posix } from "node:path";
import { check } from "./active.ts";
import { linksFrom, Names, relink, tagsOf } from "./links.ts";
import { bare, baseOf, fold, isNote, newPath, Refused, safePath, titleOf } from "./names.ts";

export const MAX_FILE = 25 * 1024 * 1024;
const MAX_TOTAL = 500 * 1024 * 1024;
const MAX_FILES = 20_000;
/** Uma nota maior do que isto não se procura por dentro. */
const MAX_TEXT = 1024 * 1024;
const DAY = 86_400_000;
const KEEP_VERSIONS_MS = 90 * DAY;
const MAX_VERSIONS = 200 * 1024 * 1024;
/** O Obsidian guarda de poucos em poucos segundos enquanto se escreve: desses, basta uma versão. */
const SAME_SITTING_MS = 5 * 60_000;

/** Quem escreveu: o ASTRO, ou a chave de um aparelho. */
export const ASTRO = "astro";
export class TooBig extends Error {}

export interface Entry { readonly path: string; readonly size: number; readonly at: number; readonly folder: boolean }
export interface Version { readonly id: string; readonly at: number; readonly by: string; readonly size: number }
export interface Found { readonly path: string; readonly at: number; readonly where: string; readonly tags: readonly string[] }
interface Known { readonly by: string; readonly knows: readonly string[] }

const idOf = (path: string) => createHash("sha256").update(path).digest("hex").slice(0, 32);
/** Palavras com que uma nota se pode ligar a uma memória. Sem o texto inteiro, para o gráfico caber na página. */
const wordsOf = (name: string, text: string): string[] => {
  const found = new Set<string>();
  for (const [word] of `${name} ${text}`.matchAll(/\p{L}[\p{L}\d]{3,}/gu)) found.add(fold(word));
  return [...found].sort().slice(0, 40);
};
const missing = (error: unknown): undefined => {
  const { code } = error as NodeJS.ErrnoException;
  if (code === "ENOENT" || code === "ENOTDIR") return undefined;
  throw error;
};

/**
 * As notas da pessoa, em ficheiros simples. Nada se perde: o que se muda, apaga ou tapa fica primeiro nas versões.
 * Cada ficheiro é escrito de uma só vez ao lado e trocado no fim, para uma falha de luz não deixar meia nota.
 */
export class Vault {
  readonly #root: string;
  readonly #versions: string;
  readonly #tmp: string;
  readonly #stateFile: string;
  readonly #now: () => number;
  readonly #zone: string;
  /** Que aparelhos já têm a última versão de cada nota. */
  #known: Map<string, Known>;
  #saving: NodeJS.Timeout | undefined;
  #last: Promise<unknown> = Promise.resolve();
  /** Quantos ficheiros há e quanto ocupam. Conta-se uma vez, e depois só o que muda. */
  #used: { files: number; bytes: number } | undefined;
  readonly #texts = new Map<string, { readonly at: number; readonly size: number; readonly text: string }>();

  constructor(dir: string, zone = "UTC", now: () => number = Date.now) {
    [this.#root, this.#versions, this.#tmp, this.#stateFile] = [join(dir, "cofre"), join(dir, "versoes"), join(dir, "a-escrever"), join(dir, "estado.json")];
    this.#now = now;
    this.#zone = zone;
    for (const path of [this.#root, this.#versions, this.#tmp]) mkdirSync(path, { recursive: true, mode: 0o700 });
    try { this.#known = new Map(Object.entries(JSON.parse(readFileSync(this.#stateFile, "utf8")) as Record<string, Known>)); } catch { this.#known = new Map(); }
  }

  /** Uma mudança de cada vez: o aparelho e o ASTRO podem mexer na mesma nota. */
  #alone<T>(work: () => Promise<T>): Promise<T> {
    const run = this.#last.then(work, work);
    this.#last = run.catch(() => undefined);
    return run;
  }

  /** O caminho no disco. Nenhuma parte pode ser uma ligação para fora do cofre. */
  async #at(path: string): Promise<string> {
    if (safePath(path) !== path) throw new Refused("Esse caminho não é do cofre.");
    let at = this.#root;
    for (const part of path.split("/")) {
      at = join(at, part);
      if ((await lstat(at).catch(missing))?.isSymbolicLink()) throw new Refused("Esse caminho não é do cofre.");
    }
    return at;
  }

  async stat(path: string): Promise<Entry | undefined> {
    const found = await lstat(path === "" ? this.#root : await this.#at(path)).catch(missing);
    return found && (found.isFile() || found.isDirectory()) ? { path, size: found.isFile() ? found.size : 0, at: found.mtimeMs, folder: found.isDirectory() } : undefined;
  }

  /** O que está numa pasta. */
  async children(folder: string): Promise<Entry[]> {
    const names = await readdir(folder === "" ? this.#root : await this.#at(folder), { withFileTypes: true }).catch((error: unknown) => missing(error) ?? []);
    const entries = await Promise.all(names.filter((one) => (one.isFile() || one.isDirectory()) && safePath(one.name) === one.name).map((one) => this.stat(folder === "" ? one.name : `${folder}/${one.name}`)));
    return entries.filter((one) => one !== undefined).sort((a, b) => (a.path < b.path ? -1 : 1));
  }

  async all(folder = ""): Promise<Entry[]> {
    const here = await this.children(folder);
    return [...here, ...(await Promise.all(here.filter((one) => one.folder).map((one) => this.all(one.path)))).flat()];
  }
  async notes(): Promise<Entry[]> { return (await this.all()).filter((one) => !one.folder && isNote(one.path)); }

  /**
   * O gráfico do cofre, para a página. As mais recentes primeiro, até `most`.
   * Só lê: não marca a conversa como tendo visto conteúdo de fora.
   */
  async graph(most = 200): Promise<{ notes: Array<{ path: string; name: string; at: number; links: string[]; words: string[] }>; more: number; total: number }> {
    const all = (await this.notes()).sort((a, b) => b.at - a.at || (a.path < b.path ? -1 : 1));
    const shown = all.slice(0, most);
    const paths = all.map((one) => one.path);
    const names = new Names(paths);
    const onGraph = new Set(shown.map((one) => one.path));
    const notes = [];
    for (const entry of shown) {
      const text = await this.#text(entry);
      const links = linksFrom(text, entry.path, names, paths).found.filter((path) => onGraph.has(path));
      notes.push({ path: entry.path, name: titleOf(entry.path), at: entry.at, links, words: wordsOf(titleOf(entry.path), text) });
    }
    return { notes, more: Math.max(0, all.length - shown.length), total: all.length };
  }

  /** Uma nota já existente, pelo caminho inteiro. A página não procura pelo nome. */
  async open(path: string): Promise<{
    path: string; name: string; at: number; kind: "note" | "canvas" | "base"; text: string; tooBig?: true;
    links: string[]; missing: string[]; linked_from: string[];
  }> {
    if (safePath(path) !== path || !isNote(path)) throw new Refused("Esse caminho não é do cofre.");
    const found = await this.stat(path);
    if (!found || found.folder) throw new Refused("Essa nota já não existe.");
    const kind = /\.canvas$/i.test(path) ? "canvas" as const : /\.base$/i.test(path) ? "base" as const : "note" as const;
    if (found.size > MAX_TEXT) return { path, name: titleOf(path), at: found.at, kind, text: "", tooBig: true, links: [], missing: [], linked_from: [] };
    const text = await this.text(path);
    return { path, name: titleOf(path), at: found.at, kind, text, ...await this.around(path) };
  }

  async bytes(path: string, by?: string): Promise<Buffer | undefined> {
    const bytes = await readFile(await this.#at(path)).catch(missing);
    if (bytes && by !== undefined) this.#learn(path, by);
    return bytes;
  }
  async text(path: string): Promise<string> {
    const found = await this.stat(path);
    if (!found || found.folder) throw new Refused("Essa nota já não existe.");
    return this.#text(found);
  }
  async #text({ path, at, size }: Entry): Promise<string> {
    const kept = this.#texts.get(path);
    if (kept && kept.at === at && kept.size === size) return kept.text;
    const text = size > MAX_TEXT ? "" : (await this.bytes(path))?.toString("utf8") ?? "";
    this.#texts.set(path, { at, size, text });
    return text;
  }

  #learn(path: string, by: string): void {
    const known = this.#known.get(path);
    if (known?.knows.includes(by)) return;
    this.#note(path, { by: known?.by ?? "", knows: [...known?.knows ?? [], by] });
  }
  #note(path: string, known: Known | undefined): void {
    if (known) this.#known.set(path, known); else this.#known.delete(path);
    // A primeira sincronização lê milhares de ficheiros seguidos.
    this.#saving ??= setTimeout(() => void this.flush().catch(() => undefined), 1000).unref();
  }
  async flush(): Promise<void> {
    clearTimeout(this.#saving);
    this.#saving = undefined;
    await this.#write(this.#stateFile, Buffer.from(JSON.stringify(Object.fromEntries(this.#known))));
  }

  async #write(file: string, bytes: Uint8Array, at?: number): Promise<void> {
    const draft = join(this.#tmp, randomBytes(8).toString("hex"));
    try {
      await writeFile(draft, bytes, { mode: 0o600, flush: true });
      if (at !== undefined) await utimes(draft, at / 1000, at / 1000);
      await rename(draft, file);
    } catch (error) {
      await rm(draft, { force: true });
      throw error;
    }
  }

  /** Guarda o que lá está antes de o mudar. Se isto falhar, não se muda nada. */
  async #keep(path: string, by: string, next?: number): Promise<string | undefined> {
    const bytes = await this.bytes(path);
    if (!bytes) return undefined;
    const author = this.#known.get(path)?.by || "antes";
    const dir = join(this.#versions, idOf(path));
    // Apagar, ou ficar com menos de metade, guarda-se sempre.
    if (next !== undefined && next * 2 >= bytes.length && author === by && by !== ASTRO) {
      const last = (await this.history(path))[0];
      if (last && last.by === author && this.#now() - last.at < SAME_SITTING_MS) return undefined;
    }
    await mkdir(dir, { recursive: true, mode: 0o700 });
    await this.#write(join(dir, "nome.txt"), Buffer.from(path));
    let at = this.#now();
    while (await lstat(join(dir, `${at}-${author}`)).catch(missing)) at += 1;
    await this.#write(join(dir, `${at}-${author}`), bytes);
    return `${at}-${author}`;
  }

  async #room(before: Entry | undefined, size: number): Promise<void> {
    if (size > MAX_FILE) throw new TooBig("O arquivo passa de 25 MB.");
    const files = this.#used ? [] : (await this.all()).filter((one) => !one.folder);
    this.#used ??= { files: files.length, bytes: files.reduce((sum, one) => sum + one.size, 0) };
    if (!before && this.#used.files >= MAX_FILES || this.#used.bytes - (before?.size ?? 0) + size > MAX_TOTAL) throw new TooBig("O cofre está cheio: o limite é 500 MB.");
  }

  /** O relógio das notas só anda para a frente, aos segundos: é por ele que o Obsidian vê que uma nota mudou. */
  async #put(path: string, bytes: Uint8Array, by: string): Promise<void> {
    const file = await this.#at(path);
    const before = await this.stat(path);
    if (before?.folder) throw new Refused("Já existe uma pasta com esse nome.");
    await this.#room(before, bytes.length);
    if (before) await this.#keep(path, by, bytes.length);
    await mkdir(dirname(file), { recursive: true, mode: 0o700 });
    await this.#write(file, bytes, Math.max(this.#now(), before ? Math.floor(before.at / 1000) * 1000 + 1000 : 0));
    this.#used!.files += before ? 0 : 1;
    this.#used!.bytes += bytes.length - (before?.size ?? 0);
    this.#note(path, { by, knows: [by] });
  }

  #stamp(): string {
    return new Intl.DateTimeFormat("sv-SE", { timeZone: this.#zone, dateStyle: "short", timeStyle: "short" }).format(this.#now()).replace(":", "h");
  }

  /**
   * O que chega de um aparelho. Se ele ainda não tinha visto a última versão, as duas mudaram ao mesmo tempo: fica a
   * dele, e a outra passa para uma nota ao lado, à vista. Devolve o nome dessa nota.
   */
  receive(path: string, bytes: Uint8Array, by: string, allowed: () => boolean = () => true): Promise<string | undefined> {
    return this.#alone(async () => {
      // O envio pode ter começado antes de a pessoa desligar o aparelho ou apagar tudo.
      if (!allowed()) throw new Refused("Esse aparelho já não está ligado.");
      const before = await this.bytes(path).catch((error: unknown) => { if ((error as NodeJS.ErrnoException).code === "EISDIR") throw new Refused("Já existe uma pasta com esse nome."); throw error; });
      const known = this.#known.get(path);
      if (before?.equals(bytes)) { this.#learn(path, by); return undefined; }
      let beside: string | undefined;
      if (before && known && known.by !== "" && !known.knows.includes(by)) {
        const dot = path.lastIndexOf(".");
        const [whole, end] = dot > path.lastIndexOf("/") + 1 ? [path.slice(0, dot), path.slice(dot)] : [path, ""];
        for (let n = 1; beside === undefined || await this.stat(beside); n++) {
          const mark = ` (outra versão ${this.#stamp()}${n > 1 ? ` ${n}` : ""})${end}`;
          let name = whole;
          while (Buffer.byteLength(baseOf(name) + mark) > 240) name = [...name].slice(0, -1).join("");
          beside = name + mark;
        }
        await this.#put(beside, before, known.by);
      }
      await this.#put(path, bytes, by);
      return beside;
    });
  }

  folder(path: string): Promise<boolean> {
    return this.#alone(async () => {
      if (await this.stat(path)) return false;
      const parent = posix.dirname(path);
      if (parent !== "." && !(await this.stat(parent))?.folder) throw new Refused("Falta a pasta de cima.");
      await mkdir(await this.#at(path), { mode: 0o700 });
      return true;
    });
  }

  /** Apaga uma nota ou uma pasta. Fica tudo nas versões. Devolve a versão guardada, se era uma nota. */
  remove(path: string, by: string): Promise<string | undefined> { return this.#alone(() => this.#remove(path, by)); }
  async #remove(path: string, by: string): Promise<string | undefined> {
    const found = await this.stat(path);
    if (!found) return undefined;
    if (!found.folder) {
      const kept = await this.#keep(path, by);
      await rm(await this.#at(path));
      if (this.#used) this.#used = { files: this.#used.files - 1, bytes: this.#used.bytes - found.size };
      this.#note(path, undefined);
      this.#texts.delete(path);
      return kept;
    }
    for (const one of await this.children(path)) await this.#remove(one.path, by);
    await rmdir(await this.#at(path));
    return undefined;
  }

  /** As versões anteriores, da mais recente para a mais antiga. */
  async history(path: string): Promise<Version[]> {
    const dir = join(this.#versions, idOf(path));
    const names = await readdir(dir).catch((error: unknown) => missing(error) ?? []);
    const all = await Promise.all(names.map(async (id) => {
      const [, at, by] = /^(\d+)-([a-z0-9]+)$/.exec(id) ?? [];
      return at ? { id, at: Number(at), by: by!, size: (await lstat(join(dir, id))).size } : undefined;
    }));
    return all.filter((one) => one !== undefined).sort((a, b) => b.at - a.at);
  }
  /** As notas apagadas que ainda se podem recuperar, da última para a primeira. */
  async removed(): Promise<Array<{ path: string; at: number }>> {
    const gone: Array<{ path: string; at: number }> = [];
    for (const id of await readdir(this.#versions)) {
      const path = await readFile(join(this.#versions, id, "nome.txt"), "utf8").catch(missing);
      if (path === undefined || await this.stat(path).catch(() => undefined)) continue;
      const last = (await this.history(path))[0];
      if (last && isNote(path)) gone.push({ path, at: last.at });
    }
    return gone.sort((a, b) => b.at - a.at);
  }
  async version(path: string, id: string): Promise<string> {
    if (!(await this.history(path)).some((one) => one.id === id)) throw new Refused("Essa versão já não existe.");
    return readFile(join(this.#versions, idOf(path), id), "utf8");
  }

  /** De que nota fala quem diz "a das compras": pelo caminho, pelo nome ou por parte dele. */
  async find(wanted: string): Promise<{ path?: string; like: readonly string[] }> {
    const paths = (await this.notes()).map(({ path }) => path);
    const text = fold(bare(wanted.trim().replace(/^\/+|^\[\[|\]\]$/g, "")));
    if (text === "") return { like: [] };
    const exact = paths.find((path) => path === wanted) ?? paths.find((path) => fold(bare(path)) === text);
    if (exact !== undefined) return { path: exact, like: [] };
    const named = paths.filter((path) => fold(bare(baseOf(path))) === text);
    const like = named.length ? named : paths.filter((path) => fold(bare(path)).includes(text));
    return like.length === 1 ? { path: like[0]!, like } : { like };
  }

  /** O caminho de uma nota nova, com as pastas que já existem escritas como estão. */
  async place(wanted: string, own?: string): Promise<string> {
    const parts = newPath(wanted).split("/");
    const done: string[] = [];
    for (const [i, part] of parts.entries()) {
      const same = (await this.children(done.join("/"))).find((one) => one.path !== own && fold(baseOf(one.path)) === fold(part));
      if (i === parts.length - 1 && same) throw new Refused(`Já existe "${same.path}". Use append ou edit para a mudar.`);
      if (same && !same.folder) throw new Refused(`"${same.path}" é uma nota, e não uma pasta.`);
      done.push(same ? baseOf(same.path) : part);
    }
    return done.join("/");
  }

  async create(wanted: string, text: string): Promise<string> {
    return this.#alone(async () => {
      const path = await this.place(wanted);
      check(path, text);
      await this.#put(path, Buffer.from(text), ASTRO);
      return path;
    });
  }

  /** Muda o texto de uma nota. `change` recebe o que lá está agora. Devolve o antes e o depois. */
  change(path: string, change: (text: string) => string): Promise<{ before: string; after: string }> {
    return this.#alone(async () => {
      const bytes = await this.bytes(path);
      if (!bytes) throw new Refused("Essa nota já não existe.");
      if (bytes.length > MAX_TEXT) throw new Refused("Essa nota é grande demais para eu mexer nela.");
      const before = bytes.toString("utf8");
      if (!Buffer.from(before).equals(bytes)) throw new Refused("Essa nota tem caracteres que não consigo ler, e mexer nela podia estragá-la.");
      const after = change(before);
      check(path, after, before);
      if (after !== before) await this.#put(path, Buffer.from(after), ASTRO);
      return { before, after };
    });
  }

  /** Repõe um texto que já foi desta nota, mesmo que ela tenha sido apagada. Por isso não passa pela conferência. */
  restore(path: string, text: string): Promise<void> { return this.#alone(() => this.#put(path, Buffer.from(text), ASTRO)); }

  /** Muda o nome ou a pasta, e com ela as ligações das outras notas. */
  async move(path: string, wanted: string): Promise<{ path: string; relinked: number }> {
    return this.#alone(async () => {
      const bytes = await this.bytes(path);
      if (!bytes) throw new Refused("Essa nota já não existe.");
      const end = /\.[^.]+$/.exec(path)![0];
      const next = newPath(wanted.toLowerCase().endsWith(end.toLowerCase()) ? wanted : `${wanted.replace(/\.(?:md|canvas|base)$/i, "")}${end}`);
      const placed = await this.place(next, path);
      if (placed === path) throw new Refused("A nota já tem esse nome.");
      const entries = await this.notes();
      const names = new Names(entries.map((one) => one.path));
      // Primeiro escreve, e só depois apaga: se algo falhar a meio, ficam as duas.
      await this.#put(placed, bytes, ASTRO);
      await this.#remove(path, ASTRO);
      let relinked = 0;
      for (const entry of entries) {
        const from = entry.path === path ? placed : entry.path;
        const text = entry.size > MAX_TEXT ? "" : (await this.bytes(from))?.toString("utf8") ?? "";
        const after = /\.canvas$/i.test(from) ? text.replaceAll(JSON.stringify(path), JSON.stringify(placed)) : /\.md$/i.test(from) ? relink(text, entry.path, names, path, placed) : text;
        if (after === text) continue;
        await this.#put(from, Buffer.from(after), ASTRO);
        relinked += 1;
      }
      return { path: placed, relinked };
    });
  }

  /** As notas que falam disto. Sem palavras, as últimas que mudaram. */
  async search(query: string, most: number): Promise<Found[]> {
    const words = [...new Set(fold(query).match(/#?[\p{L}\p{N}][\p{L}\p{N}_/-]*/gu) ?? [])].filter((word) => word.length > 1);
    const found: Array<Found & { score: number }> = [];
    for (const entry of await this.notes()) {
      const text = await this.#text(entry);
      const [name, body, tags] = [fold(entry.path), fold(text), tagsOf(text)];
      const headings = (body.match(/^#{1,6} .*$/gm) ?? []).join("\n");
      let score = 0;
      let hits = 0;
      for (const word of words) {
        const tag = word.startsWith("#") ? word.slice(1) : word;
        const own = tags.some((one) => fold(one) === tag || fold(one).startsWith(`${tag}/`)) ? 4 : 0;
        const points = word.startsWith("#") ? own : own + (name.includes(word) ? 6 : 0) + (headings.includes(word) ? 3 : 0) + Math.min(3, body.split(word).length - 1);
        if (points) { score += points; hits += 1; }
      }
      // As que têm as palavras todas vêm primeiro.
      if (words.length && !hits) continue;
      const line = text.split("\n").find((one) => words.some((word) => fold(one).includes(word.replace(/^#/, "")))) ?? text.split("\n").find((one) => /\p{L}/u.test(one)) ?? "";
      found.push({ path: entry.path, at: entry.at, tags: tags.slice(0, 8), where: line.trim().slice(0, 200), score: hits * 100 + score });
    }
    return found.sort((a, b) => b.score - a.score || b.at - a.at).slice(0, most).map(({ score: _, ...one }) => one);
  }

  /** A que notas esta se liga, e quais se ligam a ela. */
  async around(path: string): Promise<{ links: string[]; missing: string[]; linked_from: string[] }> {
    const entries = await this.notes();
    const paths = entries.map((one) => one.path);
    const names = new Names(paths);
    const own = linksFrom(await this.text(path), path, names, paths);
    const from: string[] = [];
    for (const entry of entries) {
      if (entry.path === path) continue;
      if (linksFrom(await this.#text(entry), entry.path, names, paths).found.includes(path)) from.push(entry.path);
    }
    return { links: own.found, missing: own.missing, linked_from: from };
  }

  /** Apaga as versões que passaram do prazo e, se ainda assim ocuparem demais, as mais antigas. */
  tidy(): Promise<void> {
    return this.#alone(async () => {
      const all: Array<{ file: string; at: number; size: number }> = [];
      for (const id of await readdir(this.#versions)) {
        for (const name of await readdir(join(this.#versions, id))) {
          const at = Number(/^(\d+)-/.exec(name)?.[1]);
          if (at) all.push({ file: join(this.#versions, id, name), at, size: (await lstat(join(this.#versions, id, name))).size });
        }
      }
      let total = 0;
      for (const { file, at, size } of all.sort((a, b) => b.at - a.at)) {
        total += size;
        if (this.#now() - at > KEEP_VERSIONS_MS || total > MAX_VERSIONS) await rm(file, { force: true });
      }
      for (const id of await readdir(this.#versions)) {
        if ((await readdir(join(this.#versions, id))).every((name) => name === "nome.txt")) await rm(join(this.#versions, id), { recursive: true, force: true });
      }
      for (const name of await readdir(this.#tmp)) await rm(join(this.#tmp, name), { force: true });
    });
  }

  /** Apaga tudo, com as versões. Só para "Apagar tudo". */
  clear(): Promise<void> {
    return this.#alone(async () => {
      for (const dir of [this.#root, this.#versions, this.#tmp]) for (const name of await readdir(dir)) await rm(join(dir, name), { recursive: true, force: true });
      this.#known.clear();
      this.#used = undefined;
      this.#texts.clear();
      await this.flush();
    });
  }
}
