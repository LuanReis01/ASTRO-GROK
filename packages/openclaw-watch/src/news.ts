import type { Pool } from "pg";
import { choose, HEADLINES, newsUrl, PER_TOPIC, readFeed, type TopicNews } from "./feed.ts";
import type { Get } from "./weather.ts";

export interface Topic { readonly topic: string; readonly url: string | null }
const MOST_TOPICS = 8;
/** As mesmas horas da triagem do e-mail. */
const FROM = "06:30";
const UNTIL = "12:00";
const MOST_TRIES = 3;
const RETRY_MINUTES = 20;

/** Lê os temas ao mesmo tempo. Um que falhe não estraga os outros. */
export async function readNews(get: Get, topics: readonly Topic[], onError: (message: string) => void, signal?: AbortSignal, most = PER_TOPIC): Promise<TopicNews[]> {
  const found = await Promise.all(topics.map(async ({ topic, url }) => {
    try { return { topic, stories: readFeed(await get(url ?? newsUrl(topic), signal)) }; } catch (error) {
      signal?.throwIfAborted();
      onError(`${url ? new URL(url).hostname : "Google Notícias"} não deu para ler: ${String(error)}`);
      return undefined;
    }
  }));
  const read = found.filter((one) => one !== undefined);
  if (read.length === 0 && topics.length > 0) throw new Error("nenhuma fonte de notícias respondeu");
  return choose(read, Date.now(), most);
}

/** Com um só assunto cabem mais notícias do que com vários. */
const ALONE = 5;
/** As de agora: destes assuntos, dos temas que ela segue ou, se não há nenhum, as principais do dia. */
export function newsNow(get: Get, wanted: readonly string[], followed: readonly Topic[], onError: (message: string) => void, signal?: AbortSignal): Promise<TopicNews[]> {
  const url = (topic: string) => followed.find((one) => one.topic.toLowerCase() === topic.toLowerCase())?.url ?? null;
  const topics = wanted.length ? wanted.map((topic) => ({ topic, url: url(topic) }))
    : followed.length ? followed : [{ topic: "principais do dia", url: HEADLINES }];
  return readNews(get, topics, onError, signal, topics.length === 1 ? ALONE : PER_TOPIC);
}

export class News {
  readonly #pool: Pool;
  readonly #zone: string;
  constructor(pool: Pool, zone: string) { this.#pool = pool; this.#zone = zone; }

  async topics(): Promise<Topic[]> {
    return (await this.#pool.query<Topic>("select topic, url from memory.news_topics order by id")).rows;
  }

  async follow({ topic, url }: Topic, sessionKey: string): Promise<void> {
    const { rowCount } = await this.#pool.query(
      `insert into memory.news_topics (topic, url, session_key)
       select $1, $2, $3 where (select count(*) from memory.news_topics where lower(topic) <> lower($1)) < ${MOST_TOPICS}
       on conflict (lower(topic)) do update set url = excluded.url, session_key = excluded.session_key`, [topic, url, sessionKey]);
    if (rowCount !== 1) throw new Error(`Já há ${MOST_TOPICS} temas. Tire um antes de juntar outro.`);
  }

  async unfollow(topic: string): Promise<boolean> {
    return (await this.#pool.query("delete from memory.news_topics where lower(topic) = lower($1)", [topic])).rowCount === 1;
  }

  /** As notícias aparecem na conversa em que ela falou por último. */
  async seenIn(sessionKey: string): Promise<void> {
    await this.#pool.query("update memory.news_topics set session_key = $1 where session_key <> $1", [sessionKey]);
  }

  /** Fica com as notícias de hoje, se está na hora e há temas. */
  async claim(now = new Date()): Promise<string | undefined> {
    return (await this.#pool.query<{ day: string }>(
      `insert into memory.news_days as t (day, attempts, next_at)
       select ($2::timestamptz at time zone $1)::date, 1, $2::timestamptz + make_interval(mins => $5)
       where ($2::timestamptz at time zone $1)::time >= $3::time and ($2::timestamptz at time zone $1)::time < $4::time
         and exists (select 1 from memory.news_topics)
       on conflict (day) do update set attempts = t.attempts + 1, next_at = excluded.next_at
         where t.items is null and t.next_at <= $2::timestamptz and t.attempts < $6
       returning day::text`, [this.#zone, now, FROM, UNTIL, RETRY_MINUTES, MOST_TRIES])).rows[0]?.day;
  }

  async save(day: string, items: readonly TopicNews[]): Promise<void> {
    await this.#pool.query("update memory.news_days set items = $2 where day = $1", [day, JSON.stringify(items)]);
    await this.#pool.query("delete from memory.news_days where day < $1::date - 1", [day]);
  }

  async unposted(now = new Date()): Promise<{ day: string; items: TopicNews[]; sessionKey: string } | undefined> {
    return (await this.#pool.query<{ day: string; items: TopicNews[]; sessionKey: string }>(
      `select day::text, items, (select session_key from memory.news_topics order by id limit 1) as "sessionKey" from memory.news_days
       where day = ($2::timestamptz at time zone $1)::date and posted_at is null and jsonb_array_length(items) > 0
         and exists (select 1 from memory.news_topics)`, [this.#zone, now])).rows[0];
  }

  async posted(day: string): Promise<void> { await this.#pool.query("update memory.news_days set posted_at = now() where day = $1", [day]); }

  /** As de hoje, já lidas, sem as marcar como ditas. Para o painel. */
  async today(now = new Date()): Promise<TopicNews[] | undefined> {
    return (await this.#pool.query<{ items: TopicNews[] }>(
      `select items from memory.news_days
       where day = ($2::timestamptz at time zone $1)::date and items is not null and jsonb_array_length(items) > 0`,
      [this.#zone, now])).rows[0]?.items;
  }

  /** As de hoje, se ainda não se falou delas. Uma resposta que recomece volta a recebê-las. */
  async unmentioned(runId: string, now = new Date()): Promise<TopicNews[] | undefined> {
    return (await this.#pool.query<{ items: TopicNews[] }>(
      `update memory.news_days set mentioned_run = $3
       where day = ($2::timestamptz at time zone $1)::date and posted_at is not null and (mentioned_run is null or mentioned_run = $3)
       returning items`, [this.#zone, now, runId])).rows[0]?.items;
  }
}
