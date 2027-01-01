import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { Refused } from "../src/names.ts";
import { ASTRO, Vault } from "../src/vault.ts";

let dir: string;
let now: number;
let vault: Vault;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "astro-notas-")); now = Date.UTC(2027, 0, 1, 18); vault = new Vault(dir, "Europe/Lisbon", () => now); });
afterEach(() => rmSync(dir, { recursive: true, force: true }));
const put = (path: string, text: string, by = "pc") => vault.receive(path, Buffer.from(text), by);

test("cria, lê e procura, sem olhar a acentos nem maiúsculas", async () => {
  assert.equal(await vault.create("Casa/Obras da cozinha", "Orçamento do Silva #obras\n"), "Casa/Obras da cozinha.md");
  await vault.create("Férias", "---\ntags: [viagem]\n---\nAçores em maio\n");
  assert.equal(await vault.text("Casa/Obras da cozinha.md"), "Orçamento do Silva #obras\n");
  assert.deepEqual((await vault.search("orcamento COZINHA", 5)).map(({ path, tags }) => [path, tags]), [["Casa/Obras da cozinha.md", ["obras"]]]);
  assert.deepEqual((await vault.search("#viagem", 5)).map(({ path }) => path), ["Férias.md"]);
  assert.deepEqual((await vault.search("ferias", 5)).map(({ path }) => path), ["Férias.md"]);
  assert.equal((await vault.search("nada disto", 5)).length, 0);
  assert.equal((await vault.search("", 5)).length, 2);
});

test("usa a pasta que já existe e nunca tapa uma nota", async () => {
  await vault.create("Projetos/Um", "1");
  assert.equal(await vault.create("projetos/Dois", "2"), "Projetos/Dois.md");
  await assert.rejects(vault.create("PROJETOS/um", "outra coisa"), /Já existe "Projetos\/Um\.md"/);
  assert.equal(await vault.text("Projetos/Um.md"), "1");
});

test("nada sai do cofre nem entra em pastas escondidas", async () => {
  for (const path of ["../fora.md", "a/../../fora.md", ".obsidian/plugins/x/main.js", "a/.git/config", "/etc/passwd", "a\\b.md", ""]) {
    await assert.rejects(put(path, "x"), Refused, path);
  }
  for (const name of ["../fora", ".obsidian/app", "CON", "a:b", "x|y", "nota#1", "a/", "fim./x", "a\u202Eb"]) {
    await assert.rejects(vault.create(name === "a/" ? "a/.md" : name, "x"), Refused, name);
  }
  symlinkSync("/etc", join(dir, "cofre", "fora"));
  await assert.rejects(vault.bytes("fora/passwd"), Refused);
  await assert.rejects(put("fora/novo.md", "x"), Refused);
  assert.deepEqual(await vault.all(), []);
});

test("de quem se fala: caminho, nome ou parte dele", async () => {
  for (const path of ["Casa/Compras.md", "Trabalho/Compras.md", "Diário.md"]) await put(path, "x");
  assert.equal((await vault.find("diario")).path, "Diário.md");
  assert.equal((await vault.find("[[Diário]]")).path, "Diário.md");
  assert.equal((await vault.find("casa/compras")).path, "Casa/Compras.md");
  assert.deepEqual((await vault.find("compras")).like.length, 2);
  assert.deepEqual(await vault.find("nenhuma"), { like: [] });
});

test("cada mudança guarda a anterior, e uma nota apagada recupera-se", async () => {
  await vault.create("Nota", "um");
  now += 1000;
  await vault.change("Nota.md", () => "dois");
  now += 1000;
  await vault.remove("Nota.md", ASTRO);
  assert.equal(await vault.stat("Nota.md"), undefined);
  assert.deepEqual((await vault.removed()).map(({ path }) => path), ["Nota.md"]);
  const versions = await vault.history("Nota.md");
  assert.deepEqual(await Promise.all(versions.map(({ id }) => vault.version("Nota.md", id))), ["dois", "um"]);
  await assert.rejects(vault.version("Nota.md", "../nome.txt"), Refused);
  await vault.restore("Nota.md", "dois");
  assert.deepEqual(await vault.removed(), []);
});

