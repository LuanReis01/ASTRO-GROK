import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import { ClaudeWatch, readClaude } from "../src/claude.ts";

describe("acompanhar o Claude Code no PC", () => {
  const dir = mkdtempSync(join(tmpdir(), "astro-claude-"));
  after(() => rmSync(dir, { recursive: true, force: true }));

  test("só aceita sessões com nome simples", () => {
    assert.deepEqual(readClaude({ running: true, sessions: [{ id: "abc", project: "ASTRO", state: "running" }] }), {
      running: true, sessions: [{ id: "abc", project: "ASTRO", state: "running" }],
    });
    assert.equal(readClaude({ running: true, sessions: [{ id: "../x", project: "ASTRO", state: "running" }] })!.sessions.length, 0);
    assert.equal(readClaude({ running: true, sessions: { id: "abc", project: "ASTRO", state: "waiting" } })!.sessions[0]!.state, "waiting");
    assert.equal(readClaude({ running: "sim" }), undefined);
  });

  test("a primeira leitura não avisa; depois avisa quando precisa da pessoa ou acaba", () => {
    const watch = new ClaudeWatch(join(dir, "claude.json"));
    assert.deepEqual(watch.read({ running: true, sessions: [{ id: "s1", project: "ASTRO", state: "running" }] }), []);
    assert.deepEqual(watch.read({ running: true, sessions: [{ id: "s1", project: "ASTRO", state: "waiting" }] }), ["O Claude Code precisa de você em ASTRO."]);
    assert.deepEqual(watch.read({ running: true, sessions: [{ id: "s1", project: "ASTRO", state: "waiting" }] }), []);
    assert.deepEqual(watch.read({ running: false, sessions: [{ id: "s1", project: "ASTRO", state: "done" }] }), ["O Claude Code acabou em ASTRO."]);
    assert.deepEqual(watch.read({ running: false, sessions: [] }), []);
  });

  test("se a sessão some depois de estar a trabalhar, diz que acabou", () => {
    const watch = new ClaudeWatch(join(dir, "sumiu.json"));
    watch.read({ running: true, sessions: [{ id: "s2", project: "Casa", state: "running" }] });
    assert.deepEqual(watch.read({ running: false, sessions: [] }), ["O Claude Code acabou em Casa."]);
  });
});
