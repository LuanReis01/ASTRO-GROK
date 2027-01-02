import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

export const CLAUDE_STATES = ["running", "waiting", "done"] as const;
export type ClaudeState = typeof CLAUDE_STATES[number];

export interface ClaudeSession {
  readonly id: string;
  readonly project: string;
  readonly state: ClaudeState;
}

export interface ClaudeView {
  readonly running: boolean;
  readonly sessions: readonly ClaudeSession[];
}

const NAME = /^[\p{L}\p{N} ._-]{1,80}$/u;
const ID = /^[\w.-]{1,80}$/;

/** Lê o que o PC diz do Claude Code. Nomes estranhos ficam de fora. */
export function readClaude(answer: unknown): ClaudeView | undefined {
  if (!answer || typeof answer !== "object") return undefined;
  const { running, sessions } = answer as { running?: unknown; sessions?: unknown };
  if (typeof running !== "boolean") return undefined;
  const list = Array.isArray(sessions) ? sessions : sessions && typeof sessions === "object" ? [sessions] : undefined;
  if (!list) return undefined;
  const seen: ClaudeSession[] = [];
  for (const one of list.slice(0, 20)) {
    if (!one || typeof one !== "object") continue;
    const { id, project, state } = one as Record<string, unknown>;
    if (typeof id !== "string" || !ID.test(id) || typeof project !== "string" || !NAME.test(project) || !CLAUDE_STATES.includes(state as ClaudeState)) continue;
    seen.push({ id, project, state: state as ClaudeState });
  }
  return { running, sessions: seen };
}

interface Seen { readonly state: ClaudeState; readonly project: string }
interface Kept { readonly sessions: Record<string, Seen> }

/** Avisa quando uma sessão acaba ou fica à espera da pessoa. A primeira leitura só guarda o estado. */
export class ClaudeWatch {
  readonly #file: string;
  #kept: Kept;
  #ready = false;

  constructor(file: string) {
    this.#file = file;
    try {
      const saved = JSON.parse(readFileSync(file, "utf8")) as Partial<Kept>;
      this.#kept = { sessions: readKept(saved.sessions) };
      this.#ready = true;
    } catch {
      this.#kept = { sessions: {} };
    }
  }

  read(answer: unknown): string[] {
    const view = readClaude(answer);
    if (!view) return [];
    const now: Record<string, Seen> = {};
    for (const one of view.sessions) now[one.id] = { state: one.state, project: one.project };
    const alerts: string[] = [];
    if (this.#ready) {
      for (const one of view.sessions) {
        const before = this.#kept.sessions[one.id];
        if (one.state === "waiting" && before?.state !== "waiting") alerts.push(`O Claude Code precisa de você em ${one.project}.`);
        if (one.state === "done" && before !== undefined && before.state !== "done") alerts.push(`O Claude Code acabou em ${one.project}.`);
      }
      for (const [id, before] of Object.entries(this.#kept.sessions)) {
        if (before.state !== "done" && now[id] === undefined) alerts.push(`O Claude Code acabou em ${before.project}.`);
      }
    }
    this.#kept = { sessions: now };
    this.#ready = true;
    this.#save();
    return alerts;
  }

  #save(): void {
    mkdirSync(dirname(this.#file), { recursive: true, mode: 0o700 });
    writeFileSync(`${this.#file}.novo`, JSON.stringify(this.#kept), { mode: 0o600 });
    renameSync(`${this.#file}.novo`, this.#file);
  }
}

function readKept(value: unknown): Record<string, Seen> {
  if (!value || typeof value !== "object") return {};
  const kept: Record<string, Seen> = {};
  for (const [id, one] of Object.entries(value as Record<string, unknown>)) {
    if (!ID.test(id) || !one || typeof one !== "object") continue;
    const { state, project } = one as Record<string, unknown>;
    if (!CLAUDE_STATES.includes(state as ClaudeState) || typeof project !== "string" || !NAME.test(project)) continue;
    kept[id] = { state: state as ClaudeState, project };
  }
  return kept;
}
