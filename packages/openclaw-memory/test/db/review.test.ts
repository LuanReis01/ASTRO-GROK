import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { Memory } from "@astro/memory";
import { createTestDatabase, type TestDatabase } from "../../../memory/test/db/database.ts";
import { Review } from "../../src/review.ts";

let db: TestDatabase;
let memory: Memory;
const { signal } = new AbortController();
const LINE = "A minha irmã chama-se Rita e vive em Braga";
const FOUND = JSON.stringify({ facts: [{ content: "A irmã chama-se Rita", kind: "fact", quote: "minha irmã chama-se Rita" }] });

before(async () => { db = await createTestDatabase(); memory = new Memory({ pool: db.pool }); });
beforeEach(() => db.pool.query("truncate memory.facts, memory.heard, memory.reviews, memory.talks cascade"));
after(() => db?.drop());

const quiet = () => db.pool.query("update memory.heard set said_at = now() - interval '16 minutes'");
const waiting = async () => (await db.pool.query("select 1 from memory.heard")).rowCount;
function setup(answer: () => string = () => FOUND) {
  const asked: string[] = [];
  return { asked, review: new Review(db.pool, memory, async (_, message) => { asked.push(message); return answer(); }) };
}

test("espera pelo fim da conversa, guarda o que faltou e não pergunta outra vez", async () => {
  const { asked, review } = setup();
  await memory.remember({ content: "A irmã vive em Braga", source: { type: "user" } });
  await review.hear("s1", LINE, { key: "agent:main:familia" });
  assert.equal(await review.run(signal), undefined);
  assert.equal(asked.length, 0);
  await quiet();
  const [fact] = (await review.run(signal))!;
  assert.deepEqual([fact!.content, fact!.source.type, fact!.confidence], ["A irmã chama-se Rita", "assistant", 0.7]);
  const { today, ...rest } = JSON.parse(asked[0]!) as { today: string };
  assert.match(today, /^\d{4}-\d{2}-\d{2}, (?:segunda|terça|quarta|quinta|sexta|sábado|domingo)/);
  assert.deepEqual(rest, { known: ["A irmã vive em Braga"], messages: [LINE], talks: [{ session: "s1", key: "agent:main:familia", lines: [LINE] }] });
  assert.match((await review.summaries())[0]!.summary, /irmã/);
  assert.equal(fact!.validUntil, null);
  assert.equal(await waiting(), 0);
  assert.equal(await review.run(signal), undefined);
  assert.equal(asked.length, 1);
});

test("guarda até quando vale, se a pessoa o disse", async () => {
  const { review } = setup(() => JSON.stringify({ facts: [{ content: "Está no Porto", kind: "fact", quote: "estou no Porto até sexta", until: "2099-01-02" }] }));
  await review.hear("s1", "Olha que eu estou no Porto até sexta");
  await quiet();
  assert.equal((await review.run(signal))![0]!.validUntil, "2099-01-02");
});

test("a resposta do ASTRO entra no resumo e não nos factos", async () => {
  const { asked, review } = setup(() => JSON.stringify({ facts: [], summaries: [{ session: "s1", text: "Falou da irmã Rita, que vive em Braga." }] }));
  await review.hear("s1", "A resposta sozinha não conta", { role: "assistant" });
  assert.equal(await waiting(), 0);
  await review.hear("s1", LINE, { key: "agent:main:familia" });
  await review.hear("s1", "Anotei que a sua irmã se chama Rita.", { key: "agent:main:familia", role: "assistant" });
  await quiet();
  await review.run(signal);
  const body = JSON.parse(asked[0]!) as { messages: string[]; talks: Array<{ lines: string[] }> };
  assert.deepEqual(body.messages, [LINE]);
  assert.deepEqual(body.talks[0]!.lines, [LINE, "ASTRO: Anotei que a sua irmã se chama Rita."]);
  assert.equal((await review.summaries())[0]!.summary, "Falou da irmã Rita, que vive em Braga.");
});

test("não gasta pedidos com conversas sem conteúdo nem com textos colados", async () => {
  const { asked, review } = setup();
  await review.hear("s1", "Obrigado!");
  await review.hear("s1", "x".repeat(1501));
  await quiet();
  await review.run(signal);
  assert.deepEqual([asked.length, await waiting()], [0, 0]);
});

test("um facto que a pessoa mandou esquecer não volta", async () => {
  const { asked, review } = setup();
  await review.hear("s1", LINE);
  await review.drop();
  await quiet();
  await review.run(signal);
  assert.equal(asked.length, 0);
});

const down = () => { throw new Error("429"); };
const anHourLater = () => db.pool.query("update memory.heard set retry_at = now()");

test("se nenhum modelo responder, a conversa espera e é revista mais tarde", async () => {
  let up = false;
  const { asked, review } = setup(() => up ? FOUND : down());
  await review.hear("s1", LINE);
  await quiet();
  await assert.rejects(review.run(signal), /429/);
  assert.equal(await waiting(), 1);
  // Não insiste logo a seguir, nem gasta as revisões do dia com recusas.
  assert.equal(await review.run(signal), undefined);
  assert.equal(asked.length, 1);
  for (let i = 0; i < 14; i++) {
    await anHourLater();
    await assert.rejects(review.run(signal), /429/);
  }
  up = true;
  await anHourLater();
  assert.equal((await review.run(signal))?.length, 1);
  assert.equal(await waiting(), 0);
});

test("uma resposta que não se percebe repete-se até três vezes", async () => {
  const { asked, review } = setup(() => "não sei");
  await review.hear("s1", LINE);
  await quiet();
  for (let i = 0; i < 5; i++) {
    await review.run(signal).catch(() => {});
    await anHourLater();
  }
  assert.deepEqual([asked.length, await waiting()], [3, 0]);
});

test("há um máximo por dia, e o que sobra espera pelo dia seguinte", async () => {
  const { asked, review } = setup(() => '{"facts":[]}');
  for (let i = 0; i < 14; i++) {
    await review.hear("s1", LINE);
    await quiet();
    await review.run(signal);
  }
  assert.deepEqual([asked.length, await waiting()], [12, 2]);
});

test("muitas mensagens à espera são revistas todas, da mais antiga para a mais nova", async () => {
  const { asked, review } = setup(() => '{"facts":[]}');
  for (let i = 0; i < 50; i++) await review.hear("s1", `Esta é a mensagem número ${i} de hoje`);
  await quiet();
  await review.run(signal);
  await review.run(signal);
  const messages = asked.map((body) => (JSON.parse(body) as { messages: string[] }).messages);
  assert.deepEqual(messages.map((m) => m.length), [40, 10]);
  assert.match(messages[0]![0]!, /número 0 /);
  assert.equal(await waiting(), 0);
});

test("o que a pessoa manda esquecer durante a revisão não se guarda", async () => {
  const review: Review = new Review(db.pool, memory, async () => { await review.drop(); return FOUND; });
  await review.hear("s1", LINE);
  await quiet();
  assert.deepEqual(await review.run(signal), []);
  assert.equal((await db.pool.query("select 1 from memory.facts")).rowCount, 0);
});

test("ao fim de uma semana sem modelo, desiste", async () => {
  const { asked, review } = setup();
  await review.hear("s1", LINE);
  await db.pool.query("update memory.heard set said_at = now() - interval '8 days'");
  await review.run(signal);
  assert.deepEqual([asked.length, await waiting()], [0, 0]);
});