test("enquanto a pessoa escreve no aparelho, não guarda uma versão por cada gravação", async () => {
  for (let i = 0; i < 20; i++) { await put("Nota.md", `texto ${i}`); now += 5_000; }
  assert.equal((await vault.history("Nota.md")).length, 1);
  await vault.change("Nota.md", (text) => `${text}!`);
  await put("Nota.md", "texto 20", "pc");
  const all = await Promise.all((await vault.history("Nota.md")).map(({ id }) => vault.version("Nota.md", id)));
  assert.ok(all.includes("texto 19") && all.includes("texto 19!"), String(all));
});

test("se o ASTRO e o aparelho mudaram ao mesmo tempo, ficam as duas à vista", async () => {
  await put("Nota.md", "base");
  await vault.change("Nota.md", (text) => `${text} + ASTRO`);
  const beside = await put("Nota.md", "base + PC");
  assert.match(beside!, /^Nota \(outra versão 2027-01-01 18h00\)\.md$/);
  assert.equal(await vault.text("Nota.md"), "base + PC");
  assert.equal(await vault.text(beside!), "base + ASTRO");
});

test("dois aparelhos também, e quem já tinha visto a última não faz duplicados", async () => {
  await put("Nota.md", "base", "pc");
  await vault.bytes("Nota.md", "iphone");
  assert.equal(await put("Nota.md", "do iphone", "iphone"), undefined);
  assert.ok(await put("Nota.md", "do pc", "pc"));
  assert.equal(await put("Nota.md", "do pc", "iphone"), undefined, "igual ao que lá está");
  await vault.flush();
  vault = new Vault(dir, "Europe/Lisbon", () => now);
  await vault.change("Nota.md", () => "do ASTRO");
  await vault.flush();
  vault = new Vault(dir, "Europe/Lisbon", () => now);
  assert.ok(await put("Nota.md", "outra vez do pc", "pc"), "ainda se lembra depois de reiniciar");
});

test("o relógio da nota anda sempre, pelo menos um segundo", async () => {
  await put("Nota.md", "a");
  const first = (await vault.stat("Nota.md"))!.at;
  await vault.change("Nota.md", () => "b");
  assert.ok(Math.floor((await vault.stat("Nota.md"))!.at / 1000) > Math.floor(first / 1000));
});

test("mudar o nome acerta as ligações das outras notas e dos quadros", async () => {
  await vault.create("Ideias", "a");
  await vault.create("Índice", "[[Ideias]] [[ideias#Parte|ver]] ![[Ideias]] [x](Ideias.md) `[[Ideias]]` [[Outra]]");
  await vault.create("Quadro.canvas", JSON.stringify({ nodes: [{ id: "1", type: "file", file: "Ideias.md", x: 0, y: 0, width: 1, height: 1 }], edges: [] }));
  const moved = await vault.move("Ideias.md", "Arquivo/Boas ideias");
  assert.deepEqual(moved, { path: "Arquivo/Boas ideias.md", relinked: 2 });
  assert.equal(await vault.text("Índice.md"), "[[Boas ideias]] [[Boas ideias#Parte|ver]] ![[Boas ideias]] [x](Arquivo/Boas%20ideias.md) `[[Ideias]]` [[Outra]]");
  assert.match(await vault.text("Quadro.canvas"), /"Arquivo\/Boas ideias\.md"/);
  assert.deepEqual((await vault.around("Arquivo/Boas ideias.md")).linked_from.sort(), ["Quadro.canvas", "Índice.md"]);
  assert.deepEqual((await vault.around("Índice.md")).missing, ["Outra"]);
});

test("arrumar apaga só o que passou do prazo, e apagar tudo não deixa nada", async () => {
  await vault.create("Nota", "um");
  await vault.change("Nota.md", () => "dois");
  now += 60 * 86_400_000;
  await vault.change("Nota.md", () => "três");
  now += 40 * 86_400_000;
  await vault.tidy();
  assert.equal((await vault.history("Nota.md")).length, 1);
  await vault.clear();
  assert.deepEqual([readdirSync(join(dir, "cofre")), readdirSync(join(dir, "versoes")), readdirSync(join(dir, "a-escrever"))], [[], [], []]);
  assert.equal(readFileSync(join(dir, "estado.json"), "utf8"), "{}");
});

