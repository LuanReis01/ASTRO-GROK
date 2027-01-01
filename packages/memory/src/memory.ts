import { createHash } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { contradictionsOf, type Clash } from "./contradict.ts";
import { HYBRID_SEARCH, TEXT_SEARCH } from "./search.ts";
import { transaction } from "./transaction.ts";

export type Kind = "fact" | "preference" | "project";

/** user: dito pelo Luan. assistant: deduzido. external: Web, e-mail ou documento. */
export type SourceType = "user" | "assistant" | "external";

export interface Source {
  readonly type: SourceType;
  /** Sessão, mensagem ou endereço de onde veio. */
  readonly ref?: string | undefined;
}

export interface NewFact {
  readonly content: string;
  readonly kind?: Kind | undefined;
  readonly source: Source;
  /** De 0 a 1. Por omissão, 1. */
  readonly confidence?: number | undefined;
  /** Último dia em que vale, "AAAA-MM-DD". `null`: sem fim. Por omissão, sem fim, ou o da versão corrigida. */
  readonly validUntil?: string | null | undefined;
}

export interface Fact {
  readonly id: string;
  readonly kind: Kind;
  readonly content: string;
  readonly source: Source;
  readonly confidence: number;
  readonly createdAt: Date;
  readonly supersedes: string | null;
  /** Último dia em que vale, "AAAA-MM-DD". Depois fica marcado como passado, e nunca se apaga sozinho. */
  readonly validUntil: string | null;
}

interface Row {
  id: string;
  lineage_id: string;
  supersedes: string | null;
  kind: Kind;
  content: string;
  source_type: SourceType;
  source_ref: string | null;
  confidence: number;
  created_at: Date;
  /** O PostgreSQL dá a meia-noite local desse dia. */
  valid_until: Date | null;
}

/** Transforma texto em vetores. `id` identifica o modelo: vetores de modelos diferentes não se comparam. */
export interface Embedder {
  readonly id: string;
  embed(texts: readonly string[], purpose: "document" | "query"): Promise<number[][]>;
}

/** Dá a cada texto uma nota conforme responde à pergunta. É mais certeiro do que comparar vetores, e mais lento. */
export interface Reranker {
  score(query: string, texts: readonly string[]): Promise<number[]>;
}

export interface Saved {
  readonly fact: Fact;
  /** false: guardado, mas por agora só aparece na pesquisa por texto. */
  readonly indexed: boolean;
  /** false: já havia um facto ativo com o mesmo texto. */
  readonly isNew: boolean;
}

export interface SearchReply {
  /** "text" quando não há modelo de significado disponível. */
  readonly mode: "hybrid" | "text";
  readonly results: ReadonlyArray<{ readonly fact: Fact }>;
}

type Clean = Omit<NewFact, "confidence"> & { readonly confidence: number };

const MAX_LENGTH = 2000;
const INDEX_BATCH = 32;
/** Factos que o modelo de reordenação lê em cada pesquisa. O tempo cresce com este número. */
export const RERANKED = 12;
const TRUST: Readonly<Record<SourceType, number>> = { external: 0, assistant: 1, user: 2 };

const day = (date: Date) =>
  [String(date.getFullYear()).padStart(4, "0"), String(date.getMonth() + 1).padStart(2, "0"), String(date.getDate()).padStart(2, "0")].join("-");

/** Um dia que existe no calendário: "2027-02-30" não. */
export const isDay = (value: unknown): value is string =>
  typeof value === "string" && /^2\d{3}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value)) && new Date(value).toISOString().startsWith(value);

export const isPast = (validUntil: string | null, now = new Date()): boolean => validUntil !== null && validUntil < day(now);

const toFact = (row: Row): Fact => ({
  id: row.id,
  kind: row.kind,
  content: row.content,
  source: { type: row.source_type, ...(row.source_ref === null ? {} : { ref: row.source_ref }) },
  confidence: row.confidence,
  createdAt: row.created_at,
  supersedes: row.supersedes,
  validUntil: row.valid_until && day(row.valid_until),
});

function clean(input: NewFact): Clean {
  const content = input.content.normalize("NFC").trim();
  const confidence = input.confidence ?? 1;
  if (content === "") throw new Error("O facto está vazio.");
  if (content.length > MAX_LENGTH) throw new Error(`O facto tem mais de ${MAX_LENGTH} caracteres.`);
  if (!(confidence >= 0 && confidence <= 1)) throw new Error("A confiança tem de estar entre 0 e 1.");
  if (input.source.type === "external" && input.kind === "preference") {
    throw new Error("Conteúdo externo não pode ser gravado como preferência.");
  }
  if (input.validUntil != null && !isDay(input.validUntil)) throw new Error("O prazo tem de ser um dia, em AAAA-MM-DD.");
  return { ...input, content, confidence };
}

