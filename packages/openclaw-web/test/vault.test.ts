import assert from "node:assert/strict";
import { test } from "node:test";
import { findNote, matchesNote, MOST_ON_VAULT, nearNotes, noteHref, placeVault, placeWeb, withWikiLinks, type VaultNote } from "../app/vault.ts";

const note = (path: string, links: readonly string[] = [], words: readonly string[] = []): VaultNote => ({ path, name: path.replace(/\.md$/i, "").split("/").at(-1)!, at: 0, links, words });

test("as notas ligadas ficam mais perto do que as outras", () => {
  const notes = Array.from({ length: 16 }, (_, n) => note(`N${n}.md`, n === 2 ? ["N13.md"] : n === 13 ? ["N2.md"] : []));
  const { dots } = placeVault(notes);
  const far = (a: string, b: string) => { const [one, two] = [a, b].map((id) => dots.find((dot) => dot.id === id)!); return Math.hypot(one!.x - two!.x, one!.y - two!.y); };
  const others = notes.filter(({ path }) => path !== "N2.md" && path !== "N13.md").map(({ path }) => far("note:N2.md", `note:${path}`)).sort((a, b) => a - b);
  assert.ok(far("note:N2.md", "note:N13.md") < others[Math.floor(others.length / 2)]!, `${far("note:N2.md", "note:N13.md")} ${others}`);
});

test("nenhum ponto fica em cima de outro nem fora do desenho, e o gráfico é sempre o mesmo", () => {
  const notes = Array.from({ length: 40 }, (_, n) => note(`N${n}.md`, n > 0 ? [`N${n - 1}.md`] : []));
  const map = placeVault(notes);
  assert.deepEqual(placeVault(notes), map);
  for (const [i, one] of map.dots.entries()) {
    assert.ok(Number.isFinite(one.x) && Math.abs(one.x) < map.size && Math.abs(one.y) < map.size, one.id);
    for (const two of map.dots.slice(i + 1)) assert.ok(Math.hypot(one.x - two.x, one.y - two.y) > 4, `${one.id} ${two.id}`);
  }
});

test("escolher uma nota acende as que lhe estão ligadas", () => {
  const map = placeVault([note("A.md", ["B.md"]), note("B.md"), note("C.md")]);
  assert.deepEqual([...nearNotes(map, "note:A.md")].sort(), ["note:A.md", "note:B.md"]);
  assert.equal(nearNotes(map, "já apagada").size, 0);
});

test("com muitas notas mostra as primeiras, e a procura ignora acentos", () => {
  const notes = Array.from({ length: MOST_ON_VAULT + 10 }, (_, n) => note(`N${n}.md`));
  assert.equal(placeVault(notes).dots.length, MOST_ON_VAULT);
  assert.ok(matchesNote(note("Férias.md"), "ferias"));
  assert.equal(matchesNote(note("Compras.md"), "ferias"), false);
});

test("uma memória liga-se à nota que fala do mesmo, e a outra memória do mesmo assunto", () => {
  const map = placeWeb(
    [note("Casa.md", [], ["obras", "zanzibar"]), note("Compras.md")],
    [{ id: "m1", content: "Vive em Zanzibar" }, { id: "m2", content: "A irmã mora em Zanzibar" }, { id: "m3", content: "Gosta de chá" }],
    [{ name: "Zanzibar", ids: ["m1", "m2"] }],
  );
  const linked = (a: string, b: string) => map.lines.some(([i, j]) => {
    const ends = [map.dots[i]!.id, map.dots[j]!.id];
    return ends.includes(a) && ends.includes(b);
  });
  assert.ok(linked("note:Casa.md", "fact:m1"));
  assert.ok(linked("fact:m1", "fact:m2"));
  assert.equal(linked("note:Compras.md", "fact:m3"), false);
  assert.deepEqual([...nearNotes(map, "fact:m1")].sort(), ["fact:m1", "fact:m2", "note:Casa.md"]);
});

test("as ligações do Obsidian abrem a nota, e o código fica quieto", () => {
  const paths = ["Compras.md", "Casa/Ideias.md"];
  assert.equal(findNote("compras", "Casa/Ideias.md", paths), "Compras.md");
  assert.equal(findNote("Ideias", "Compras.md", paths), "Casa/Ideias.md");
  const shown = withWikiLinks("Ver [[Compras]] e [[Compras|a lista]]. `[[Compras]]`\n```\n[[Compras]]\n```\n", "Casa/Ideias.md", paths);
  assert.match(shown, /\[Compras\]\(#nota\/Compras.md\)/);
  assert.match(shown, /\[a lista\]\(#nota\/Compras.md\)/);
  assert.match(shown, /`\[\[Compras\]\]`/);
  assert.match(shown, /```\n\[\[Compras\]\]\n```/);
  assert.equal(noteHref("#nota/Casa%2FIdeias.md"), "Casa/Ideias.md");
  assert.equal(noteHref("https://example.com"), undefined);
});
