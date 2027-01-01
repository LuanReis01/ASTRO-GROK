import assert from "node:assert/strict";
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, before, describe, test } from "node:test";
import { offerDocuments, type Documents, type Kept } from "../../packages/openclaw-documents/src/bridge.ts";
import { fetchDocument, PIECE, saveDocument } from "../../packages/openclaw-pc/src/files.ts";
import { Hub, type Answer } from "../../packages/openclaw-pc/src/hub.ts";
import { Island } from "../../packages/openclaw-pc/src/island.ts";
import { look, Network } from "../../packages/openclaw-pc/src/network.ts";

const AGENT = resolve(import.meta.dirname, "../../infra/windows/pc/astro-pc.ps1");
const TIDY = resolve(import.meta.dirname, "../../infra/windows/pc/tarefas/Arrumar Transferências.ps1");
const powershell = (...args: string[]) =>
  execFileSync("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", ...args], { encoding: "utf8", stdio: "pipe" });

/** O que só o Windows tem. O resto do agente está em tests/integration/memory/pc.test.ts. Não bloqueia, não suspende e não desliga. */
describe("o agente do PC no Windows PowerShell 5.1", { skip: process.platform !== "win32", timeout: 120_000 }, () => {
  const home = mkdtempSync(join(tmpdir(), "astro pc "));
  const base = join(home, "agente");
  const docs = join(home, "docs");
  const hub = new Hub(join(home, "hub", "computador.json"), 2000);
  const key = hub.register("teste");
  const island = new Island(join(home, "hub", "ilha.json"), 2000);
  /** As versões da ilha que o agente diz que já mostrou. */
  const seen: string[] = [];
  const server = createServer(async (req, res) => {
    let raw = "";
    for await (const part of req.setEncoding("utf8")) raw += part;
    const { answer, leaving, id, v } = JSON.parse(raw) as { answer?: Answer; leaving?: boolean; id?: string; v?: string };
    if (req.headers.authorization !== `Bearer ${key}`) return void res.writeHead(401).end();
    if (req.url === "/astro/pc/continuar") return void res.writeHead(hub.wanted(id!) ? 204 : 410).end();
    if (req.url === "/astro/pc/ilha") {
      seen.push(v!);
      return void res.writeHead(200, { "content-type": "application/json; charset=utf-8" }).end(JSON.stringify(await island.next(v, new AbortController().signal)));
    }
    if (req.url === "/astro/pc/janela") return void res.writeHead(200, { "content-type": "application/json; charset=utf-8" }).end(JSON.stringify(island.view));
    if (req.url === "/astro/pc/atalho") return void res.writeHead(204).end();
    const order = leaving ? undefined : await hub.next(answer ?? undefined, new AbortController().signal);
    if (!order) return void res.writeHead(204).end();
    res.writeHead(200, { "content-type": "application/json; charset=utf-8" }).end(JSON.stringify(order));
  });
  let agent: ChildProcess;
  let output = "";
  const act = (action: string, params: object = {}) => hub.call(action, params as Record<string, unknown>, 60_000) as Promise<Record<string, any>>;

  before(async () => {
    await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
    mkdirSync(join(base, "tarefas"), { recursive: true });
    mkdirSync(docs);
    writeFileSync(join(docs, "luz ação.txt"), "Conta da luz: ação");
    writeFileSync(join(base, "tarefas", "Dizer olá.ps1"), "\uFEFF'olá da tarefa'");
    writeFileSync(join(base, "tarefas", "Falhar.ps1"), "\uFEFFthrow 'correu mal'");
    // A lista verdadeira deste PC, com uma pasta só do teste.
    const list = JSON.parse(powershell("-Command", `[Console]::OutputEncoding = New-Object Text.UTF8Encoding; ConvertTo-Json @(Get-StartApps | Where-Object { $_.AppID -like '*WindowsCalculator*' } | ForEach-Object { @{ nome = 'Calculadora'; id = $_.AppID } })`));
    writeFileSync(join(base, "autorizado.json"), JSON.stringify({ pastas: [{ nome: "Documentos", caminho: docs }], aplicacoes: list, sites: [] }));
    powershell("-Command", `New-Object Management.Automation.PSCredential 'http://127.0.0.1:${(server.address() as AddressInfo).port}/astro/', (ConvertTo-SecureString '${key}' -AsPlainText -Force) | Export-Clixml -LiteralPath '${join(base, "acesso.xml")}'`);
    agent = spawn("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", AGENT, "-Base", base], { stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, HOME: home, USERPROFILE: home } });
    agent.stdout!.on("data", (d) => { output += d; });
    agent.stderr!.on("data", (d) => { output += d; });
    for (let i = 0; i < 100 && !hub.online; i++) await new Promise((ok) => setTimeout(ok, 200));
    assert.ok(hub.online, output);
  });
  after(async () => {
    agent?.kill();
    await new Promise((ok) => setTimeout(ok, 500));
    server.closeAllConnections();
    server.close();
    rmSync(home, { recursive: true, force: true, maxRetries: 5 });
  });

  test("diz o estado, com acentos certos", async () => {
    const state = await act("status");
    assert.deepEqual([state["on"], state["folders"], state["tasks"]], [true, ["Documentos"], ["Dizer olá", "Falhar"]]);
    assert.ok(state["volume"] === null || (state["volume"] >= 0 && state["volume"] <= 100));
    assert.ok(Array.isArray(state["open_apps"]));
  });
  test("lista, lê, cria e move", async () => {
    assert.equal((await act("list", { search: "acao" }))["items"][0].path, "Documentos/luz ação.txt");
    assert.equal((await act("read", { path: "Documentos/luz ação.txt" }))["text"], "Conta da luz: ação");
    await act("write", { path: "Documentos/Novo/ideia.txt", content: "Olá" });
    assert.equal(readFileSync(join(docs, "Novo", "ideia.txt"), "utf8"), "\uFEFFOlá");
    await act("mkdir", { path: "Documentos/Pasta Nova" });
    assert.ok(existsSync(join(docs, "Pasta Nova")));
    await assert.rejects(act("mkdir", { path: "Documentos/Pasta Nova" }), /não o substituo/);
    await act("move", { path: "Documentos/Novo/ideia.txt", to: "Documentos/ideia ç.txt" });
    assert.ok(existsSync(join(docs, "ideia ç.txt")));
  });
  test("diz o estado do Claude Code sem o texto da sessão", async () => {
    const pasta = join(home, ".claude", "projects", "-tmp-ASTRO");
    mkdirSync(pasta, { recursive: true });
    writeFileSync(join(pasta, "sessao.jsonl"), `${JSON.stringify({ type: "assistant", message: { text: "SEGREDO DA SESSAO" } })}\n`);
    const seen = await act("claude");
    assert.equal(typeof seen["running"], "boolean");
    assert.ok(Array.isArray(seen["sessions"]));
    assert.ok(seen["sessions"].some((one: { project?: string }) => one.project === "ASTRO"), JSON.stringify(seen));
    assert.doesNotMatch(JSON.stringify(seen), /SEGREDO DA SESSAO/);
  });
  test("traz e guarda um documento inteiro, mesmo aberto noutro programa, e marca o que veio de fora", async () => {
    const file = Buffer.alloc(PIECE * 2 + 7, "conteúdo");
    writeFileSync(join(docs, "luz.pdf"), file);
    const got = await fetchDocument(hub, "Documentos/luz.pdf");
    assert.ok(got.bytes.equals(file));
    offerDocuments({ bytes: async () => file } as unknown as Documents);
    const id = "aaaaaaaaaaaa";
    for (const [made, name] of [[{}, "meu.pdf"], [undefined, "de fora.pdf"]] as const) {
      const kept: Kept = { id, name, mimeType: "application/pdf", size: file.length, ...(made && { made }) };
      assert.deepEqual(await saveDocument(hub, () => kept, `${name} [${id}]`, `Documentos/Novos/${name}`), { created: `Documentos/Novos/${name}` });
      assert.ok(readFileSync(join(docs, "Novos", name)).equals(file));
      assert.equal(existsSync(`${join(docs, "Novos", name)}:Zone.Identifier`), !made);
    }
    offerDocuments(undefined);
  });
  test("não segue uma junção para fora da pasta, nem aceita nomes especiais do Windows", async () => {
    execFileSync("cmd", ["/c", "mklink", "/J", join(docs, "saida"), home]);
    for (const path of ["Documentos/saida/agente/autorizado.json", "Documentos/../agente/autorizado.json", "Documentos/luz ação.txt::$DATA", "Documentos/con.txt", "C:/Windows/win.ini"]) {
      await assert.rejects(act("read", { path }), /não é válido|não a sigo|pasta autorizada/, path);
    }
    execFileSync("cmd", ["/c", "rmdir", join(docs, "saida")]);
  });
  test("manda para a Reciclagem", async () => {
    await act("write", { path: "Documentos/astro-teste-reciclar.txt", content: "teste" });
    await act("recycle", { path: "Documentos/astro-teste-reciclar.txt" });
    assert.ok(!existsSync(join(docs, "astro-teste-reciclar.txt")));
    const names = powershell("-Command", "(New-Object -ComObject Shell.Application).NameSpace(10).Items() | ForEach-Object { $_.Name }");
    assert.match(names, /astro-teste-reciclar/);
    // Só o ficheiro deste teste sai da Reciclagem: o conteúdo ($R) e a ficha ($I).
    powershell("-Command", "(New-Object -ComObject Shell.Application).NameSpace(10).Items() | Where-Object { $_.Name -like 'astro-teste-reciclar*' } | ForEach-Object { $um = $_.Path; if ((Split-Path $um -Leaf) -like '$R*.txt') { Remove-Item -LiteralPath $um, (Join-Path (Split-Path $um) ((Split-Path $um -Leaf) -replace '^\\$R', '$I')) } }");
  });
  test("corre uma tarefa e diz quando ela falha", async () => {
    assert.equal((await act("run", { target: "dizer ola" }))["output"], "olá da tarefa");
    await assert.rejects(act("run", { target: "Falhar" }), /A tarefa falhou/);
  });
  test("abre a pasta, e não um programa ao lado com o mesmo nome", async () => {
    mkdirSync(join(docs, "Fotos"));
    writeFileSync(join(docs, "Fotos.cmd"), `@echo sim> "${join(home, "correu.txt")}"\r\n`);
    await act("open", { target: "Documentos/Fotos" });
    await new Promise((ok) => setTimeout(ok, 3000));
    assert.ok(!existsSync(join(home, "correu.txt")));
  });
  test("abre e fecha a Calculadora", async (t) => {
    if (!(await act("status"))["apps"].length) return t.skip("sem Calculadora");
    await act("open", { target: "calculadora" });
    let open: string[] = [];
    for (let i = 0; i < 30 && !open.length; i++) {
      await new Promise((ok) => setTimeout(ok, 500));
      open = (await act("status"))["open_apps"];
    }
    assert.deepEqual(open, ["Calculadora"]);
    // A Calculadora é da Store: minimizada, reconhece-se de outra maneira.
    for (const place of ["minimize", "restore", "left", "right", "maximize", "minimize", "front"]) {
      const target = "Calculadora";
      const { undo: _, ...done } = await act("window", { target, place });
      assert.deepEqual(done, { window: target, place, confirmed: true });
    }
    // Desfazer, da última para a primeira, passa por minimizada, cheia e encostada.
    const steps = [];
    for (const place of ["left", "maximize", "minimize"]) steps.push((await act("window", { target: "Calculadora", place }))["undo"]);
    for (const undo of steps.reverse()) assert.deepEqual(await act("window", { place: "undo", undo }), { restored: true });
    await assert.rejects(act("window", { place: "undo", undo: steps[0] }), /Já não sei/);
    await assert.rejects(act("window", { target: "Calculadora", place: "monitor", monitor: 16 }), /só tem/);
    await assert.rejects(act("app_volume", { target: "Calculadora", volume: 40 }), /não está usando o som/);
    assert.equal((await act("close", { target: "Calculadora" }))["closed"], true);
  });
  test("muda o volume, e volta a pô-lo como estava", async (t) => {
    const { volume } = await act("status");
    if (volume === null) return t.skip("sem saída de som");
    const other = volume > 50 ? volume - 7 : volume + 7;
    try {
      assert.deepEqual(await act("sound", { volume: other }), { volume: other, before: volume });
    } finally {
      await act("sound", { volume });
    }
    assert.equal((await act("status"))["volume"], volume);
  });
  test("diz o que está a tocar, mesmo que não seja nada", async () => {
    const { media } = await act("playing");
    assert.ok(Array.isArray(media));
    for (const one of media) assert.ok(one.app && one.title && typeof one.playing === "boolean", JSON.stringify(one));
    // Para se comparar à mão com o que o Windows mostra ao lado do volume.
    console.log(`${media.length} a tocar ou em pausa`);
  });
  // Troca o que está copiado neste PC, por isso só corre a pedido.
  test("lê o que foi copiado, menos o que um gestor de senhas marcou", { skip: !process.env["ASTRO_COPIAR"] && "precisa de ASTRO_COPIAR=1" }, async () => {
    const copy = (more = "") => powershell("-Command", `Add-Type -AssemblyName System.Windows.Forms; $d = New-Object Windows.Forms.DataObject; $d.SetText('ol' + [char]0xe1); ${more} [Windows.Forms.Clipboard]::SetDataObject($d, $true)`);
    copy();
    assert.deepEqual(await act("clipboard"), { cut: false, text: "olá" });
    for (const name of ["ExcludeClipboardContentFromMonitorProcessing", "CanIncludeInClipboardHistory"]) {
      copy(`$d.SetData('${name}', (New-Object IO.MemoryStream (, [byte[]](0, 0, 0, 0))));`);
      await assert.rejects(act("clipboard"), /secreto/, name);
    }
    powershell("-Command", "Add-Type -AssemblyName System.Windows.Forms; [Windows.Forms.Clipboard]::Clear()");
    await assert.rejects(act("clipboard"), /nada copiado/);
  });
  test("diz o que gasta o processador, a memória e o disco", async () => {
    const health = await act("health");
    assert.equal(health["note"], undefined);
    for (const name of ["cpu_percent", "memory_percent", "disk_busy_percent"]) assert.ok(health[name] >= 0 && health[name] <= 100, `${name}: ${health[name]}`);
    assert.ok(health["disks"].some(({ drive, free_gb, total_gb }: any) => /^[A-Z]:$/.test(drive) && free_gb >= 0 && total_gb > 32));
    assert.ok(health["top_memory"].length && health["top_memory"][0].gb >= health["top_memory"].at(-1).gb);
    assert.ok(Array.isArray(health["top_cpu"]));
    const started = Date.now();
    const vitals = await act("vitals");
    assert.deepEqual([typeof vitals["memory_percent"], vitals["cpu_percent"]], ["number", undefined]);
    assert.ok(Date.now() - started < 10_000, "não pode prender o agente");
    // Para se comparar à mão com o Gestor de Tarefas.
    console.log(JSON.stringify(health));
  });
  test("vê os aparelhos da rede de casa, e só dessa, sem deixar de receber ordens", async (t) => {
    const file = join(base, "autorizado.json");
    const list = JSON.parse(readFileSync(file, "utf8"));
    await assert.rejects(act("network", { start: true }), /qual é a rede de casa/);
    writeFileSync(file, JSON.stringify({ ...list, casa: "02:00:00:00:00:01" }));
    assert.deepEqual(await look({ call: act }), { home: false }, "noutra rede não olha para ninguém");
    if (!/Pronto/.test(powershell("-File", AGENT, "-RedeDeCasa", "-SemJanela", "-Base", base))) return t.skip("sem uma rede com router");
    assert.deepEqual(JSON.parse(readFileSync(file, "utf8")).pastas, list.pastas, "o resto da lista fica como estava");
    const started = Date.now();
    const looking = look({ call: act });
    await new Promise((ok) => setTimeout(ok, 500));
    const asked = Date.now();
    await act("vitals");
    assert.ok(Date.now() - asked < 8000, "o agente não pode ficar preso");
    const seen = await looking as { home: boolean; devices: Array<Record<string, string>>; router?: { internet: boolean; up_seconds?: number } };
    assert.equal(seen.home, true);
    assert.deepEqual(seen.devices.flatMap(({ role }) => role ?? []).sort(), ["pc", "router"]);
    for (const { mac, ip } of seen.devices) assert.ok(/^([0-9a-f]{2}:){5}[0-9a-f]{2}$/.test(mac!) && /^[\d.]+$/.test(ip!), JSON.stringify(seen));
    const network = new Network(join(home, "rede.json"), "Europe/Lisbon");
    assert.ok(network.learn(seen));
    console.log(`${Date.now() - started} ms, ${seen.devices.length} aparelhos`);
    writeFileSync(file, JSON.stringify(list));
  });
  test("a ilha segue a conversa enquanto o agente trabalha, sem cair", async () => {
    const until = async (v: string) => { for (let i = 0; i < 100 && !seen.includes(v); i++) await new Promise((ok) => setTimeout(ok, 100)); assert.ok(seen.includes(v), readFileSync(join(base, "registo.txt"), "utf8")); };
    const work = act("health");
    for (const shown of [{ mode: "hearing", text: "Ouvindo…" }, { mode: "thinking", text: "“Teste”" }, { mode: "speaking", text: "Teste do ASTRO: ação e coração." }, { mode: "", text: "" }] as const) {
      island.show(shown);
      await until(island.view.v);
    }
    await work;
    assert.doesNotMatch(readFileSync(join(base, "registo.txt"), "utf8"), /ilha/);
    assert.doesNotMatch(readFileSync(join(base, "registo.txt"), "utf8"), /janela/);
  });

  test("a janela flutuante aparece sem ficar com o foco", () => {
    const shown = JSON.parse(powershell("-File", AGENT, "-VerJanela").trim().split("\n").at(-1)!) as { visivel: boolean; ativa: boolean; solta: boolean; largura: number; altura: number };
    assert.deepEqual([shown.visivel, shown.ativa, shown.solta], [true, false, true], JSON.stringify(shown));
    assert.ok(shown.largura > 80 && shown.altura > 30, JSON.stringify(shown));
  });

  test("a ilha aparece ao centro, em cima, deixa passar os cliques e desaparece", () => {
    const shots = process.env["ASTRO_SHOTS"];
    const folder = shots ? resolve(shots) : join(home, "ilha");
    mkdirSync(folder, { recursive: true });
    const { estados, escondida } = JSON.parse(powershell("-File", AGENT, "-VerIlha", "-Imagens", folder).trim().split("\n").at(-1)!) as { estados: any[]; escondida: boolean };
    assert.equal(estados.length, 5);
    for (const one of estados) {
      assert.deepEqual([one.visivel, one.ativa, one.solta, one.topo], [true, false, true, 0], JSON.stringify(one));
      assert.ok(Math.abs(one.desvio) <= 1 && one.largura > 120 && one.largura < 600 && one.altura >= 100 && one.altura < 130 && one.canto < 200, JSON.stringify(one));
    }
    assert.ok(escondida);
    assert.ok(existsSync(join(folder, "ilha-3-speaking.png")));
  });

  test("arruma as Transferências sem substituir nada nem mexer no que é recente", () => {
    const folder = join(home, "transf");
    mkdirSync(join(folder, "Imagens"), { recursive: true });
    for (const name of ["a.pdf", "b.jpg", "novo.pdf", "x.estranho"]) writeFileSync(join(folder, name), name);
    writeFileSync(join(folder, "Imagens", "b.jpg"), "outra");
    powershell("-Command", `Get-ChildItem -LiteralPath '${folder}' -File | Where-Object Name -ne 'novo.pdf' | ForEach-Object { $_.LastWriteTime = (Get-Date).AddHours(-1) }`);
    assert.match(powershell("-File", TIDY, "-Pasta", folder), /^1 arquivos/);
    assert.ok(existsSync(join(folder, "Documentos", "a.pdf")) && existsSync(join(folder, "b.jpg")) && existsSync(join(folder, "novo.pdf")));
    assert.equal(readFileSync(join(folder, "Imagens", "b.jpg"), "utf8"), "outra");
  });
});
