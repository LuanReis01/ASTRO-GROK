import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { lastDone, recordApproval, RULES, undoAll } from "@astro/policy";
import { Health } from "../src/health.ts";
import { Hub, type Order } from "../src/hub.ts";
import { ACTIONS, check, createTool } from "../src/tools.ts";

const dir = mkdtempSync(join(tmpdir(), "astro-pc-"));
after(() => rmSync(dir, { recursive: true, force: true }));
let files = 0;
const newHub = (hold = 200) => new Hub(join(dir, `${++files}`, "computador.json"), hold);
const here = new AbortController().signal;

test("a chave não fica guardada, e um PC novo substitui o anterior", () => {
  const file = join(dir, "chaves", "computador.json");
  const hub = new Hub(file);
  assert.equal(hub.knows("qualquer-coisa-aqui"), false);
  const first = hub.register("PC");
  assert.ok(hub.knows(first));
  assert.ok(!readFileSync(file, "utf8").includes(first));
  assert.ok(new Hub(file).knows(first), "continua depois de reiniciar");
  const second = hub.register("PC novo");
  assert.deepEqual([hub.knows(first), hub.knows(second)], [false, true]);
});

test("uma ordem chega ao PC que espera, e a resposta a quem pediu", async () => {
  const hub = newHub();
  const waiting = hub.next(undefined, here);
  const called = hub.call("status", {}, 1000);
  const order = (await waiting) as Order;
  assert.equal(order.action, "status");
  assert.ok(hub.wanted(order.id));
  const idle = hub.next({ id: order.id, ok: true, result: { on: true } }, here);
  assert.deepEqual(await called, { on: true });
  assert.equal(hub.wanted(order.id), false);
  assert.equal(await idle, undefined);
});

test("com o PC desligado, nada fica à espera para mais tarde", async () => {
  const hub = newHub();
  await assert.rejects(hub.call("shutdown", {}, 1000), /desligado/);
  assert.equal(await hub.next(undefined, here), undefined);
});

test("uma ordem interrompida ou fora de tempo não chega ao PC, e diz se já tinha chegado", async () => {
  const hub = newHub();
  await hub.next(undefined, here);
  await assert.rejects(hub.call("run", {}, 20), /não chegou a receber/);
  const stop = new AbortController();
  const called = hub.call("run", {}, 1000, stop.signal);
  stop.abort();
  await assert.rejects(called, /não chegou a receber/);
  assert.equal(await hub.next(undefined, here), undefined);
  const waiting = hub.next(undefined, here);
  const late = assert.rejects(hub.call("run", {}, 50), /pode tê-la cumprido/);
  const order = (await waiting) as Order;
  await late;
  assert.equal(hub.wanted(order.id), false, "o PC sabe que já ninguém quer a tarefa");
});

test("ao suspender, entrega o resultado e fica logo desligado", async () => {
  const hub = newHub();
  const waiting = hub.next(undefined, here);
  const called = hub.call("suspend", {}, 1000);
  hub.leave({ id: ((await waiting) as Order).id, ok: true, result: "ok" });
  assert.equal(await called, "ok");
  assert.equal(hub.online, false);
});

test("se a ligação do PC cair, deixa de contar como à espera", async () => {
  const hub = newHub(60_000);
  const gone = new AbortController();
  const waiting = hub.next(undefined, gone.signal);
  gone.abort();
  assert.equal(await waiting, undefined);
});

test("cada ação tem um nível na política, e as que pedem autorização são as de nível 2 e 3", () => {
  const { actions } = RULES["astro_pc"] as { actions: Record<string, number> };
  assert.deepEqual(Object.keys(actions).sort(), Object.keys(ACTIONS).sort());
  for (const [name, spec] of Object.entries(ACTIONS)) assert.equal(spec.approved === true, actions[name]! > 1, name);
});

test("recusa ações inventadas, parâmetros a mais e a menos", () => {
  for (const bad of [{ action: "exec" }, { action: "constructor" }, { action: "read" }, { action: "lock", path: "x" }, { action: "move", path: "Documentos/a.txt" }, { action: "sound" },
    { action: "window" }, { action: "window", place: "left", monitor: 2 }, { action: "window", place: "undo" }, { action: "vitals" }, { action: "app_volume", target: "Spotify" },
    { action: "mkdir" }, { action: "claude", path: "x" }]) {
    assert.throws(() => check(bad), JSON.stringify(bad));
  }
});

test("sem prova da autorização não manda nada; com ela, só uma vez", async () => {
  const hub = newHub();
  let exposed = 0;
  const tool = createTool(hub, { runId: "r", assertCurrent: () => {}, find: () => undefined, expose: async () => { exposed += 1; } });
  await assert.rejects(tool.execute("c", { action: "shutdown" }), /autorização/);
  recordApproval("r", "c");
  const waiting = hub.next(undefined, here);
  const done = tool.execute("c", { action: "shutdown" });
  hub.leave({ id: ((await waiting) as Order).id, ok: true, result: { shutting_down: true } });
  assert.match((await done).content[0]!.text, /shutting_down/);
  await assert.rejects(tool.execute("c", { action: "shutdown" }), /autorização/);
  assert.equal(exposed, 0);
  await assert.rejects(tool.execute("d", { action: "read", path: "Documentos/a.txt" }), /desligado/);
  assert.equal(exposed, 1);
  assert.match((await tool.execute("e", { action: "status" })).content[0]!.text, /"on":false/);
});