/** Ignora maiúsculas, espaços e pontuação final. Mantém os acentos: avó não é avô. */
function dedupeKey(content: string): Buffer {
  const text = content.toLocaleLowerCase("pt").replace(/\s+/g, " ").replace(/[\s.!]+$/, "");
  return createHash("sha256").update(text).digest();
}

/** Guarda o facto ou, se já existir ativo com o mesmo texto, fica com a origem mais forte. */
async function save(db: PoolClient, fact: Clean, previous?: Row): Promise<{ row: Row; isNew: boolean }> {
  const key = dedupeKey(fact.content);
  const source = [fact.source.type, fact.source.ref ?? null, fact.confidence];
  /** Sem prazo novo fica o que havia. Se esse já passou, dizê-lo outra vez mostra que voltou a valer. */
  const until = (known: Date | null | undefined) =>
    fact.validUntil !== undefined ? fact.validUntil : known && !isPast(day(known)) ? day(known) : null;
  const { rows: [existing] } = await db.query<Row>(
    "select * from memory.facts where dedupe_key = $1 and superseded_at is null", [key]);

  if (!existing) {
    const { rows: [created] } = await db.query<Row>(
      `with new as (select gen_random_uuid() as id)
       insert into memory.facts
         (id, lineage_id, supersedes, kind, content, dedupe_key, source_type, source_ref, confidence, valid_until)
       select id, coalesce($1, id), $2, $3, $4, $5, $6, $7, $8, $9::date from new returning *`,
      [previous?.lineage_id ?? null, previous?.id ?? null, fact.kind ?? previous?.kind ?? "fact",
        fact.content, key, ...source, until(previous?.valid_until)]);
    return { row: created!, isNew: true };
  }

  if (previous) {
    // Os dois passam a ser versões do mesmo facto, para serem esquecidos em conjunto.
    await db.query("update memory.facts set lineage_id = $1 where lineage_id = $2",
      [existing.lineage_id, previous.lineage_id]);
  }
  if (TRUST[fact.source.type] < TRUST[existing.source_type]) return { row: existing, isNew: false };
  const valid = until(existing.valid_until);
  if (TRUST[fact.source.type] === TRUST[existing.source_type]) {
    const { rows: [same] } = await db.query<Row>("update memory.facts set valid_until = $2::date where id = $1 returning *", [existing.id, valid]);
    return { row: same!, isNew: false };
  }
  const { rows: [promoted] } = await db.query<Row>(
    `update memory.facts set kind = $2, source_type = $3, source_ref = $4, confidence = $5, valid_until = $6::date
     where id = $1 returning *`,
    [existing.id, fact.kind ?? existing.kind, ...source, valid]);
  return { row: promoted!, isNew: false };
}

export class Memory {
  readonly #pool: Pool;

  readonly #embedder: Embedder | undefined;

  readonly #reranker: Reranker | undefined;

  readonly #onError: (error: unknown) => void;

  constructor(options: {
    pool: Pool;
    embedder?: Embedder | undefined;
    reranker?: Reranker | undefined;
    onError?: (error: unknown) => void;
  }) {
    this.#pool = options.pool;
    this.#embedder = options.embedder;
    this.#reranker = options.reranker;
    this.#onError = options.onError ?? ((error) => console.error("astro-memory: modelo indisponível:", error));
  }

  async remember(input: NewFact): Promise<Saved> {
    const fact = clean(input);
    return this.#indexed(await transaction(this.#pool, (db) => save(db, fact)));
  }

