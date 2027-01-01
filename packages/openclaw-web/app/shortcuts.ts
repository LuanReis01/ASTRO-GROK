/** Os atalhos do teclado no PC: a página tira o pedido e faz o que ele diz. */
import { isPhone } from "./phone.ts";
import type { Store } from "./store.ts";
import type { Voice } from "./voice/voice.ts";

const EVERY_MS = 400;

export function startShortcuts(store: Store, voice: Voice): void {
  if (isPhone()) return;
  const tick = async () => {
    if (store.get().link.kind !== "online") return;
    const got = await store.read<{ action?: string }>("astro.shortcut.take").catch(() => undefined);
    if (got?.action === "talk") void voice.call();
    if (got?.action === "stop") voice.hush();
  };
  setInterval(() => void tick(), EVERY_MS);
}
