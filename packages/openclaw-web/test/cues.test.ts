import assert from "node:assert/strict";
import { test } from "node:test";
import { cuesOf, dayLine, readLayout, writeLayout } from "../app/cues.ts";

test("a frase acende o cartão do assunto, e uma frase sem assunto não acende nenhum", () => {
  assert.deepEqual(cuesOf("Hoje o tempo está nublado, com 14 graus."), ["weather"]);
  assert.deepEqual(cuesOf("O senhor tem dentista às 15h."), ["agenda"]);
  assert.deepEqual(cuesOf("Há duas tarefas atrasadas."), ["tasks"]);
  assert.deepEqual(cuesOf("As notícias de hoje falam do Benfica."), ["news"]);
  assert.deepEqual(cuesOf("Já são quase três da tarde."), []);
  assert.deepEqual(cuesOf("Vai chover, e depois tem reunião."), ["weather", "agenda"]);
});

test("a forma da ilha fica neste aparelho, e a compacta é omissão", () => {
  const data = new Map<string, string>();
  const store = { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => { data.set(key, value); }, removeItem: (key: string) => { data.delete(key); } };
  assert.equal(readLayout(store), "compact");
  writeLayout("day", store);
  assert.equal(readLayout(store), "day");
  writeLayout("compact", store);
  assert.equal(readLayout(store), "compact");
});

test("o meu dia junta o que houver, sem buracos", () => {
  assert.equal(dayLine({ weather: "Lisboa: 14 °C", agenda: "Dentista", news: "Ganhou" }), "Lisboa: 14 °C · Dentista · Ganhou");
  assert.equal(dayLine({}), "");
});
