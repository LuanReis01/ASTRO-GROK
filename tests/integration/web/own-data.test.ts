import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { after, before, describe, test } from "node:test";
import type { Browser, Page } from "playwright-core";
import { createTestDatabase, type TestDatabase } from "../../../packages/memory/test/db/database.ts";
import { accountsConfig, startFakeClaude } from "../claude-code.ts";
import { script, startFakeModel } from "../fake-model.ts";
import { startGateway, type Gateway } from "../gateway.ts";
import { pair } from "../paired.ts";
import { openTalk, PC } from "./browser.ts";

const SHOTS = process.env["ASTRO_SHOTS"];
const ERASER = resolve(import.meta.dirname, "../../../infra/host/apagar-conversas.sh");
const PIN = "570264";
const WORD = "Zanzibar7391";

describe("exportar e apagar tudo, na página", { timeout: 240_000 }, () => {
  let db: TestDatabase;
  let model: Awaited<ReturnType<typeof startFakeModel>>;
  let claude: Awaited<ReturnType<typeof startFakeClaude>>;
  let gw: Gateway;
  let browser: Browser;
  let page: Page;
  let home: string;
  const mine = () => page.getByRole("region", { name: "Os seus dados" });
  /** Em que ficheiros do ASTRO ainda está o que a pessoa disse. */
  const traces = () => {
    try { return execFileSync("grep", ["-rla", "--exclude-dir=node_modules", WORD, home], { encoding: "utf8" }).trim().split("\n"); } catch { return []; }
  };

  before(async () => {
    [db, model, claude] = await Promise.all([createTestDatabase(), startFakeModel(), startFakeClaude()]);
    const config = accountsConfig(model.baseUrl, "claude");
    delete config["agents"].defaults.model;
    config["agents"].defaults.models["falso/falso"] = {};
    gw = await startGateway({ plugin: true, publicOrigin: "https://astro.teste.ts.net", memory: { databaseUrl: db.url, modelBaseUrl: model.baseUrl }, accounts: { config, env: { PATH: claude.path } } });
    home = dirname(gw.dataDir);
    const app = await pair(gw);
    await app.say("um", script(`Vivo em ${WORD}`, { tool: "astro_memory_save", args: { content: `Vive em ${WORD}`, kind: "fact", origin: "user" } }));
    await app.say("main", `Olá de ${WORD}`);
    await app.say("um", script("Olá", { tool: "astro_document_write", args: { format: "word", name: "Carta", content: `# Carta\n\nDe ${WORD}.` } }));
    assert.match(JSON.stringify(await app.request("astro.documents.list", { sessionKey: "agent:main:um" })), /Carta\.docx/);
    await app.say("um", script("Anotado", { tool: "astro_notes", args: { action: "create", note: "Casa", text: `Obras em ${WORD}.` } }));
    await app.say("dois", `usa o Pro para pensar em ${WORD}`);
    app.close();
    browser = await PC.launch();
    const context = await browser.newContext({ ...PC.options, acceptDownloads: true });
    context.setDefaultTimeout(20_000);
    page = await context.newPage();
    await page.goto(`http://127.0.0.1:${gw.port}/astro/`);
    await page.getByRole("button", { name: "Pedir código" }).click();
    await gw.cli("pair", (await page.locator(".command").innerText()).split(" ").at(-1)!, "--yes");
    await openTalk(page);
    if (await page.getByRole("button", { name: "Lista de conversas" }).isVisible()) await page.getByRole("button", { name: "Lista de conversas" }).click();
    await page.getByRole("group", { name: "O que o ASTRO sabe" }).getByRole("button", { name: "Memória" }).click();
    await mine().waitFor();
  });
  after(async () => {
    await browser?.close();
    await gw?.stop();
    await Promise.all([model?.stop(), claude?.stop(), db?.drop()]);
  });

  test("sem o agente do PC, a cópia diz o que falta", async () => {
    await mine().getByText("Precisa do agente do ASTRO instalado no PC.").waitFor();
  });

  test("o Obsidian liga-se com um botão, e cada aparelho desliga-se sozinho", async () => {
    await mine().getByText("1 nota no cofre.").waitFor();
    await mine().getByRole("button", { name: "Ligar este aparelho" }).click();
    const link = new URL((await mine().getByRole("link", { name: "Ligar o Obsidian" }).getAttribute("href"))!);
    assert.equal(link.protocol, "obsidian:");
    assert.equal(JSON.parse(link.searchParams.get("data")!).webdav.address, "https://astro.teste.ts.net/astro/cofre");
    await mine().getByText("Computador, ligado agora mesmo, ainda sem sincronizar").waitFor();
    if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); await mine().screenshot({ path: join(SHOTS, "obsidian.png") }); await page.setViewportSize({ width: 390, height: 844 }); await mine().screenshot({ path: join(SHOTS, "obsidian-iphone.png") }); await page.setViewportSize(PC.options.viewport!); }
    await mine().getByRole("button", { name: "Desligar", exact: true }).click();
    await mine().getByRole("button", { name: "Sim, desligar" }).click();
    await mine().getByText("Computador,").waitFor({ state: "hidden" });
    assert.equal(await mine().getByRole("link", { name: "Ligar o Obsidian" }).count(), 0);
  });

  test("o cofre vê-se no gráfico, e a nota abre-se", async () => {
    const vault = join(home, "notas/cofre");
    writeFileSync(join(vault, "Compras.md"), "- leite\n");
    writeFileSync(join(vault, "Casa.md"), `Obras em ${WORD}. Ver [[Compras]]\n`);
    if (await page.getByRole("button", { name: "Lista de conversas" }).isVisible()) await page.getByRole("button", { name: "Lista de conversas" }).click();
    await page.getByRole("group", { name: "O que o ASTRO sabe" }).getByRole("button", { name: "Notas" }).click();
    await page.getByRole("heading", { name: "Notas", level: 1 }).waitFor();
    await page.getByRole("img", { name: /Gráfico com 2 notas e 1 memória/ }).waitFor();
    await page.getByRole("button", { name: "Aproximar" }).click();
    await page.getByRole("group", { name: "Memórias no gráfico" }).getByRole("button", { name: `Vive em ${WORD}` }).click();
    await page.getByRole("article", { name: "Memória" }).getByText(`Vive em ${WORD}`).waitFor();
    await page.getByRole("group", { name: "Notas do cofre" }).getByRole("button", { name: "Casa", exact: true }).click();
    const casa = page.getByRole("article", { name: "Casa" });
    await casa.getByText(WORD).waitFor();
    await casa.getByRole("link", { name: "Compras" }).click();
    await page.getByRole("article", { name: "Compras" }).getByText("leite").waitFor();
    if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); await page.locator(".panel").screenshot({ path: join(SHOTS, "cofre.png") }); }
    await page.getByRole("button", { name: "Fechar Notas" }).click();
    if (await page.getByRole("button", { name: "Lista de conversas" }).isVisible()) await page.getByRole("button", { name: "Lista de conversas" }).click();
    await page.getByRole("group", { name: "O que o ASTRO sabe" }).getByRole("button", { name: "Memória" }).click();
    await mine().waitFor();
  });

  test("exportar dá um ficheiro que se abre, com a memória, as conversas e os documentos", async () => {
    const [download] = await Promise.all([page.waitForEvent("download"), mine().getByRole("button", { name: "Exportar tudo" }).click()]);
    assert.match(download.suggestedFilename(), /^ASTRO \d{4}-\d\d-\d\d\.zip$/);
    const dir = mkdtempSync(join(tmpdir(), "astro-exp-"));
    await download.saveAs(join(dir, "tudo.zip"));
    execFileSync("python3", ["-I", "-m", "zipfile", "-e", join(dir, "tudo.zip"), dir]);
    const names = execFileSync("find", [dir, "-type", "f", "-printf", "%P\n"], { encoding: "utf8" });
    assert.match(names, /^LEIA-ME\.txt$/m);
    assert.match(readFileSync(join(dir, "Memória/Sobre você.md"), "utf8"), new RegExp(WORD));
    assert.match(readFileSync(join(dir, "Dados/facts.json"), "utf8"), new RegExp(WORD));
    assert.match(names, /^Documentos\/Carta [0-9a-f]{12}\.docx$/m);
    assert.match(readFileSync(join(dir, "Notas/Casa.md"), "utf8"), new RegExp(WORD));
    const talks = names.split("\n").filter((name) => name.startsWith("Conversas/"));
    assert.equal(talks.length, 3, names);
    assert.match(talks.map((name) => readFileSync(join(dir, name), "utf8")).join("\n"), new RegExp(`\\*\\*Você:\\*\\* Olá de ${WORD}[^]*\\*\\*ASTRO:\\*\\*`));
  });

  test("apagar tudo pede o PIN, e depois não resta nada, nem no disco", async () => {
    writeFileSync(join(home, "ficou.txt"), "");
    await mine().getByRole("button", { name: "Apagar tudo…" }).click();
    if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); await mine().scrollIntoViewIfNeeded(); await page.screenshot({ path: join(SHOTS, "os-seus-dados.png") }); }
    await mine().getByLabel("PIN novo").fill(PIN);
    await mine().getByLabel("Repita o PIN").fill(PIN);
    // Há o que apagar, também nos ficheiros do OpenClaw e do Claude Code.
    assert.ok(traces().some((file) => file.includes("/.claude/projects/")) && traces().some((file) => file.includes("/state/agents/")), traces().join("\n"));
    await mine().getByRole("button", { name: "Apagar tudo", exact: true }).click();
    await mine().getByText("Tudo apagado.").waitFor();
    // Na VM, é o systemd que corre isto e volta a abrir o serviço.
    for (let i = 0; i < 60 && await fetch(`http://127.0.0.1:${gw.port}/readyz`).then(() => true, () => false); i++) await new Promise((ok) => setTimeout(ok, 500));
    const marker = join(gw.dataDir, "apagar-conversas");
    assert.ok(existsSync(marker));
    const clean = () => execFileSync(ERASER, [marker], { env: { PATH: process.env["PATH"], HOME: home, OPENCLAW_STATE_DIR: join(home, "state") } });
    clean();
    assert.ok(!existsSync(marker));
    assert.deepEqual(traces(), []);
    assert.equal((await db.pool.query("select 1 from memory.facts")).rowCount, 0);
    clean();
    await gw.restart();
    await page.getByRole("button", { name: "Pedir código" }).waitFor({ state: "hidden" });
    const app = await pair(gw);
    const { sessions } = await app.request("sessions.list", { limit: 100, excludeSubagents: true }) as { sessions: ReadonlyArray<{ key: string }> };
    assert.deepEqual(sessions, []);
    await app.say("nova", script("Olá outra vez"));
    app.close();
  });

  test("sem o PIN certo não se apaga nada", async () => {
    const app = await pair(gw);
    assert.deepEqual((await app.request("astro.data.erase", { pin: "000000" }) as { ok: boolean }).ok, false);
    assert.ok(!existsSync(join(gw.dataDir, "apagar-conversas")));
    app.close();
  });
});
