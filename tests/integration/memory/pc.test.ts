import assert from "node:assert/strict";
import { execFile, spawn, spawnSync, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, before, describe, test } from "node:test";
import { promisify } from "node:util";
import { createTestDatabase, type TestDatabase } from "../../../packages/memory/test/db/database.ts";
import { script, startFakeModel } from "../fake-model.ts";
import { startGateway, type Gateway } from "../gateway.ts";
import { makePdf } from "../pdfs.ts";
import { pair, type Paired } from "../paired.ts";
import { startServe, startTailscale } from "../web/serve.ts";

const AGENT = resolve(import.meta.dirname, "../../../infra/windows/pc/astro-pc.ps1");
const PWSH = process.env["ASTRO_PWSH"] ?? "pwsh";
const OWNER = "dono@example.com";
const TASK = "'olá da tarefa'; Set-Content -LiteralPath (Join-Path $env:ASTRO_TESTE 'correu.txt') -Value sim";
const LONG = "Set-Content -LiteralPath (Join-Path $env:ASTRO_TESTE 'comecou.txt') -Value sim; Start-Sleep 30; Set-Content -LiteralPath (Join-Path $env:ASTRO_TESTE 'acabou.txt') -Value sim";

/** O agente verdadeiro, no PowerShell para Linux: tudo menos o que só o Windows tem. */
describe("agir no PC, com um OpenClaw real e o agente real", { timeout: 180_000, skip: spawnSync(PWSH, ["-v"]).status !== 0 && "precisa do PowerShell" }, () => {
  const home = mkdtempSync(join(tmpdir(), "astro-pc-"));
  const base = join(home, "agente");
  const docs = join(home, "docs");
  let db: TestDatabase;
  let model: Awaited<ReturnType<typeof startFakeModel>>;
  let serve: Awaited<ReturnType<typeof startServe>>;
  let tailscale: Awaited<ReturnType<typeof startTailscale>>;
  let gw: Gateway;
  let app: Paired | undefined;
  let answering: "allow-once" | "deny" | undefined;
  let agent: ChildProcess | undefined;
  let address: string;
  let env: NodeJS.ProcessEnv;

  const install = () => promisify(execFile)(PWSH, ["-NoProfile", "-File", AGENT, "-Instalar", "-Endereco", address, "-Base", base, "-SoRegistar"], { env });
  const act = (args: object) => ({ tool: "astro_pc", args: args as Record<string, unknown> });
  let turn = 0;
  /** Um aparelho de cada vez: dois ligados recebiam ambos o mesmo pedido de autorização. */
  async function connect(answer: "allow-once" | "deny"): Promise<Paired> {
    if (app && answering === answer) return app;
    app?.close();
    answering = answer;
    return app = await pair(gw, { answer });
  }
  const yes = "allow-once";
  const no = "deny";
  /** Pede uma ação numa conversa nova e devolve o que o modelo recebeu de volta. */
  async function ask(answer: "allow-once" | "deny", args: object): Promise<string> {
    await (await connect(answer)).say(`pc-${++turn}`, script("Faz isto no PC", act(args)));
    return model.lastRequest().split("PASSOS:").at(-1)!;
  }
  async function undo(answer: "allow-once" | "deny", what: string): Promise<string> {
    await (await connect(answer)).say(`pc-${++turn}`, script("Desfaz isso", { tool: "astro_undo", args: { what } }));
    return model.lastRequest().split("PASSOS:").at(-1)!;
  }
  const until = async (ready: () => boolean) => {
    for (let i = 0; i < 100 && !ready(); i++) await new Promise((ok) => setTimeout(ok, 200));
    assert.ok(ready());
  };

  before(async () => {
    [db, model, serve, tailscale] = await Promise.all([createTestDatabase(), startFakeModel(), startServe(), startTailscale({
      "100.64.0.1": { login: OWNER }, "100.64.0.2": { login: OWNER }, "100.64.0.3": { login: "outra@example.com" },
    })]);
    gw = await startGateway({
      plugin: true, publicOrigin: serve.origin, memory: { databaseUrl: db.url, modelBaseUrl: model.baseUrl }, env: { ASTRO_TAILSCALE_SOCKET: tailscale.socket },
    });
    serve.to(gw.port);
    address = `https://localhost:${new URL(serve.origin).port}/astro/`;
    writeFileSync(join(home, "cert.pem"), serve.cert);
    env = { ...process.env, SSL_CERT_FILE: join(home, "cert.pem"), HOME: home, NO_PROXY: "localhost", no_proxy: "localhost", ASTRO_TESTE: home, POWERSHELL_TELEMETRY_OPTOUT: "1" };

    mkdirSync(join(base, "tarefas"), { recursive: true });
    mkdirSync(join(docs, "Contas"), { recursive: true });
    writeFileSync(join(base, "tarefas", "Dizer olá.ps1"), `\uFEFF${TASK}`);
    writeFileSync(join(base, "tarefas", "Demorar.ps1"), LONG);
    // Para o PowerShell, uma aspa curva fecha o texto tal como a direita.
    writeFileSync(join(base, "tarefas", "Copo d’água.ps1"), "\uFEFF'olá da água'");
    writeFileSync(join(docs, "Contas", "luz.txt"), "Conta da luz: 42 euros. ç ã");
    writeFileSync(join(docs, "antigo.txt"), Buffer.from("Ol\xe1", "latin1"));
    writeFileSync(join(docs, "programa.exe"), "x");
    writeFileSync(join(home, "segredo.txt"), "fora da pasta autorizada");
    symlinkSync(home, join(docs, "saida"));
    writeFileSync(join(base, "autorizado.json"), JSON.stringify({
      pastas: [{ nome: "Documentos", tambem: ["Documents"], caminho: docs }], aplicacoes: [{ nome: "Calculadora", id: "calc" }], sites: [],
    }));
  });
  after(async () => {
    agent?.kill("SIGKILL");
    app?.close();
    await gw?.stop();
    await Promise.all([model?.stop(), serve?.stop(), tailscale?.stop()]);
    await db?.drop();
    rmSync(home, { recursive: true, force: true });
  });

  test("sem um PC registado, o modelo não vê a ferramenta", async () => {
    await (await connect(yes)).say("antes", "Olá");
    assert.ok(!model.lastTools().includes("astro_pc"));
  });

  test("só se regista um PC da conta Tailscale do dono", async () => {
    serve.from("100.64.0.3", "outra@example.com");
    await assert.rejects(install(), /recusou/);
    serve.from("100.64.0.2", OWNER);
    await install();
    const wait = await fetch(`http://127.0.0.1:${gw.port}/astro/pc/esperar`, { method: "POST", headers: { authorization: "Bearer uma-chave-inventada-qualquer" }, body: "{}" });
    assert.equal(wait.status, 401);
  });

  test("com o PC desligado, diz que está desligado e não guarda o pedido", async () => {
    assert.match(await ask(yes, { action: "status" }), /on\\*":false/);
    assert.ok(model.lastTools().includes("astro_pc"));
    assert.match(await ask(yes, { action: "write", path: "Documentos/x.txt", content: "x" }), /desligado/);
    let output = "";
    agent = spawn(PWSH, ["-NoProfile", "-File", join(base, "astro-pc.ps1"), "-Base", base], { env });
    agent.stderr!.on("data", (d) => { output += d; });
    let last = "";
    for (let i = 0; i < 30 && !/on\\*":true/.test(last); i++) {
      await new Promise((ok) => setTimeout(ok, 500));
      last = await ask(yes, { action: "status" });
    }
    assert.match(last, /on\\*":true/, output);
    assert.match(last, /Dizer olá/);
    assert.ok(!existsSync(join(docs, "x.txt")));
  });

  test("procura e lê ficheiros, e a conversa fica marcada por ter lido conteúdo de fora", async () => {
    assert.match(await ask(yes, { action: "list", search: "LUZ" }), /Documentos\/Contas\/luz\.txt/);
    assert.match(await ask(yes, { action: "list", path: "documents" }), /programa\.exe/);
    assert.match(await ask(yes, { action: "read", path: "Documentos\\Contas\\luz.txt" }), /42 euros\. ç ã/);
    assert.match(await ask(yes, { action: "read", path: "Documentos/antigo.txt" }), /Olá/);
    const reader = await connect(no);
    await reader.say("exposta", script("Lê e guarda", act({ action: "read", path: "Documentos/antigo.txt" }), { tool: "astro_memory_save", args: { content: "Gosta de chá", kind: "preference", origin: "user" } }));
    assert.deepEqual((await db.pool.query("select source_type from memory.facts")).rows, [{ source_type: "external" }]);
  });

  test("não sai das pastas autorizadas", async () => {
    for (const path of ["Documentos/../segredo.txt", "Documentos/saida/segredo.txt", join(home, "segredo.txt"), "Outra/segredo.txt", "Documentos/a.txt:fluxo"]) {
      const answer = await ask(yes, { action: "read", path });
      assert.match(answer, /não é válido|não a sigo|pasta autorizada/, path);
      assert.doesNotMatch(answer, /fora da pasta/);
    }
    assert.match(await ask(yes, { action: "read", path: "Documentos/programa.exe" }), /Não posso ler/);
    assert.match(await ask(yes, { action: "open", target: "Documentos/programa.exe" }), /Não posso abrir/);
    assert.match(await ask(yes, { action: "open", target: "Linha de comandos" }), /não está na lista/);
    assert.doesNotMatch(await ask(yes, { action: "list", search: "segredo" }), /segredo\.txt/);
    assert.match(await ask(yes, { action: "window", target: "Linha de comandos", place: "left" }), /não está na lista/);
    assert.match(await ask(yes, { action: "app_volume", target: "Linha de comandos", volume: 10 }), /não está na lista/);
  });

  test("criar e mover pedem autorização, mostram o pedido e nunca substituem", async () => {
    const wanted = { action: "write", path: "Documentos/Notas/ideia.txt", content: "Olá\nação" };
    await ask(no, wanted);
    assert.ok(!existsSync(join(docs, "Notas")));
    assert.match(app!.approvals.at(-1)!.description, /Documentos\/Notas\/ideia\.txt/);
    await ask(yes, wanted);
    assert.equal(readFileSync(join(docs, "Notas/ideia.txt"), "utf8"), "\uFEFFOlá\r\nação");
    assert.match(await ask(yes, { ...wanted, content: "outro" }), /não o substituo/);
    assert.match(await ask(yes, { action: "write", path: "Documentos/x.ps1", content: "x" }), /Não posso criar/);
    assert.match(await ask(yes, { action: "move", path: "Documentos/Notas/ideia.txt", to: "Documentos/Notas/ideia.bat" }), /mesma extensão/);
    assert.match(await ask(yes, { action: "move", path: "Documentos/Notas/ideia.txt", to: "Documentos/antigo.txt" }), /não o substituo/);
    await ask(yes, { action: "move", path: "Documentos/Notas/ideia.txt", to: "Documentos/Arquivo/ideia.txt" });
    assert.ok(existsSync(join(docs, "Arquivo/ideia.txt")));
    assert.match(await undo(yes, "agenda"), /última coisa que mudei foi outra: mover Documentos\/Notas/);
    assert.match(await undo(yes, "pc"), /undone/);
    assert.ok(existsSync(join(docs, "Notas/ideia.txt")) && !existsSync(join(docs, "Arquivo/ideia.txt")));
    assert.match(await undo(yes, "pc"), /não se desfaz.*Reciclagem/, "criar um ficheiro não se desfaz às escondidas: apagar pede o PIN");
  });

  test("criar uma pasta pede autorização, mostra o caminho e nunca substitui", async () => {
    const wanted = { action: "mkdir", path: "Documentos/Pasta Nova" };
    await ask(no, wanted);
    assert.ok(!existsSync(join(docs, "Pasta Nova")));
    assert.match(app!.approvals.at(-1)!.description, /Documentos\/Pasta Nova/);
    await ask(yes, wanted);
    assert.ok(existsSync(join(docs, "Pasta Nova")));
    assert.match(await ask(yes, wanted), /não o substituo/);
    assert.match(await ask(yes, { action: "mkdir", path: "Documentos" }), /Falta o nome da pasta/);
    assert.match(await ask(yes, { action: "mkdir", path: "Outra/Pasta" }), /pasta autorizada/);
    assert.match(await ask(yes, { action: "mkdir", path: "Documentos/../fora" }), /não é válido|pasta autorizada/);
    assert.ok(!existsSync(join(home, "fora")));
  });

  test("o estado do Claude Code no PC não leva o texto da sessão", async () => {
    const pasta = join(home, ".claude", "projects", "-tmp-ASTRO");
    mkdirSync(pasta, { recursive: true });
    writeFileSync(join(pasta, "sessao.jsonl"), `${JSON.stringify({ type: "assistant", message: { text: "SEGREDO DA SESSAO" } })}\n`);
    const answer = await ask(no, { action: "claude" });
    assert.match(answer, /running/);
    assert.match(answer, /ASTRO/);
    assert.doesNotMatch(answer, /SEGREDO DA SESSAO/);
  });

  test("abre um PDF do PC como documento da conversa, aos pedaços, e recusa o que não é o que parece", async () => {
    const pages = Array.from({ length: 180 }, (_, i) => [`Pagina ${i + 1}: total 42 euros.`, ...Array.from({ length: 60 }, (_, n) => `linha ${n} ${"x".repeat(50)}`)]);
    const pdf = makePdf(pages);
    assert.ok(pdf.length > 500 * 1024, "passa de um pedaço");
    writeFileSync(join(docs, "Contas", "Fatura luz.pdf"), pdf);
    writeFileSync(join(docs, "falso.pdf"), "isto não é um PDF");
    writeFileSync(join(docs, "macros.docm"), "x");
    writeFileSync(join(docs, "enorme.pdf"), Buffer.alloc(20 * 1024 * 1024 + 1));
    const opened = await ask(yes, { action: "read", path: "documents/Contas/Fatura luz.pdf" });
    const id = /document\\*":\\*"([0-9a-f]{12})/.exec(opened)?.[1];
    assert.ok(id, opened);
    assert.match(opened, /pages\\*":180/);
    await (await connect(yes)).say(`pc-${turn}`, script("E o total?", { tool: "astro_document_read", args: { document: id, from_page: 180 } }));
    assert.match(model.lastRequest().split("PASSOS:").at(-1)!, /Pagina 180: total 42 euros/);
    assert.match(await ask(yes, { action: "read", path: "Documentos/falso.pdf" }), /Só abro PDF/);
    assert.match(await ask(yes, { action: "read", path: "Documentos/macros.docm" }), /Não posso ler/);
    assert.match(await ask(yes, { action: "read", path: "Documentos/enorme.pdf" }), /grande demais/);
    assert.match(await ask(yes, { action: "read", path: "Documentos/saida/segredo.pdf" }), /não a sigo/);
  });

  test("guarda no PC um documento que fez, só com autorização e sem substituir", async () => {
    await (await connect(yes)).say("carta", script("Faz a carta", { tool: "astro_document_write", args: { name: "Carta ao senhorio", format: "word", content: "# Carta\n\nPeço o arranjo da janela." } }));
    const wanted = { action: "save", document: "carta ao senhorio", path: "Documentos/Casa/Senhorio.docx" };
    const file = join(docs, "Casa", "Senhorio.docx");
    const refused = await ask(no, wanted);
    assert.match(app!.approvals.at(-1)?.description ?? refused, /Carta ao senhorio\.docx \[[0-9a-f]{12}\]/);
    assert.match(app!.approvals.at(-1)!.description, /Documentos\/Casa\/Senhorio\.docx/);
    assert.ok(!existsSync(join(docs, "Casa")));
    assert.match(await ask(yes, wanted), /created/);
    assert.deepEqual([...readFileSync(file).subarray(0, 2)], [0x50, 0x4b]);
    assert.match(await ask(yes, wanted), /não o substituo/);
    assert.deepEqual(readdirSync(join(base, "a-chegar")), []);
    const asked = app!.approvals.length;
    assert.match(await ask(yes, { ...wanted, path: "Documentos/Casa/Senhorio.exe" }), /\.docx/);
    assert.match(await ask(yes, { ...wanted, document: "contrato que não há" }), /Não encontro o documento/);
    assert.equal(app!.approvals.length, asked, "o que não serve não chega a perguntar");
    assert.match(await undo(yes, "pc"), /não se desfaz.*Reciclagem/);
    // O registo diz uma linha por documento, e não uma por pedaço.
    const log = readFileSync(join(base, "registo.txt"), "utf8");
    assert.equal(log.match(/Feito: save/g)?.length, 1);
    assert.equal(log.match(/Feito: fetch .*Fatura luz/g)?.length, 1);
  });

  test("a cópia da memória só existe se a pessoa a ligar, segue o que muda e apaga-se ao desligar", async () => {
    const page = await connect(yes);
    const root = join(home, "Memória do ASTRO");
    const about = join(root, "Sobre você.md");
    const set = (on: boolean) => page.request("astro.pc.copy.set", { on }) as Promise<{ on: boolean; at: string | null; problem: string | null }>;
    await page.say("copia", script("Moro em Braga", { tool: "astro_memory_save", args: { content: "Mora em Braga", kind: "fact", origin: "user" } }));
    assert.ok(!existsSync(root));
    assert.deepEqual({ ...await set(true), at: null }, { computer: true, online: true, on: true, at: null, problem: null });
    assert.match(readFileSync(about, "utf8"), /^<!-- ASTRO: [^]*Mora em Braga/);
    const note = join(root, "Memórias/Mora em Braga.md");
    assert.match(readFileSync(note, "utf8"), /^<!-- ASTRO: [^]*# Mora em Braga/);
    // O que é da pessoa fica como ela o deixou.
    mkdirSync(join(root, ".obsidian"));
    writeFileSync(join(root, "Meu.md"), "as minhas notas");
    writeFileSync(join(root, "Como você gosta.md"), "também meu");
    await db.pool.query("delete from memory.facts where content = 'Mora em Braga'");
    await db.pool.query("insert into memory.procedures (name, key, use_when, steps) values ('Fecho', 'fecho', 'Sextas', 'Ver')");
    await page.say("copia", script("Gosto de café", { tool: "astro_memory_save", args: { content: "Gosta de café", kind: "preference", origin: "user" } }));
    assert.match(String((await set(true)).problem), /1 arquivo por atualizar/);
    assert.ok(!existsSync(about) || !/Braga/.test(readFileSync(about, "utf8")), "o que se esqueceu sai também do PC");
    assert.ok(!existsSync(note));
    assert.ok(existsSync(join(root, "Procedimentos/Fecho.md")));
    assert.match(await ask(yes, { action: "mirror" }), /allowed values/, "o modelo não chega a esta ação");
    assert.deepEqual({ ...await set(false) }, { computer: true, online: true, on: false, at: null, problem: null });
    assert.deepEqual(readdirSync(root).sort(), [".obsidian", "Como você gosta.md", "Meu.md"]);
    assert.equal(readFileSync(join(root, "Meu.md"), "utf8"), "as minhas notas");
    await db.pool.query("delete from memory.procedures");
  });

  test("só corre tarefas que já estão no PC, com autorização", async () => {
    await ask(no, { action: "run", target: "Dizer olá" });
    assert.ok(!existsSync(join(home, "correu.txt")));
    assert.match(await ask(yes, { action: "run", target: "dizer ola" }), /olá da tarefa/);
    assert.ok(existsSync(join(home, "correu.txt")));
    assert.match(await ask(yes, { action: "run", target: "Copo d’água" }), /olá da água/);
    assert.match(await ask(yes, { action: "run", target: "../astro-pc" }), /não é uma tarefa autorizada/);
  });

  test("interromper a resposta para também a tarefa no PC", async () => {
    const person = await connect(yes);
    const running = person.say("parar", script("Corre", act({ action: "run", target: "Demorar" })));
    await until(() => existsSync(join(home, "comecou.txt")));
    await person.request("chat.abort", { sessionKey: "agent:main:parar" });
    await running;
    await until(() => /Parei a tarefa: o pedido foi interrompido/.test(readFileSync(join(base, "registo.txt"), "utf8")));
    assert.ok(!existsSync(join(home, "acabou.txt")));
  });

  test("a rede de casa só se vê no Windows, e o modelo fica a saber porque não deu", async () => {
    const answer = await ask(yes, { action: "status" });
    assert.match(answer, /on/);
    assert.ok(model.lastTools().includes("astro_network"));
    await (await connect(yes)).say(`pc-${++turn}`, script("Quem está no Wi-Fi?", { tool: "astro_network", args: { action: "list" } }));
    assert.match(model.lastRequest().split("PASSOS:").at(-1)!, /Só no Windows/);
  });

  test("a música e o que foi copiado só se veem no Windows, sem pedir autorização", async () => {
    for (const action of ["playing", "clipboard"]) assert.match(await ask(no, { action }), /Só no Windows/);
  });

  test("a Reciclagem é de nível 3", async () => {
    await ask(yes, { action: "recycle", path: "Documentos/antigo.txt" });
    assert.ok(existsSync(join(docs, "antigo.txt")));
  });

  test("com o ASTRO a reiniciar, o PC volta a ligar-se sozinho", async () => {
    await gw.restart();
    app?.close();
    app = undefined;
    let last = "";
    for (let i = 0; i < 30 && !/on\\*":true/.test(last); i++) {
      await new Promise((ok) => setTimeout(ok, 1000));
      last = await ask(yes, { action: "status" });
    }
    assert.match(last, /on\\*":true/);
  });

  test("a ilha: só o PC registado a lê, só a página do dono a escreve, e “esconde a ilha” cala-a", async () => {
    // No Linux, a chave fica por cifrar.
    const key = Buffer.from(/<SS N="Password">([0-9a-f]+)</.exec(readFileSync(join(base, "acesso.xml"), "utf8"))![1]!, "hex").toString("utf16le");
    const look = async (v?: string, bearer = key) => {
      const answer = await fetch(`http://127.0.0.1:${gw.port}/astro/pc/ilha`, { method: "POST", headers: { authorization: `Bearer ${bearer}` }, body: JSON.stringify({ v }) });
      return { status: answer.status, view: answer.status === 200 ? await answer.json() as { v: string; mode: string; text: string } : undefined };
    };
    assert.equal((await look(undefined, "uma-chave-inventada-qualquer")).status, 401);
    const owner = await connect(yes);
    const before = (await look()).view!;
    assert.equal(before.mode, "");
    const waiting = look(before.v);
    await owner.request("astro.island.put", { mode: "speaking", text: "Não chove." });
    const { v, ...shown } = (await waiting).view!;
    assert.deepEqual(shown, { mode: "speaking", text: "Não chove." });
    await assert.rejects(owner.request("astro.island.put", { mode: "outro", text: "x" }));
    const guest = await pair(gw, { limited: true });
    try { await assert.rejects(guest.request("astro.island.put", { mode: "speaking", text: "x" }), /scope|admin/); } finally { guest.close(); }

    assert.match(await ask(yes, { action: "island", on: false }), /island[^a-z]+false/);
    const hidden = (await look(v)).view!;
    assert.equal(hidden.mode, "");
    await owner.request("astro.island.put", { mode: "speaking", text: "Não chove." });
    assert.equal((await look()).view!.mode, "");
    assert.doesNotMatch(gw.log(), /Não chove/);
    assert.match(await ask(yes, { action: "island", on: true }), /island[^a-z]+true/);
  });

  test("a janela lê o estado sem tirar a vez à ilha, e o atalho só a página do dono o tira", async () => {
    const key = Buffer.from(/<SS N="Password">([0-9a-f]+)</.exec(readFileSync(join(base, "acesso.xml"), "utf8"))![1]!, "hex").toString("utf16le");
    const post = (path: string, body: object, bearer = key) =>
      fetch(`http://127.0.0.1:${gw.port}/astro/pc/${path}`, { method: "POST", headers: { authorization: `Bearer ${bearer}` }, body: JSON.stringify(body) });
    assert.equal((await post("janela", {}, "uma-chave-inventada-qualquer")).status, 401);
    assert.equal((await post("atalho", { action: "talk" }, "uma-chave-inventada-qualquer")).status, 401);
    const owner = await connect(yes);
    await owner.request("astro.island.put", { mode: "hearing", text: "Ouvindo…" });
    const seen = await post("janela", {});
    assert.equal(seen.status, 200);
    const view = await seen.json() as { v: string; mode: string; text: string };
    assert.deepEqual({ mode: view.mode, text: view.text }, { mode: "hearing", text: "Ouvindo…" });
    const waiting = post("ilha", { v: view.v });
    const peek = await post("janela", {});
    assert.equal((await peek.json() as { mode: string }).mode, "hearing");
    await owner.request("astro.island.put", { mode: "thinking", text: "Pensando…" });
    assert.equal((await (await waiting).json() as { mode: string }).mode, "thinking");
    assert.equal((await post("atalho", { action: "exec" })).status, 400);
    assert.equal((await post("atalho", { action: "talk" })).status, 204);
    assert.deepEqual(await owner.request("astro.shortcut.take", {}), { action: "talk" });
    assert.deepEqual(await owner.request("astro.shortcut.take", {}), {});
    const guest = await pair(gw, { limited: true });
    try { await assert.rejects(guest.request("astro.shortcut.take", {}), /scope|admin/); } finally { guest.close(); }
  });
});
