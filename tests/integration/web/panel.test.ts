import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import type { Browser, Page } from "playwright-core";
import { createTestDatabase, type TestDatabase } from "../../../packages/memory/test/db/database.ts";
import { script, startFakeModel } from "../fake-model.ts";
import { accountsConfig, startFakeClaude } from "../claude-code.ts";
import { startFakeGoogle } from "../fake-google.ts";
import { startGateway, type Gateway } from "../gateway.ts";
import { pair as pairClient, type Paired } from "../paired.ts";
import { closeTalk, IPHONE, PC, type Screen, openTalk } from "./browser.ts";

const SHOTS = process.env["ASTRO_SHOTS"];
const PIN = "570264";

describe("memória, tarefas e estado na página", { timeout: 240_000 }, () => {
  let db: TestDatabase;
  let model: Awaited<ReturnType<typeof startFakeModel>>;
  let claude: Awaited<ReturnType<typeof startFakeClaude>>;
  let google: Awaited<ReturnType<typeof startFakeGoogle>>;
  let gw: Gateway;
  let app: Paired;
  const browsers: Browser[] = [];
  let pc: Page;
  let phone: Page;

  const open = async (screen: Screen) => {
    const browser = await screen.launch();
    browsers.push(browser);
    const context = await browser.newContext(screen.options);
    context.setDefaultTimeout(20_000);
    const page = await context.newPage();
    await page.goto(`http://127.0.0.1:${gw.port}/astro/`);
    await page.getByRole("button", { name: "Pedir código" }).click();
    await gw.cli("pair", (await page.locator(".command").innerText()).split(" ").at(-1)!, "--yes");
    await openTalk(page);
    return page;
  };
  const view = async (page: Page, name: string) => {
    if (await page.getByRole("button", { name: "Lista de conversas" }).isVisible()) await page.getByRole("button", { name: "Lista de conversas" }).click();
    await page.getByRole("group", { name: "O que o ASTRO sabe" }).getByRole("button", { name }).click();
    await page.getByRole("heading", { name, level: 1 }).waitFor();
  };
  const shot = async (page: Page, name: string) => {
    if (!SHOTS) return;
    mkdirSync(SHOTS, { recursive: true });
    await page.waitForTimeout(400);
    await page.screenshot({ path: join(SHOTS, `${name}.png`), animations: "disabled" });
  };
  const audit = () => readFileSync(join(gw.dataDir, "audit.jsonl"), "utf8");
  const facts = async () => (await db.pool.query("select content from memory.facts where superseded_at is null order by content")).rows.map((f) => f.content);
  const row = (page: Page, text: string) => page.locator(".panel .rows > li", { hasText: text });

  before(async () => {
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Lisbon", dateStyle: "short" }).format(new Date());
    [db, model, claude, google] = await Promise.all([createTestDatabase(), startFakeModel(), startFakeClaude(), startFakeGoogle({
      events: [{ id: "1", summary: "Reunião <b>com</b> o contador", start: { date: today }, end: { date: today }, creator: { self: true }, organizer: { self: true } }], mails: [],
    })]);
    // A triagem do e-mail tem os seus testes.
    await db.pool.query("insert into memory.mail_triage (day, attempts, next_at, items) select current_date + n, 1, now(), '[]' from generate_series(-1, 1) n");
    claude.plan(80, 52);
    // O dia a dia fica no modelo falso, com as ferramentas todas.
    const config = accountsConfig(model.baseUrl, "claude");
    delete config["agents"].defaults.model;
    config["agents"].defaults.models["falso/falso"] = {};
    gw = await startGateway({ plugin: true, memory: { databaseUrl: db.url, modelBaseUrl: model.baseUrl }, env: google.env, accounts: { config, env: { PATH: claude.path } } });
    app = await pairClient(gw);
    // Tudo entra pelo ASTRO, como quando a pessoa conversa com ele.
    const save = (content: string, kind: string, more = {}) => ({ tool: "astro_memory_save", args: { content, kind, origin: "user", ...more } });
    await app.say("casa", script("Prefiro reuniões de manhã", save("Prefere reuniões de manhã", "preference")));
    await app.say("casa", script("O meu carro é um Clio", save("O carro é um Renault Clio", "fact")));
    await app.say("casa", script("Estive no Porto", save("Está no Porto a trabalho", "fact", { valid_until: "2026-01-03" })));
    await app.say("casa", script("Aprende a fechar a semana", { tool: "astro_procedure_save", args: { name: "Fecho da semana", use_when: "Às sextas", steps: "1. Ver as tarefas\n2. Fazer o resumo", quality: "Cabe numa página" } }));
    await app.say("casa", script("Tenho coisas a fazer", { tool: "astro_tasks", args: { action: "add", tasks: [
      { title: "Pagar a renda", due: "2026-01-02", project: "Mudança de casa" }, { title: "Pedir orçamento", notes: "Falar com o Rui" }] } }));
    await app.say("casa", script("Quero mudar de casa até março", { tool: "astro_projects", args: { action: "save", name: "Mudança de casa", goal: "Morar na casa nova", due: "2036-03-01" } },
      { tool: "astro_projects", args: { action: "note", name: "Mudança de casa", note: "O senhorio aceitou a data." } }));
    await app.say("casa", script("Lembra-me do dentista", { tool: "astro_agenda_create", args: { kind: "reminder", content: "Ligar para o dentista", date: "2036-01-04", time: "09:00" } }));
    // Este dispositivo recusaria as autorizações que são para a página.
    app.close();
    writeFileSync(gw.healthFile, JSON.stringify({ at: Date.now() / 1000, home: false, disk: 41, memory: 62, backup: Date.now() / 1000 - 9 * 3600, problems: { voz: Date.now() / 1000 - 12 * 60 } }));
    pc = await open(PC);
  });
  after(async () => {
    app?.close();
    await Promise.all(browsers.map((b) => b.close()));
    await gw?.stop();
    await Promise.all([model?.stop(), claude?.stop(), google?.stop(), db?.drop()]);
  });

  test("a memória aparece por assuntos, com a origem, e procura-se sem acentos", async () => {
    await view(pc, "Memória");
    await row(pc, "Prefere reuniões de manhã").getByText("Dito por você").waitFor();
    await row(pc, "Está no Porto").getByText(/valeu até 3 de jan\./).waitFor();
    await row(pc, "Fecho da semana").getByText("Ver os passos").click();
    await row(pc, "Fecho da semana").getByText("2. Fazer o resumo").waitFor();
    await row(pc, "Fecho da semana").getByText("Cabe numa página").waitFor();
    const own = pc.getByRole("region", { name: "O que eu já sei fazer passo a passo" });
    await own.locator("li", { hasText: "Rever um contrato" }).getByText("Ver os passos").click();
    await own.getByText(/renovação automática/).waitFor();
    assert.equal(await own.getByRole("button").count(), 0);
    await shot(pc, "pc-memoria");
    await pc.getByLabel("Procurar na memória").fill("reunioes MANHA");
    await row(pc, "Renault Clio").waitFor({ state: "detached" });
    assert.equal(await pc.locator(".panel .rows > li").count(), 1);
    await pc.getByLabel("Procurar na memória").fill("");
  });

  test("duas memórias que se contradizem aparecem juntas, e esquecer continua a pedir o PIN", async () => {
    const clash = ["Vive em Braga", "Vive no Porto"];
    for (const content of clash) await db.pool.query("insert into memory.facts (lineage_id, kind, content, dedupe_key, source_type, confidence) values (gen_random_uuid(), 'fact', $1::text, sha256(convert_to($1::text, 'UTF8')), 'user', 1)", [content]);
    try {
      await view(pc, "Tarefas");
      await view(pc, "Memória");
      const found = pc.getByRole("region", { name: "Contradições" });
      await found.getByText("Vive em Braga").waitFor();
      await found.getByText("Vive no Porto").waitFor();
      await found.getByText("Dizem sítios diferentes para a mesma pessoa.").waitFor();
      await pc.getByRole("region", { name: "Sobre você e a sua vida" }).locator("li", { hasText: "Vive em Braga" }).getByRole("button", { name: /^Esquecer/ }).click();
      await pc.locator('input[name="pin"]').waitFor();
      await pc.getByRole("button", { name: "Cancelar" }).click();
    } finally {
      await db.pool.query("delete from memory.facts where content = any($1)", [clash]);
    }
  });

  test("o mapa junta as memórias que falam do mesmo, e o que se escolhe nele pode corrigir-se", async () => {
    const extra = ["A irmã Beatriz vive em Lyon", "Vai a Lyon na Páscoa visitar a irmã", "Trocou os pneus do Clio em outubro", "O seguro do carro renova em julho", "Tem um gato preto chamado Faísca",
      "O Faísca é seguido na clínica de São Vicente", "O gato só come ração para esterilizados", "Bebe o café sem açúcar", "Dorme mal quando bebe café à tarde", "Está a treinar para a meia maratona do Porto"];
    for (const content of extra) await db.pool.query("insert into memory.facts (lineage_id, kind, content, dedupe_key, source_type, confidence) values (gen_random_uuid(), 'fact', $1::text, sha256(convert_to($1::text, 'UTF8')), 'user', 1)", [content]);
    try {
      await row(pc, "vive em Lyon").waitFor();
      await pc.getByRole("button", { name: "Mapa", exact: true }).click();
      const map = pc.getByRole("img", { name: /Mapa com 13 memórias e \d+ assuntos em comum/ });
      await map.waitFor();
      const box = (await map.boundingBox())!;
      assert.ok(box.width > 500 && box.height > 500, JSON.stringify(box));
      await shot(pc, "pc-mapa");
      const subjects = pc.getByRole("group", { name: "Assuntos em comum" });
      await subjects.getByRole("button", { name: "Lyon" }).click();
      await row(pc, "vive em Lyon").waitFor();
      assert.equal(await pc.locator(".panel ul[aria-label='Memórias escolhidas no mapa'] > li").count(), 2);
      await row(pc, "vive em Lyon").getByRole("button", { name: /^Corrigir/ }).waitFor();
      await shot(pc, "pc-mapa-lyon");
      await map.locator(".fact", { hasText: "Dorme mal" }).locator("circle").last().click();
      await row(pc, "Dorme mal").waitFor();
      await row(pc, "Bebe o café").waitFor({ state: "detached" });
      await pc.getByLabel("Procurar na memória").fill("faisca");
      await row(pc, "clínica").waitFor();
      assert.equal(await pc.locator(".panel ul[aria-label='Memórias escolhidas no mapa'] > li").count(), 2);
      await pc.getByLabel("Procurar na memória").fill("");
      if (SHOTS) { phone ??= await open(IPHONE); await view(phone, "Memória"); await phone.getByRole("button", { name: "Mapa", exact: true }).click(); await shot(phone, "iphone-mapa"); }
      await pc.getByRole("button", { name: "Lista", exact: true }).click();
    } finally {
      await db.pool.query("delete from memory.facts where content = any($1)", [extra]);
    }
    await row(pc, "vive em Lyon").waitFor({ state: "detached", timeout: 20_000 });
  });

  test("corrigir guarda a versão nova, em nome da pessoa e sem perguntar outra vez", async () => {
    await pc.getByRole("button", { name: "Corrigir: O carro é um Renault Clio" }).click();
    await pc.getByLabel("Como é na verdade").fill("O carro é um Renault Zoe");
    await pc.getByRole("button", { name: "Guardar" }).click();
    await row(pc, "Renault Zoe").getByText("Dito por você").waitFor();
    assert.deepEqual(await facts(), ["Está no Porto a trabalho", "O carro é um Renault Zoe", "Prefere reuniões de manhã"]);
    assert.match(audit(), /"tool":"astro_memory_correct","level":1,"outcome":"confirm:page"/);
  });

  test("esquecer pede o PIN: com o errado não apaga, com o certo apaga todas as versões", async () => {
    const card = row(pc, "Renault Zoe");
    await card.getByRole("button", { name: /^Esquecer/ }).click();
    await card.getByLabel("PIN novo").fill(PIN);
    await card.getByLabel("Repita o PIN").fill(PIN);
    await card.getByRole("button", { name: "Esquecer", exact: true }).click();
    await pc.getByText("Esquecido, de vez.").waitFor();
    assert.equal((await db.pool.query("select 1 from memory.facts where content like 'O carro%'")).rowCount, 0);

    const other = row(pc, "Está no Porto");
    await other.getByRole("button", { name: /^Esquecer/ }).click();
    await other.locator('input[name="pin"]').fill("000001");
    await other.getByRole("button", { name: "Esquecer", exact: true }).click();
    await other.getByText("PIN errado. Restam 4 tentativas.").waitFor();
    await shot(pc, "pc-memoria-pin");
    assert.equal((await facts()).length, 2);
    await other.getByRole("button", { name: "Cancelar" }).click();
    assert.match(audit(), /"tool":"astro_memory_forget","level":3,"outcome":"confirm:page"/);
    assert.doesNotMatch(audit(), new RegExp(PIN));
  });

  test("as tarefas juntam-se, mudam-se, concluem-se e reabrem-se, e outro aparelho vê o mesmo", async () => {
    await view(pc, "Tarefas");
    await pc.getByRole("region", { name: "Atrasadas" }).getByText("Pagar a renda").waitFor();
    await pc.getByRole("region", { name: "Sem prazo" }).getByText("Falar com o Rui").waitFor();
    await pc.getByLabel("Nova tarefa").fill("Comprar lâmpadas");
    await pc.getByRole("button", { name: "Adicionar" }).click();
    await row(pc, "Comprar lâmpadas").waitFor();
    assert.equal(await pc.getByLabel("Nova tarefa").inputValue(), "");
    const projects = pc.getByRole("region", { name: "Projetos" });
    for (const text of ["Morar na casa nova", "0 de 1 tarefas feitas", "A seguir: Pagar a renda", "O senhorio aceitou a data."]) await projects.getByText(text).waitFor();
    await shot(pc, "pc-tarefas");
    await projects.scrollIntoViewIfNeeded();
    await shot(pc, "pc-projetos");

    await pc.getByRole("button", { name: "Editar: Pagar a renda" }).click();
    await pc.locator('.edit input[name="due"]').fill("2036-02-01");
    await pc.getByRole("button", { name: "Guardar" }).click();
    await pc.getByRole("region", { name: "Próximas" }).getByText("Pagar a renda").waitFor();

    await pc.getByLabel("Concluir: Pedir orçamento").click();
    await pc.getByLabel("Concluir: Pedir orçamento").waitFor({ state: "detached" });
    const status = async () => (await db.pool.query("select status from memory.tasks where title = 'Pedir orçamento'")).rows[0].status;
    assert.equal(await status(), "done");
    await pc.getByText("Últimas concluídas").click();
    await pc.getByRole("button", { name: "Reabrir: Pedir orçamento" }).click();
    await pc.getByLabel("Concluir: Pedir orçamento").waitFor();
    assert.equal(await status(), "open");

    phone ??= await open(IPHONE);
    await view(phone, "Tarefas");
    await row(phone, "Comprar lâmpadas").waitFor();
    await shot(phone, "iphone-tarefas");
    await phone.getByRole("button", { name: "Lista de conversas" }).click();
    await shot(phone, "iphone-lista");
    await phone.keyboard.press("Escape");
    assert.ok(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  });

  test("um trabalho longo vê-se, pausa-se, continua e para na página", async () => {
    // Já em pausa, para o Gateway não lhe pegar a meio do teste.
    await db.pool.query(`insert into memory.researches (kind, title, task, minutes, session_key, held, spent_ms, next_at, state, log) values ('work', 'Dossiê do carro elétrico', 'x', 30, 'agent:main:casa', true, 420000, now() + interval '1 day', $1, $2)`,
      [JSON.stringify({ steps: [{ agent: "pesquisa", goal: "Ver os preços de três modelos", status: "done" }, { agent: "programacao", goal: "Fazer as contas a cinco anos" }] }),
        JSON.stringify([{ at: "2026-01-04T10:00:00Z", text: "Plano com 2 etapas" }])]);
    await view(pc, "Memória");
    await view(pc, "Tarefas");
    const card = row(pc, "Dossiê do carro elétrico");
    await card.getByText("em pausa · 1 de 2 etapas · 7 de 30 min").waitFor();
    await card.getByText("Ver o que fiz").click();
    await card.getByText("Ver os preços de três modelos ✓").waitFor();
    await card.scrollIntoViewIfNeeded();
    await shot(pc, "pc-trabalho-longo");
    const held = async () => (await db.pool.query("select held from memory.researches")).rows[0].held;
    await card.getByRole("button", { name: "Continuar" }).click();
    await card.getByRole("button", { name: "Pausar" }).click();
    await card.getByRole("button", { name: "Continuar" }).waitFor();
    assert.equal(await held(), true);
    await card.getByRole("button", { name: "Parar", exact: true }).click();
    await card.getByRole("button", { name: "Sim, parar" }).click();
    await pc.getByText("Acabados").click();
    await card.getByText(/^parado · /).waitFor();
    assert.match(audit(), /"tool":"astro_long","action":"stop","level":1,"outcome":"confirm:page"/);
  });

  test("cancelar um lembrete pede um segundo toque", async () => {
    const reminder = row(pc, "Ligar para o dentista");
    await reminder.getByText("4 de jan. de 2036 às 09:00").waitFor();
    await reminder.getByRole("button", { name: "Cancelar" }).click();
    await reminder.getByRole("button", { name: "Voltar" }).click();
    await reminder.getByRole("button", { name: "Cancelar" }).click();
    await reminder.getByRole("button", { name: "Sim, cancelar" }).click();
    await reminder.waitFor({ state: "detached" });
    assert.equal((await db.pool.query("select 1 from memory.agenda where next_at is not null")).rowCount, 0);
  });

  test("o estado diz o que avariou e como está o servidor, e sem casa di-lo", async () => {
    await db.pool.query("insert into memory.diary (kind, what) values ('notice', 'Vai chover às 15h.')");
    await view(phone, "Estado");
    await phone.getByText("Há um problema").waitFor();
    await phone.getByText("A voz não responde, por isso só funciono por texto.").waitFor();
    await phone.getByText("há 12 minutos").waitFor();
    await phone.getByText("41%").waitFor();
    await phone.getByText("há 9 horas").waitFor();
    await phone.getByRole("region", { name: "O que eu fiz" }).getByText("Avisei: Vai chover às 15h.").waitFor();
    await shot(phone, "iphone-estado");
    // Sem ninguém ter usado o Claude, não se gasta uma leitura do plano.
    await phone.getByText("Ainda não vi quanto do plano está usado.").waitFor();
    assert.equal(claude.readings(), 0);
    const talk = await pairClient(gw);
    await talk.say("casa", "Usa o Pro");
    talk.close();
    for (const end = Date.now() + 20_000; !gw.log().includes("5 horas 80%"); await new Promise((ok) => setTimeout(ok, 200))) assert.ok(Date.now() < end, "não leu o plano");
    await view(phone, "Memória");
    await view(phone, "Estado");
    const pro = phone.getByRole("region", { name: "Claude Pro" });
    await pro.getByText("80%").waitFor();
    await pro.getByText(/em pausa para sobrar Claude Pro para você, e continua daqui a/).waitFor();
    await pro.scrollIntoViewIfNeeded();
    await shot(phone, "iphone-estado-claude");
    await view(phone, "Dispositivos");
    await phone.getByText("A casa ainda não está ligada ao ASTRO.").waitFor();
  });

  test("um pedido de autorização aparece também com uma vista aberta, e o que se escrevia não se perde", async () => {
    await pc.getByRole("button", { name: "Fechar Tarefas" }).click();
    await pc.getByLabel("Mensagem", { exact: true }).fill("a meio de escrever");
    await view(pc, "Memória");
    const { rows: [fact] } = await db.pool.query("select id from memory.facts where content like 'Prefere%'");
    await pc.keyboard.press("Escape");
    assert.equal(await pc.getByLabel("Mensagem", { exact: true }).inputValue(), "a meio de escrever");
    await pc.getByLabel("Mensagem", { exact: true }).fill(script("Esqueça isto", { tool: "astro_memory_forget", args: { id: fact.id, content: "Prefere reuniões de manhã" } }));
    await pc.getByRole("button", { name: "Enviar", exact: true }).click();
    await view(pc, "Estado");
    const card = pc.getByRole("alertdialog");
    await card.waitFor();
    assert.equal(await card.count(), 1);
    await card.getByRole("button", { name: "Recusar" }).click();
    await card.waitFor({ state: "detached" });
  });

  test("a agenda, as tarefas e os avisos estão ao lado da conversa no PC, e em “Hoje” no iPhone", async () => {
    await pc.getByRole("button", { name: "Fechar Estado" }).click();
    const card = (page: Page, name: string) => page.locator(".widget").and(page.getByRole("region", { name, exact: true }));
    assert.equal(await pc.getByRole("button", { name: "Hoje", exact: true }).count(), 0, "com os quadros à vista, a vista seria a mesma coisa");
    // Um título pode ser de outra pessoa: aparece tal e qual, sem virar página.
    await card(pc, "Agenda").getByText("Reunião <b>com</b> o contador").waitFor();
    await card(pc, "Agenda").getByText("hoje, o dia todo").waitFor();
    await card(pc, "Avisos").getByText("Vai chover às 15h.").waitFor();
    await card(pc, "Avisos").getByText("A voz não responde").waitFor();
    await pc.locator(".ear .state", { hasText: "Escuta desligada" }).waitFor();
    await shot(pc, "pc-hoje");

    await card(pc, "Tarefas").getByLabel("Concluir: Comprar lâmpadas").click();
    await card(pc, "Tarefas").getByLabel("Concluir: Comprar lâmpadas").waitFor({ state: "detached" });
    assert.equal((await db.pool.query("select status from memory.tasks where title = 'Comprar lâmpadas'")).rows[0].status, "done");
    assert.match(audit(), /"tool":"astro_tasks","action":"update","level":1,"outcome":"confirm:page"/);

    await card(pc, "Tarefas").getByRole("button", { name: "Ver tudo: Tarefas" }).click();
    await pc.getByRole("heading", { name: "Tarefas", level: 1 }).waitFor();
    assert.equal(await card(pc, "Tarefas").count(), 0, "a lista completa não se repete ao lado");
    await card(pc, "Avisos").getByRole("button", { name: "Ver estado: Avisos" }).click();
    await pc.getByRole("heading", { name: "Estado", level: 1 }).waitFor();

    await view(phone, "Hoje");
    for (const name of ["Agenda", "Tarefas", "Avisos"]) await card(phone, name).waitFor();
    await card(phone, "Agenda").getByText("Reunião <b>com</b> o contador").waitFor();
    await shot(phone, "iphone-hoje");
    assert.ok(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    const sizes = await phone.locator(".widget button, .widget .tick").evaluateAll((all) => all.map((one) => one.getBoundingClientRect().height));
    assert.ok(sizes.every((height) => height >= 44), `cabe um dedo: ${sizes.join(", ")}`);

    // Ao alargar a janela, os quadros passam para o lado e a conversa volta.
    await phone.setViewportSize({ width: 1280, height: 800 });
    await phone.locator(".widgets .widget").first().waitFor();
    assert.equal(await phone.locator(".panel").count(), 0);
    await phone.setViewportSize({ width: 390, height: 844 });
    await phone.getByRole("heading", { name: "Hoje", level: 1 }).waitFor();
  });

  test("um temporizador vê-se a contar no ecrã principal, e cancela-se ali com um segundo toque", async () => {
    await pc.getByRole("button", { name: "Fechar Estado" }).click();
    await closeTalk(pc);
    const ask = async (what: string, in_minutes: number) => {
      const from = await pairClient(gw);
      try { await from.say("casa", script(`Temporizador: ${what}`, { tool: "astro_agenda_create", args: { kind: "reminder", content: what, in_minutes } })); } finally { from.close(); }
    };
    await ask("Tirar a massa do fogo", 10);
    await ask("Virar o frango que está no forno há muito tempo", 45);
    const timer = (what: string) => pc.locator(".timers li", { hasText: what });
    await timer("Tirar a massa").getByText(/^(?:9:\d\d|10:00)$/).waitFor();
    const before = await timer("Tirar a massa").getByRole("timer").innerText();
    await pc.waitForTimeout(2100);
    assert.notEqual(await timer("Tirar a massa").getByRole("timer").innerText(), before);
    // O dentista é só em 2036.
    assert.equal(await pc.locator(".timers li").count(), 2);
    await shot(pc, "pc-temporizadores");
    const small = await open(IPHONE);
    await closeTalk(small);
    await small.locator(".timers li").nth(1).waitFor();
    // Nada fica por cima do botão das conversas nem sai do ecrã.
    const button = (await small.getByRole("button", { name: "Conversas", exact: true }).boundingBox())!;
    for (const one of await small.locator(".timers li").all()) {
      const box = (await one.boundingBox())!;
      assert.ok(box.x >= 0 && box.x + box.width <= small.viewportSize()!.width);
      assert.ok(box.y >= button.y + button.height || box.x >= button.x + button.width);
    }
    await shot(small, "iphone-temporizadores");
    await small.context().close();

    await pc.getByRole("button", { name: "Cancelar: Tirar a massa do fogo" }).click();
    await pc.locator(".timers").getByRole("button", { name: "Não" }).click();
    await timer("Tirar a massa").waitFor();
    await pc.getByRole("button", { name: "Cancelar: Tirar a massa do fogo" }).click();
    await pc.locator(".timers").getByRole("button", { name: "Sim" }).click();
    await timer("Tirar a massa").waitFor({ state: "detached" });
    await timer("Virar o frango").waitFor();
  });

  test("a página só faz o que os botões fazem, parado não faz nada, e um acesso limitado nem lê", async () => {
    app = await pairClient(gw);
    const act = (tool: string, args: object) => app.request("astro.act", { tool, args }) as Promise<{ ok: boolean; reason?: string }>;
    for (const [tool, args] of [["astro_mail_send", { to: ["a@example.com"] }], ["astro_tasks", { action: "list" }], ["astro_home_routine", { action: "save" }], ["constructor", {}]] as const) {
      assert.equal((await act(tool, args)).ok, false, tool);
    }
    assert.doesNotMatch(audit(), /astro_mail_send/);
    const { rows: [fact] } = await db.pool.query("select id, content from memory.facts where superseded_at is null limit 1");
    assert.equal((await act("astro_memory_forget", fact)).reason, "wrong");
    await app.request("astro.safety.stop", {});
    assert.equal((await act("astro_tasks", { action: "add", tasks: [{ title: "Não devia" }] })).reason, "stopped");
    assert.equal((await db.pool.query("select 1 from memory.tasks where title = 'Não devia'")).rowCount, 0);
    const guest = await pairClient(gw, { limited: true });
    try {
      for (const method of ["astro.act", "astro.memory.list", "astro.talks.list", "astro.tasks.list", "astro.long.list", "astro.agenda.list", "astro.agenda.calendar", "astro.home.get", "astro.home.camera", "astro.status.get", "astro.diary.get", "astro.pc.copy.set", "astro.data.export", "astro.data.erase"]) await assert.rejects(guest.request(method, {}), /scope|admin/, method);
    } finally {
      guest.close();
    }
  });
});
