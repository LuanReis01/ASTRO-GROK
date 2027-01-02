import assert from "node:assert/strict";
import { test } from "node:test";
import { contradictionsOf } from "../src/contradict.ts";

const fact = (id: string, content: string, extra: { kind?: string; past?: boolean } = {}) =>
  ({ id, content, kind: extra.kind ?? "fact", past: extra.past ?? false });

const pairs = (...facts: ReturnType<typeof fact>[]) =>
  contradictionsOf(facts).map(({ a, b, why }) => `${a}|${b}|${why}`).sort();

test("apanha o mesmo assunto com valores que não cabem juntos", () => {
  assert.deepEqual(pairs(fact("1", "Vive em Braga"), fact("2", "Vive no Porto")), ["1|2|Dizem sítios diferentes para a mesma pessoa."]);
  assert.deepEqual(pairs(fact("1", "A irmã chama-se Rita"), fact("2", "A irmã chama-se Ana")), ["1|2|Dizem nomes diferentes para a mesma pessoa."]);
  assert.deepEqual(pairs(fact("1", "O carro é um Renault Clio"), fact("2", "O carro é um Golf")), ["1|2|Dizem carros diferentes."]);
  assert.deepEqual(pairs(fact("1", "Prefere reuniões de manhã", { kind: "preference" }), fact("2", "Prefere reuniões à tarde", { kind: "preference" })),
    ["1|2|Dizem preferências diferentes."]);
});

test("apanha a mesma frase com e sem negação", () => {
  assert.deepEqual(pairs(fact("1", "Gosta de café"), fact("2", "Não gosta de café")), ["1|2|Uma afirma e a outra nega a mesma coisa."]);
});

test("não junta o que pode ser as duas coisas, nem o que já passou", () => {
  assert.deepEqual(pairs(fact("1", "Gosta de café"), fact("2", "Gosta de chá")), []);
  assert.deepEqual(pairs(fact("1", "A irmã vive em Lyon"), fact("2", "Vai a Lyon na Páscoa")), []);
  assert.deepEqual(pairs(fact("1", "Tem um gato"), fact("2", "Tem um cão")), []);
  assert.deepEqual(pairs(fact("1", "A irmã vive em Lyon"), fact("2", "O irmão vive no Porto")), []);
  assert.deepEqual(pairs(fact("1", "Está no Porto a trabalho", { past: true }), fact("2", "Vive em Lisboa")), []);
  assert.deepEqual(pairs(fact("1", "Vive em Braga"), fact("2", "Vive em Braga agora")), []);
});