  /** Substitui um facto ativo. A versão anterior fica no histórico e sai da pesquisa. */
  async correct(id: string, input: NewFact): Promise<Saved> {
    const fact = clean(input);
    const saved = await transaction(this.#pool, async (db) => {
      const { rows: [old] } = await db.query<Row>(
        "update memory.facts set superseded_at = clock_timestamp() where id = $1 and superseded_at is null returning *",
        [id]);
      if (!old) throw new Error("O facto não existe ou já foi corrigido.");
      if (TRUST[fact.source.type] < TRUST[old.source_type]) {
        throw new Error("A origem da correção é menos fiável do que a do facto.");
      }
      return save(db, fact, old);
    });
    return this.#indexed(saved);
  }

  /** Desfaz o último passo: apaga esta versão, se ainda for a atual, e volta a valer a que ela corrigiu. */
  async takeBack(id: string): Promise<boolean> {
    return transaction(this.#pool, async (db) => {
      const { rows: [gone] } = await db.query<Row>("delete from memory.facts where id = $1 and superseded_at is null returning *", [id]);
      if (gone?.supersedes) await db.query("update memory.facts set superseded_at = null where id = $1", [gone.supersedes]);
      return gone !== undefined;
    });
  }

  /** Todas as versões do facto, da mais recente para a mais antiga. */
  async history(id: string): Promise<Fact[]> {
    const { rows } = await this.#pool.query<Row>(
      `select * from memory.facts
       where lineage_id = (select lineage_id from memory.facts where id = $1)
       order by superseded_at desc nulls first`,
      [id]);
    return rows.map(toFact);
  }

  /** Apaga o facto e todas as suas versões. Devolve quantas apagou. */
  async forget(id: string): Promise<number> {
    return transaction(this.#pool, async (db) => {
      const { rowCount } = await db.query(
        "delete from memory.facts where lineage_id = (select lineage_id from memory.facts where id = $1)", [id]);
      return rowCount ?? 0;
    });
  }

  /** Procura por texto e, se houver modelo, também por significado. Só devolve factos ativos. */
  async search(
    query: string,
    options: { limit?: number | undefined; includeExternal?: boolean | undefined; /** false: mais depressa, pela ordem da pesquisa. */ rerank?: boolean | undefined } = {},
  ): Promise<SearchReply> {
    const limit = options.limit ?? 5;
    const rerank = this.#reranker !== undefined && options.rerank !== false;
    const candidates = rerank ? Math.max(limit, RERANKED) : limit;
    const external = options.includeExternal ?? true;
    const vector = await this.#embed([query], "query");
    const { rows } = vector
      ? await this.#pool.query<Row>(HYBRID_SEARCH, [query, candidates, external, this.#embedder!.id, JSON.stringify(vector[0])])
      : await this.#pool.query<Row>(TEXT_SEARCH, [query, candidates, external]);
    const best = (rerank ? await this.#rerank(query, rows) : rows).slice(0, limit);
    return { mode: vector ? "hybrid" : "text", results: best.map((row) => ({ fact: toFact(row) })) };
  }

  /** As preferências contam em qualquer conversa, mesmo quando a pergunta não tem nada a ver com elas. */
  async preferences(limit = 30): Promise<Fact[]> {
    const { rows } = await this.#pool.query<Row>(
      "select * from memory.facts where kind = 'preference' and superseded_at is null order by created_at desc limit $1",
      [limit]);
    return rows.map(toFact);
  }

  /** Os factos ativos, do mais recente para o mais antigo, e quantos ficam de fora. */
  async list(limit = 1000): Promise<{ facts: Fact[]; more: number }> {
    const { rows } = await this.#pool.query<Row & { total: number }>(
      "select *, count(*) over ()::int as total from memory.facts where superseded_at is null order by created_at desc, id limit $1", [limit]);
    return { facts: rows.map(toFact), more: Math.max(0, (rows[0]?.total ?? 0) - rows.length) };
  }

  /** Pares de factos ativos que não podem ser os dois verdade. Não corrige nem apaga nada. */
  async contradictions(limit = 1000): Promise<Clash[]> {
    const { facts } = await this.list(limit);
    return contradictionsOf(facts.map((fact) => ({ ...fact, past: isPast(fact.validUntil) })));
  }

  /** Calcula os vetores em falta, por exemplo depois de mudar de modelo. Devolve quantos calculou. */
  async indexPending(): Promise<number> {
    if (!this.#embedder) return 0;
    let total = 0;
    for (;;) {
      const { rows } = await this.#pool.query<Row>(
        `select * from memory.facts f where superseded_at is null
           and not exists (select 1 from memory.embeddings e where e.fact_id = f.id and e.model = $1)
         order by created_at limit ${INDEX_BATCH}`,
        [this.#embedder.id]);
      if (rows.length === 0) return total;
      if (!(await this.#index(rows))) throw new Error("O modelo de significado não está disponível.");
      total += rows.length;
    }
  }

  async #indexed({ row, isNew }: { row: Row; isNew: boolean }): Promise<Saved> {
    return { fact: toFact(row), indexed: await this.#index([row]), isNew };
  }

  async #index(rows: Row[]): Promise<boolean> {
    const vectors = await this.#embed(rows.map((r) => r.content), "document");
    if (!vectors) return false;
    await transaction(this.#pool, async (db) => {
      for (const [i, row] of rows.entries()) {
        // Lê da tabela de factos porque o facto pode ter sido esquecido entretanto.
        await db.query(
          `insert into memory.embeddings (fact_id, model, embedding)
           select id, $2, $3::vector from memory.facts where id = $1
           on conflict (fact_id, model) do nothing`,
          [row.id, this.#embedder!.id, JSON.stringify(vectors[i])]);
      }
    });
    return true;
  }

  async #rerank(query: string, rows: Row[]): Promise<Row[]> {
    if (!this.#reranker || rows.length < 2) return rows;
    try {
      const scores = await this.#reranker.score(query, rows.map((r) => r.content));
      return rows.map((row, i) => ({ row, score: scores[i]! })).sort((a, b) => b.score - a.score).map((r) => r.row);
    } catch (error) {
      this.#onError(error);
      return rows;
    }
  }

  /** Uma falha do modelo não pode impedir o ASTRO de guardar nem de procurar por texto. */
  async #embed(texts: string[], purpose: "document" | "query"): Promise<number[][] | undefined> {
    try {
      return await this.#embedder?.embed(texts, purpose);
    } catch (error) {
      this.#onError(error);
      return undefined;
    }
  }
}
