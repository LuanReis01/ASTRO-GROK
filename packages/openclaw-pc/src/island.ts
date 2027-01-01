import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { HOLD_MS } from "./hub.ts";

/** O que o ASTRO está a fazer na conversa falada. Vazio: nada que se mostre. */
export const MODES = ["", "hearing", "thinking", "speaking", "asks"] as const;
/** Compacta, conversa, o meu dia. Sem isto, a compacta. */
export const LAYOUTS = ["compact", "talk", "day"] as const;
export interface Shown {
  readonly mode: typeof MODES[number];
  readonly text: string;
  readonly layout: typeof LAYOUTS[number];
  readonly day: string;
}
/** O que o PC recebe. `v` diz-lhe o que já tem. */
export interface View extends Shown { readonly v: string }

const NONE: Shown = { mode: "", text: "", layout: "compact", day: "" };
const MOST = 300;
const MOST_DAY = 400;
/** A página repete o que mostra de 20 em 20 segundos. Sem isso, fechou-se a meio, e o PC não pode ficar com a ilha à vista. */
const LOST_MS = 75_000;

const clean = (text: string, most: number) => Array.from(text.replace(/[\p{Cc}\p{Cf}\s]+/gu, " ").trim()).slice(0, most).join("");

/** Lê o que a página manda. O texto vai para o ecrã tal como está, sem quebras nem caracteres invisíveis. */
export function readShown(params: Readonly<Record<string, unknown>>): Shown | undefined {
  const { mode, text, layout, day } = params;
  if (!MODES.includes(mode as Shown["mode"]) || typeof text !== "string") return undefined;
  if (layout !== undefined && !LAYOUTS.includes(layout as Shown["layout"])) return undefined;
  if (day !== undefined && typeof day !== "string") return undefined;
  if (mode === "") return NONE;
  return {
    mode: mode as Shown["mode"],
    text: clean(text, MOST),
    layout: (layout as Shown["layout"] | undefined) ?? "compact",
    day: typeof day === "string" ? clean(day, MOST_DAY) : "",
  };
}

/** A ilha no topo do ecrã do PC. O que lá aparece só existe em memória; no ficheiro fica apenas se está ligada. */
export class Island {
  readonly #file: string;
  readonly #hold: number;
  /** Diferente a cada arranque, para o PC não confundir versões. */
  readonly #boot = randomBytes(6).toString("hex");
  #count = 0;
  #on = true;
  #shown = NONE;
  #lost: ReturnType<typeof setTimeout> | undefined;
  #waiting: (() => void) | undefined;

  constructor(file: string, hold = HOLD_MS) {
    this.#file = file;
    this.#hold = hold;
    try {
      this.#on = (JSON.parse(readFileSync(file, "utf8")) as { on?: unknown }).on !== false;
    } catch { /* Ainda ninguém a desligou. */ }
  }

  get on(): boolean { return this.#on; }
  get view(): View { return { v: `${this.#boot}-${this.#count}`, ...this.#shown }; }

  set(on: boolean): void {
    mkdirSync(dirname(this.#file), { recursive: true, mode: 0o700 });
    writeFileSync(`${this.#file}.novo`, JSON.stringify({ on }), { mode: 0o600 });
    renameSync(`${this.#file}.novo`, this.#file);
    this.#on = on;
    if (!on) this.#change(NONE);
  }

  show(shown: Shown): void {
    if (!this.#on) return;
    clearTimeout(this.#lost);
    if (shown.mode !== "") {
      this.#lost = setTimeout(() => this.#change(NONE), LOST_MS);
      this.#lost.unref();
    }
    this.#change(shown);
  }

  /** Responde logo se houver algo que o PC ainda não tem. Se não, espera que mude. */
  next(has: unknown, gone: AbortSignal): Promise<View> {
    // Uma ligação nova substitui a anterior, que pode ter ficado pendurada.
    this.#waiting?.();
    if (has !== this.view.v || gone.aborted) return Promise.resolve(this.view);
    return new Promise((ok) => {
      const end = () => {
        clearTimeout(timer);
        gone.removeEventListener("abort", end);
        if (this.#waiting === end) this.#waiting = undefined;
        ok(this.view);
      };
      const timer = setTimeout(end, this.#hold);
      gone.addEventListener("abort", end);
      this.#waiting = end;
    });
  }

  #change(shown: Shown): void {
    if (shown.mode === this.#shown.mode && shown.text === this.#shown.text && shown.layout === this.#shown.layout && shown.day === this.#shown.day) return;
    this.#shown = shown;
    this.#count += 1;
    this.#waiting?.();
  }
}
