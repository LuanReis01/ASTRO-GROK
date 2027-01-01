/** Atalhos do teclado no PC: abrir o ASTRO, falar e parar. O pedido só existe em memória. */
export const SHORTCUTS = ["open", "talk", "stop"] as const;
export type Shortcut = typeof SHORTCUTS[number];

const KEEP_MS = 60_000;

export function readShortcut(value: unknown): Shortcut | undefined {
  return SHORTCUTS.includes(value as Shortcut) ? value as Shortcut : undefined;
}

export class Shortcuts {
  #action: Shortcut | undefined;
  #at = 0;

  put(action: Shortcut, now = Date.now()): void {
    this.#action = action;
    this.#at = now;
  }

  /** A página tira o pedido. Passado o prazo, já não serve: a pessoa carregou e seguiu. */
  take(now = Date.now()): { action?: Shortcut } {
    const action = this.#action;
    this.#action = undefined;
    if (!action || now - this.#at > KEEP_MS) return {};
    return { action };
  }
}