test("só o ASTRO lê as notas no disco", async () => {
  await vault.create("Pasta/Nota", "um");
  assert.equal(statSync(join(dir, "cofre/Pasta/Nota.md")).mode & 0o77, 0);
  assert.equal(statSync(join(dir, "cofre/Pasta")).mode & 0o77, 0);
});

test("mudar o nome nunca tapa outra nota, nem a perde se não a conseguir escrever", async () => {
  await vault.receive("Cafe.md", Buffer.from("um"), "pc");
  await vault.receive("Café.md", Buffer.from("outro"), "pc");
  await assert.rejects(vault.move("Cafe.md", "Café"), /Já existe/);
  assert.equal(await vault.text("Café.md"), "outro");
  await assert.rejects(vault.move("Cafe.md", "漢".repeat(100)), /não serve/);
  assert.equal(await vault.text("Cafe.md"), "um");
  await vault.remove("Café.md", "pc");
  assert.equal((await vault.move("Cafe.md", "CAFE")).path, "CAFE.md");
});

test("o gráfico junta as notas pelas ligações, e abrir uma mostra o texto", async () => {
  await vault.create("Compras", "- leite\n");
  await vault.create("Casa/Ideias", "Pintar a sala. Ver [[Compras]] e [[Outra]]");
  await vault.create("Quadro.canvas", JSON.stringify({ nodes: [{ id: "1", type: "file", file: "Compras.md", x: 0, y: 0, width: 1, height: 1 }], edges: [] }));
  const graph = await vault.graph();
  assert.equal(graph.total, 3);
  assert.equal(graph.more, 0);
  const ideias = graph.notes.find(({ path }) => path === "Casa/Ideias.md")!;
  assert.deepEqual(ideias.links, ["Compras.md"]);
  assert.deepEqual(graph.notes.find(({ path }) => path === "Quadro.canvas")!.links, ["Compras.md"]);
  const note = await vault.open("Casa/Ideias.md");
  assert.equal(note.name, "Ideias");
  assert.match(note.text, /Pintar a sala/);
  assert.deepEqual(note.links, ["Compras.md"]);
  assert.deepEqual(note.missing, ["Outra"]);
  assert.deepEqual(note.linked_from.sort(), []);
  assert.deepEqual((await vault.open("Compras.md")).linked_from.sort(), ["Casa/Ideias.md", "Quadro.canvas"]);
  await assert.rejects(vault.open("../fora.md"), /não é do cofre/);
  await assert.rejects(vault.open(".obsidian/app.md"), /não é do cofre/);
  await assert.rejects(vault.open("Nao existe.md"), /já não existe/);
  const capped = await vault.graph(1);
  assert.equal(capped.notes.length, 1);
  assert.equal(capped.more, 2);
  assert.equal(capped.total, 3);
});

test("um aparelho desligado a meio de um envio já não escreve", async () => {
  await assert.rejects(vault.receive("a.md", Buffer.from("x"), "pc", () => false), /já não está ligado/);
  assert.equal(await vault.stat("a.md"), undefined);
});

test("guarda sempre o que fica quase vazio, e um nome comprido também tem outra versão", async () => {
  await vault.receive("a.md", Buffer.from("a"), "pc");
  await vault.receive("a.md", Buffer.from("um texto grande"), "pc");
  await vault.receive("a.md", Buffer.from(""), "pc");
  assert.ok((await Promise.all((await vault.history("a.md")).map(({ id }) => vault.version("a.md", id)))).includes("um texto grande"));
  const long = `${"é".repeat(112)}.md`;
  await vault.receive(long, Buffer.from("do pc"), "pc");
  const beside = await vault.receive(long, Buffer.from("do telemóvel"), "iphone");
  assert.equal(await vault.text(beside!), "do pc");
});
