import assert from "node:assert/strict";
import { test } from "node:test";
import { shownOf } from "../app/island.ts";
import type { Mode, VoiceState } from "../app/voice/voice.ts";

const state = (mode: Mode, more: Partial<VoiceState> = {}): VoiceState => ({ mode, problem: undefined, asks: false, line: "", ...more });
const shown = (mode: string, text: string, layout: "compact" | "talk" | "day" = "compact", day = "") => ({ mode, text, layout, day });

test("a ilha mostra a conversa, e só com a página tapada", () => {
  const cases: Array<[VoiceState, string, string]> = [
    [state("hearing"), "hearing", "Ouvindo…"], [state("thinking"), "thinking", "Pensando…"], [state("thinking", { line: "Vai chover?" }), "thinking", "“Vai chover?”"],
    [state("speaking", { line: "Não chove." }), "speaking", "Não chove."], [state("open", { asks: true }), "asks", "Diga “eu autorizo” ou “eu recuso”"],
    [state("hearing", { asks: true }), "hearing", "Ouvindo…"],
    ...(["off", "starting", "waiting", "open", "blocked", "elsewhere"] as const).map((mode): [VoiceState, string, string] => [state(mode), "", ""]),
  ];
  for (const [voice, mode, text] of cases) {
    assert.deepEqual(shownOf(voice, false), shown(mode, text), voice.mode);
    assert.deepEqual(shownOf(voice, true), shown("", ""), voice.mode);
  }
});

test("no meu dia a ilha leva o resumo, e na conversa a forma vai com a frase", () => {
  assert.deepEqual(shownOf(state("speaking", { line: "Não chove." }), false, "day", "Lisboa: 14 °C"), shown("speaking", "Não chove.", "day", "Lisboa: 14 °C"));
  assert.deepEqual(shownOf(state("speaking", { line: "Não chove." }), false, "talk"), shown("speaking", "Não chove.", "talk"));
  assert.deepEqual(shownOf(state("waiting"), false, "day", "Lisboa: 14 °C"), shown("", "", "day"));
});
