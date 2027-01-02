import assert from "node:assert/strict";
import { after, before, beforeEach, describe, test } from "node:test";
import { createTestDatabase, type TestDatabase } from "../../../memory/test/db/database.ts";
import { newsUrl } from "../../src/feed.ts";
import { News, readNews } from "../../src/news.ts";
import { rss } from "../fake.ts";

const at = (time: string) => new Date(`2026-12-28T${time}:00Z`);

describe("notícias guardadas", () => {
  let db: TestDatabase;
  let news: News;
  before(async () => { db = await createTestDatabase(); news = new News(db.pool, "Europe/Lisbon"); });
  beforeEach(() => db.pool.query("truncate memory.news_topics, memory.news_days"));
  after(() => db?.drop());

  test("uma vez por manhã, com novas tentativas se falhar, e só se houver temas", async () => {
    assert.equal(await news.claim(at("08:00")), undefined);
    await news.follow({ topic: "Benfica", url: null }, "agent:main:a");
    assert.equal(await news.claim(at("06:00")), undefined);
    assert.equal(await news.claim(at("08:00")), "2026-12-28");
    assert.equal(await news.claim(at("08:10")), undefined);
    assert.equal(await news.claim(at("08:21")), "2026-12-28");
    await news.save("2026-12-28", [{ topic: "Benfica", stories: [{ title: "Ganhou", link: "https://a.example/", source: "A", at: undefined }] }]);
    assert.equal(await news.claim(at("09:00")), undefined);
    await news.seenIn("agent:main:b");
    assert.equal((await news.unposted(at("09:00")))?.sessionKey, "agent:main:b");
    assert.equal(await news.unmentioned("r1", at("09:00")), undefined, "ainda não está na conversa");
    await news.posted("2026-12-28");
    assert.equal(await news.unposted(at("09:00")), undefined);
    assert.equal((await news.unmentioned("r1", at("09:01")))?.length, 1);
    assert.equal((await news.unmentioned("r1", at("09:01")))?.length, 1);
    assert.equal(await news.unmentioned("r2", at("09:02")), undefined);
    assert.equal((await news.today(at("09:02")))?.[0]?.stories[0]?.title, "Ganhou", "o painel lê as de hoje sem as marcar como ditas");
  });

  test("não repete temas, tem limite e deixa de seguir", async () => {
    for (let i = 0; i < 8; i++) await news.follow({ topic: `Tema ${i}`, url: null }, "k");
    await news.follow({ topic: "tema 1", url: "https://a.example/rss" }, "k");
    assert.equal((await news.topics()).find(({ topic }) => topic === "Tema 1")?.url, "https://a.example/rss");
    await assert.rejects(news.follow({ topic: "Mais um", url: null }, "k"), /Já há 8/);
    assert.equal(await news.unfollow("TEMA 1"), true);
    assert.equal(await news.unfollow("Tema 1"), false);
  });

  test("um tema que falha não estraga os outros, e se falharem todos tenta-se mais tarde", async () => {
    const errors: string[] = [];
    const get = async (url: string) => { if (url === newsUrl("A")) return rss({ title: "Boa" }); throw new Error("erro 503"); };
    const found = await readNews(get, [{ topic: "A", url: null }, { topic: "B", url: null }], (e) => errors.push(e));
    assert.deepEqual(found.map(({ topic }) => topic), ["A"]);
    assert.equal(errors.length, 1);
    assert.doesNotMatch(errors[0]!, /q=B/);
    await assert.rejects(readNews(get, [{ topic: "B", url: null }], () => {}), /nenhuma fonte/);
  });
});