test("o título de uma música e o que foi copiado contam como conteúdo de fora", async () => {
  let exposed = 0;
  const tool = createTool(newHub(), { runId: "r", assertCurrent: () => {}, find: () => undefined, expose: async () => { exposed += 1; } });
  for (const action of ["playing", "clipboard"]) await assert.rejects(tool.execute("c", { action }), /desligado/);
  assert.equal(exposed, 2);
  for (const action of ["playing", "clipboard"]) assert.throws(() => check({ action, target: "Spotify" }), /não usa/);
});

test("o que se muda no PC desfaz-se com o que ele disse que estava antes", async () => {
  const hub = newHub();
  const tool = createTool(hub, { runId: "desfaz", assertCurrent: () => {}, find: () => undefined, expose: async () => {} });
  const act = async (params: object, result: unknown) => {
    const waiting = hub.next(undefined, here);
    const run = tool.execute("c", params);
    const order = (await waiting) as Order;
    void hub.next({ id: order.id, ok: true, result }, here);
    return (await run).content[0]!.text;
  };
  assert.equal(await act({ action: "sound", volume: 30 }, { volume: 30, before: 80 }), '{"volume":30}', "o modelo não precisa de ver o que serve para desfazer");
  await act({ action: "window", target: "Spotify", place: "left" }, { window: "Spotify", place: "left", confirmed: true, undo: "7" });
  recordApproval("desfaz", "c");
  await act({ action: "move", path: "Documentos/a.txt", to: "Documentos/B/a.txt" }, { moved: "Documentos/a.txt", to: "Documentos/B/a.txt" });
  await act({ action: "open", target: "Spotify" }, { app: "Spotify" });
  const actions = lastDone();
  assert.deepEqual(actions.map(({ kind, free, undo }) => [kind, free === true, undo !== undefined]), [["pc", false, false], ["pc", false, true], ["pc", true, true], ["pc", true, true]]);
  const orders: unknown[] = [];
  let next = hub.next(undefined, here);
  const undoing = undoAll(actions);
  for (let i = 0; i < 3; i++) {
    const { id, action, params } = (await next) as Order;
    orders.push([action, params]);
    next = hub.next({ id, ok: true, result: {} }, here);
  }
  assert.deepEqual(orders, [
    ["move", { path: "Documentos/B/a.txt", to: "Documentos/a.txt" }], ["window", { place: "undo", undo: "7" }], ["sound", { volume: 80 }],
  ]);
  const { undone, kept } = await undoing;
  assert.deepEqual([undone.length, kept.length], [3, 1]);
  assert.match(kept[0]!, /fechar com close/);

  await act({ action: "sound", volume: 10 }, { volume: 10 });
  assert.match(lastDone()[0]!.why!, /atualizado/, "um agente antigo não diz como estava");
});

test("avisa do disco e da memória quase cheios, uma vez e só de dia", () => {
  const file = join(dir, "saude", "saude.json");
  const health = new Health(file, "Europe/Lisbon");
  const at = (time: string) => new Date(`2026-12-28T${time}Z`);
  const vitals = (free: number, memory = 50) => ({ memory_percent: memory, top_memory: [{ name: "chrome", gb: 6.2 }, { name: "Code", gb: 2 }], disks: [{ drive: "C:", free_gb: free }, { drive: "D:", free_gb: 500 }] });
  assert.deepEqual(health.read(vitals(4), at("03:00")), []);
  assert.deepEqual(health.read(vitals(4.5), at("10:00")), ["O disco C: do PC está quase cheio: restam 4,5 GB."]);
  assert.deepEqual(health.read(vitals(4), at("10:05")), []);
  assert.deepEqual(new Health(file, "Europe/Lisbon").read(vitals(4), at("11:00")), [], "não repete depois de reiniciar");
  assert.deepEqual(health.read(vitals(12), at("12:00")), []);
  assert.deepEqual(health.read(vitals(9), at("12:05")), [], "ainda não teve folga");
  health.read(vitals(40), at("13:00"));
  assert.equal(health.read(vitals(9), at("14:00")).length, 1);

  const busy = (time: string, memory = 95) => health.read(vitals(40, memory), at(time));
  assert.deepEqual([...busy("15:00"), ...busy("15:05"), ...busy("15:10", 60), ...busy("15:15"), ...busy("15:20")], []);
  assert.match(busy("15:25")[0]!, /95%.*chrome \(6,2 GB\) e Code \(2 GB\)/);
  assert.deepEqual([...busy("15:30"), ...busy("15:35")], []);
  for (const bad of [undefined, null, {}, "x"]) assert.deepEqual(health.read(bad), []);
  health.setAlerts(false);
  assert.equal(new Health(file, "Europe/Lisbon").alerts, false);
});
