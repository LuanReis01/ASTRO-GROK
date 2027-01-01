import assert from "node:assert/strict";
import { describe as group, test } from "node:test";
import { homeWeather, keepWeather } from "../src/bridge.ts";
import { describe, findPlace, forecastUrl, mayAskWeather, pageWeather, readForecast, warningIn } from "../src/weather.ts";
import { at, forecastJson, LISBON, pagesFor } from "./fake.ts";

const read = (options: Parameters<typeof forecastJson>[1], now = at("2026-12-28T10:00")) =>
  readForecast(async () => forecastJson("2026-12-28", options), LISBON, now);
const get = async (url: string) => pagesFor("")[url]!;

group("previsão do tempo", () => {
  test("encontra a cidade, e o país escolhe entre nomes iguais", async () => {
    assert.deepEqual(await findPlace(get, "Lisboa"), LISBON);
    assert.equal((await findPlace(get, "Lisboa, Mocambique"))?.zone, "Africa/Maputo");
    assert.equal(await findPlace(get, "Lisboa, Japão"), undefined);
    assert.equal(await findPlace(async () => "{}", "Xyzzy"), undefined);
  });

  test("a página recebe o tempo curto, sem o texto do modelo", async () => {
    const shown = pageWeather(await read({}), at("2026-12-28T10:00"));
    assert.equal(shown.place, "Lisboa");
    assert.equal(shown.now.temperature, 14);
    assert.equal(shown.now.feels, 12);
    assert.equal(shown.now.sky, "nublado");
    assert.equal(shown.today?.min, 9);
    assert.equal(shown.today?.max, 16);
    assert.equal("hours" in shown, false);
  });

  test("diz a que horas chove, contando a chuva para a hora anterior", async () => {
    const text = describe(await read({ rainFrom: 15, rainTo: 18 }), 2, at("2026-12-28T10:00"));
    assert.match(text, /Agora: 14 °C, sensação de 12 °C, nublado/);
    assert.match(text, /Hoje: 9 a 16 °C, chuva, 80% .*das 15h às 18h/);
    assert.match(text, /terça-feira, 29 de dezembro: .*sol com algumas nuvens/);
    assert.equal(text.split("\n").length, 3);
  });

  test("uma resposta incompleta é um erro, e não zeros", async () => {
    await assert.rejects(readForecast(async () => "{}", LISBON), /incompleta/);
    const broken = JSON.parse(forecastJson("2026-12-28")); delete broken.current.temperature_2m;
    await assert.rejects(readForecast(async () => JSON.stringify(broken), LISBON), /sem temperatura/);
  });

  test("o pedido só leva as coordenadas", () => assert.match(forecastUrl(LISBON), /^https:\/\/api\.open-meteo\.com\/v1\/forecast\?latitude=38\.72509&longitude=-9\.1498&/));

  test("avisa até duas horas antes da chuva, uma vez", async () => {
    const rain = await read({ rainFrom: 15, rainTo: 18 });
    assert.equal(warningIn(rain, {}, at("2026-12-28T12:30")), undefined);
    assert.deepEqual(warningIn(rain, {}, at("2026-12-28T13:30")), { kind: "rain", text: "Deve começar a chover em Lisboa por volta das 15h." });
    assert.equal(warningIn(rain, { rain: "2026-12-28T13:30:00Z" }, at("2026-12-28T14:00")), undefined);
    assert.equal(warningIn(rain, {}, at("2026-12-28T16:10")), undefined, "já está a chover");
  });

  test("avisa do vento e da trovoada, e não acorda ninguém", async () => {
    assert.match(warningIn(await read({ gusts: 90 }), {}, at("2026-12-28T09:00"))!.text, /rajadas de até 90 km/);
    assert.equal(warningIn(await read({ stormAt: 14 }), {}, at("2026-12-28T09:00"))!.kind, "storm");
    assert.equal(warningIn(await read({ gusts: 90 }), {}, at("2026-12-28T07:00")), undefined);
    assert.equal(warningIn(await read({ rainFrom: 23, rainTo: 26 }), {}, at("2026-12-28T22:10")), undefined);
  });

  test("não repete uma previsão velha", async () => {
    keepWeather(await read({}));
    assert.match(homeWeather(1, at("2026-12-28T12:00"))!, /Lisboa/);
    assert.equal(homeWeather(1, at("2026-12-28T13:30")), undefined);
    keepWeather(undefined);
    assert.equal(homeWeather(1), undefined);
  });

  for (const yes of ["Vai chover hoje?", "Como está o tempo?", "Preciso de casaco?", "E amanhã, faz frio?", "qual a previsão pra amanhã"]) test(`é sobre o tempo: ${yes}`, () => assert.ok(mayAskWeather(yes)));
  for (const no of ["Quanto tempo falta?", "Marca uma reunião", "Que horas são?", "Não tenho tempo"]) test(`não é: ${no}`, () => assert.ok(!mayAskWeather(no)));
});
