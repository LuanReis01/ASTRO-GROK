import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { createTestDatabase } from "../../../packages/memory/test/db/database.ts";
import { accountsConfig, startFakeClaude } from "../claude-code.ts";
import { answer, startFakeModel } from "../fake-model.ts";
import { startGateway, type Gateway } from "../gateway.ts";
import { pair } from "../paired.ts";

const LINE = "A minha irmã chama-se Rita e vive em Braga";

async function eventually<T>(gw: Gateway, what: string, look: () => Promise<T | undefined> | T | undefined): Promise<T> {
  for (let i = 0; i < 160; i++) {
    const found = await look();
    if (found !== undefined) return found;
    await new Promise((ok) => setTimeout(ok, 250));
  }
  throw new Error(`${what}: não aconteceu.\n${gw.log().slice(-2000)}`);
}

describe("rever a conversa num OpenClaw real", { concurrency: true, timeout: 110_000 }, () => {
  test("quando a conversa acaba, guarda o que o modelo deixou passar", async () => {
    const [db, model] = await Promise.all([createTestDatabase(), startFakeModel()]);
    const gw = await startGateway({ plugin: true, memory: { databaseUrl: db.url, modelBaseUrl: model.baseUrl } });
    const app = await pair(gw);
    const guest = await pair(gw, { limited: true });
    try {
      answer(`"messages":["${LINE}"]`, {
        anywhere: true,
        text: JSON.stringify({ facts: [{ content: "A irmã chama-se Rita", kind: "fact", quote: "irmã chama-se Rita" }] }),
      });
      await guest.say("visita", "O dono da casa chama-se Zé");
      await app.say("familia", LINE);
      const heard = (await db.pool.query("select role, message from memory.heard order by id")).rows;
      assert.equal(heard[0]?.role, "user");
      assert.equal(heard[0]?.message, LINE);
      assert.ok(heard.every((row) => row.role === "user" || row.role === "assistant"), "só conta o que o dono diz");
      assert.ok(!heard.some((row) => String(row.message).includes("Zé")), "a visita não entra na revisão");
      await db.pool.query("update memory.heard set said_at = now() - interval '1 hour'");
      const fact = await eventually(gw, "guardar o facto", async () =>
        (await db.pool.query("select content, source_type from memory.facts")).rows[0]);
      assert.deepEqual(fact, { content: "A irmã chama-se Rita", source_type: "assistant" });
      const summary = await eventually(gw, "guardar o resumo", async () =>
        (await db.pool.query("select summary from memory.talks")).rows[0]?.summary as string | undefined);
      assert.match(summary, /irmã|Rita|Braga/);
      assert.doesNotMatch(JSON.stringify(await app.request("sessions.list", { limit: 100 })), /revê/);
      await app.say("outra", "Como se chama a minha irmã?");
      assert.match(model.lastRequest(), /Memória do ASTRO.*A irmã chama-se Rita/s);
    } finally {
      guest.close();
      app.close();
      await gw.stop();
      await model.stop();
      await db.drop();
    }
  });

  test("só com a conta Claude, a revisão corre pelo Claude Code e sem ferramentas", async () => {
    const [db, claude] = await Promise.all([createTestDatabase(), startFakeClaude()]);
    const gw = await startGateway({
      plugin: true, accounts: { config: accountsConfig("", "claude"), env: { PATH: claude.path, ASTRO_DATABASE_URL: db.url } },
    });
    const app = await pair(gw);
    try {
      await app.say("familia", LINE);
      await db.pool.query("update memory.heard set said_at = now() - interval '1 hour'");
      const request = await eventually(gw, "pedir a revisão", () => claude.requests.find((r) => r.body.includes("Você revê o que uma pessoa disse")));
      assert.deepEqual(request.tools, []);
      assert.match(request.model, /haiku/);
    } finally {
      app.close();
      await gw.stop();
      await claude.stop();
      await db.drop();
    }
  });

  test("com o gratuito esgotado, a revisão passa ao Haiku", async () => {
    const [db, claude, free] = await Promise.all([createTestDatabase(), startFakeClaude(), startFakeModel()]);
    const gw = await startGateway({
      plugin: true, accounts: {
        config: accountsConfig(free.baseUrl, "claude", "cloudflare"),
        env: { PATH: claude.path, CLOUDFLARE_API_TOKEN: "x", ASTRO_DATABASE_URL: db.url },
      },
    });
    const app = await pair(gw);
    try {
      await app.say("familia", LINE);
      free.exhaust(true);
      await db.pool.query("update memory.heard set said_at = now() - interval '1 hour'");
      const request = await eventually(gw, "pedir a revisão ao Haiku", () => claude.requests.find((r) => r.body.includes("Você revê o que uma pessoa disse")));
      assert.deepEqual(request.tools, []);
      assert.match(request.model, /haiku/);
    } finally {
      app.close();
      await gw.stop();
      await Promise.all([claude.stop(), free.stop()]);
      await db.drop();
    }
  });
});
