import assert from "node:assert/strict";
import { test } from "node:test";
import { readShortcut, Shortcuts } from "../src/shortcut.ts";

test("só aceita abrir, falar e parar, e o pedido sai uma vez", () => {
  assert.equal(readShortcut("talk"), "talk");
  assert.equal(readShortcut("open"), "open");
  assert.equal(readShortcut("stop"), "stop");
  assert.equal(readShortcut("exec"), undefined);
  const keys = new Shortcuts();
  assert.deepEqual(keys.take(), {});
  keys.put("talk", 1_000);
  assert.deepEqual(keys.take(1_100), { action: "talk" });
  assert.deepEqual(keys.take(1_200), {});
  keys.put("stop", 1_000);
  assert.deepEqual(keys.take(70_000), {});
});
