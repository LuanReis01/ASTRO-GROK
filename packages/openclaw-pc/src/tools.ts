import { takeDocument, type Find } from "@astro/openclaw-documents/bridge";
import { consumeApproval, keepUndo, type Done } from "@astro/policy";
import { fetchDocument, isDocument, saveDocument } from "./files.ts";
import type { Health } from "./health.ts";
import { PcOff, type Hub } from "./hub.ts";
import type { Island } from "./island.ts";

export const TOOL = "astro_pc";

interface Spec {
  /** Os parâmetros que a ação leva. Os outros são recusados, para a pessoa não autorizar uma coisa e acontecer outra. */
  readonly needs: readonly string[];
  readonly takes?: readonly string[];
  /** Níveis 2 e 3: a política pede a autorização, e aqui exige-se a prova dela. */
  readonly approved?: true;
  /** Traz texto que a pessoa pode não ter escrito, como o nome ou o conteúdo de um ficheiro. */
  readonly outside?: true;
  readonly timeoutMs?: number;
}

export const ACTIONS: Readonly<Record<string, Spec>> = {
  status: { needs: [] },
  health: { needs: [], takes: ["alerts"], timeoutMs: 40_000 },
  list: { needs: [], takes: ["path", "search"], outside: true, timeoutMs: 30_000 },
  read: { needs: ["path"], outside: true },
  open: { needs: ["target"] },
  close: { needs: ["target"] },
  sound: { needs: [], takes: ["volume", "media"] },
  playing: { needs: [], outside: true },
  clipboard: { needs: [], outside: true },
  window: { needs: ["place"], takes: ["target", "monitor"] },
  app_volume: { needs: ["target", "volume"] },
  lock: { needs: [] },
  island: { needs: ["on"] },
  claude: { needs: [], outside: true },
  write: { needs: ["path", "content"], approved: true },
  mkdir: { needs: ["path"], approved: true },
  save: { needs: ["document", "path"], approved: true },
  move: { needs: ["path", "to"], approved: true },
  run: { needs: ["target"], approved: true, outside: true, timeoutMs: 130_000 },
  suspend: { needs: [], approved: true },
  restart: { needs: [], approved: true },
  shutdown: { needs: [], approved: true },
  recycle: { needs: ["path"], approved: true },
};

export interface Session {
  readonly runId?: string | undefined;
  readonly assertCurrent: () => void;
  /** Regista que a conversa leu conteúdo de fora. */
  readonly expose: () => Promise<void>;
}
export interface Conversation extends Session {
  /** A conversa onde fica um documento trazido do PC. */
  readonly sessionKey?: string | undefined;
  readonly find: Find;
}

type Params = Readonly<Record<string, unknown>>;
type Result = Readonly<Record<string, unknown>>;
const UNKNOWN = "o agente do PC não disse como estava. Pode precisar de ser atualizado.";

/** Como se desfaz cada ação, a partir do que se pediu e do que o PC respondeu. Nada, se não mudou coisa nenhuma. */
export function undoOf(hub: Pick<Hub, "call">, action: string, params: Params, result: Result): Pick<Done, "what" | "undo" | "free" | "why"> | undefined {
  const target = String(params["target"] ?? result["window"] ?? "");
  const back = (name: string, given: Params) => async () => { await hub.call(name, given, 20_000); };
  switch (action) {
    case "sound": {
      if (params["volume"] === undefined) return { what: "mexer na música", why: "peça para pausar ou voltar à anterior." };
      const what = "mudar o volume do PC";
      return typeof result["before"] === "number" ? { what, free: true, undo: back("sound", { volume: result["before"] }) } : { what, why: UNKNOWN };
    }
    case "app_volume": {
      const what = `mudar o volume de ${target}`;
      const before = result["before"];
      return typeof before === "number" && before >= 0 ? { what, free: true, undo: back("app_volume", { target: params["target"], volume: before }) } : { what, why: UNKNOWN };
    }
    case "window": {
      const what = `mexer na janela de ${target}`;
      if (typeof result["undo"] === "string") return { what, free: true, undo: back("window", { place: "undo", undo: result["undo"] }) };
      return { what, why: params["place"] === "front" ? "só passou para a frente." : UNKNOWN };
    }
    case "move": return { what: `mover ${String(result["moved"])} para ${String(result["to"])}`, undo: back("move", { path: result["to"], to: result["moved"] }) };
    case "write": case "save": case "mkdir": return { what: `criar ${String(result["created"])}`, why: "peça para mandar para a Reciclagem." };
    case "recycle": return { what: `mandar para a Reciclagem ${String(result["in_recycle_bin"])}`, why: "a pessoa pode restaurar na Reciclagem do Windows." };
    case "open": return { what: `abrir ${target}`, why: "se for uma aplicação, dá para fechar com close." };
    case "close": return { what: `fechar ${target}`, why: "dá para abrir de novo com open." };
    case "run": return { what: `correr a tarefa ${target}`, why: "não sei o que ela mudou." };
    case "lock": case "suspend": case "restart": case "shutdown":
      return { what: { lock: "bloquear o PC", suspend: "suspender o PC", restart: "reiniciar o PC", shutdown: "desligar o PC" }[action], why: "não há como." };
    default: return undefined;
  }
}

const PLACES = ["minimize", "maximize", "restore", "left", "right", "front", "monitor"];
const text = (description: string, extra: object = {}) => ({ type: "string", description, ...extra });

export function check(params: Readonly<Record<string, unknown>>): { action: string; spec: Spec; rest: Record<string, unknown> } {
  const { action, ...rest } = params;
  if (typeof action !== "string" || !Object.hasOwn(ACTIONS, action)) throw new Error("Essa ação não existe.");
  const spec = ACTIONS[action]!;
  const missing = spec.needs.filter((name) => rest[name] === undefined || rest[name] === "");
  if (missing.length) throw new Error(`Falta ${missing.join(" e ")} para ${action}.`);
  const extra = Object.keys(rest).filter((name) => !spec.needs.includes(name) && !spec.takes?.includes(name));
  if (extra.length) throw new Error(`${action} não usa ${extra.join(" nem ")}.`);
  if (action === "sound" && rest["volume"] === undefined && rest["media"] === undefined) throw new Error("Diga volume ou media.");
  if (rest["place"] !== undefined && !PLACES.includes(String(rest["place"]))) throw new Error("place desconhecido.");
  if (rest["monitor"] !== undefined && rest["place"] !== "monitor") throw new Error("O número do monitor só vai com place: monitor.");
  return { action, spec, rest };
}

export function createTool(hub: Hub, session: Conversation, health?: Pick<Health, "alerts" | "setAlerts">, island?: Pick<Island, "on" | "set">) {
  return {
    name: TOOL,
    label: "Agir no PC",
    description: "Faz coisas no PC da pessoa, só quando ela pede. status: se está ligado, e as pastas, aplicações, sites e tarefas autorizadas. "
      + "health: porque está lento, com o processador, a memória, os discos e o que mais gasta. "
      + "list: conteúdo de uma pasta, ou procura por nome com search. read: lê um ficheiro de texto, ou abre um PDF, Word, Excel ou foto. open: abre uma aplicação, um site da lista ou um ficheiro. close: fecha uma aplicação. "
      + "sound: volume geral e música. playing: o que está tocando. clipboard: o texto que a pessoa copiou. app_volume: volume de uma só aplicação. "
      + "window: muda a janela de uma aplicação, ou a que está à frente, sem target. left e right: metade do ecrã. front: traz para a frente. monitor: passa para outro monitor. lock: bloqueia. island: mostra ou esconde o ASTRO no topo do ecrã. claude: se o Claude Code neste PC está trabalhando, parado à espera da pessoa, ou acabou. write: cria um ficheiro de texto novo. mkdir: cria uma pasta vazia. save: guarda no PC um documento desta conversa ou feito por você. move: move ou muda o nome. run: corre uma tarefa da lista. suspend, restart, shutdown. recycle: manda para a Reciclagem. "
      + "Não clica, não escreve nas aplicações e não corre comandos.",
    parameters: {
      type: "object", additionalProperties: false, required: ["action"],
      properties: {
        action: { type: "string", enum: Object.keys(ACTIONS) },
        path: text("Começa pelo nome da pasta autorizada: Documentos/Contas/luz.txt", { maxLength: 400 }),
        to: text("Em move: o caminho novo, completo, com o nome do ficheiro", { maxLength: 400 }),
        search: text("Em list: parte do nome a procurar, também nas subpastas", { maxLength: 100 }),
        target: text("Aplicação, site ou tarefa, pelo nome de status; em open, também o caminho de um ficheiro ou pasta", { maxLength: 400 }),
        document: text("Em save: o id ou o nome do documento", { maxLength: 200 }),
        content: text("Em write: o texto completo", { maxLength: 100_000 }),
        volume: { type: "integer", minimum: 0, maximum: 100 },
        place: { type: "string", enum: PLACES },
        monitor: { type: "integer", minimum: 1, maximum: 16, description: "Com place: monitor. 1 é o principal; sem número, o seguinte" },
        alerts: { type: "boolean", description: "Em health: liga ou desliga os avisos de disco ou memória quase cheios" },
        media: { type: "string", enum: ["play_pause", "next", "previous"] },
        on: { type: "boolean", description: "Em island" },
      },
    },
    catalogMode: "direct-only" as const,
    async execute(toolCallId: string, params: unknown, signal?: AbortSignal) {
      session.assertCurrent();
      const { action, spec, rest } = check((params ?? {}) as Record<string, unknown>);
      if (spec.approved && !consumeApproval(session.runId, toolCallId)) throw new Error("Falta a autorização da pessoa para isto.");
      // Antes de ler: se não se conseguir registar, não se lê.
      if (spec.outside) await session.expose();
      if (typeof rest["alerts"] === "boolean" && health) {
        health.setAlerts(rest["alerts"]);
        return { content: [{ type: "text" as const, text: JSON.stringify({ alerts: rest["alerts"] }) }], details: {} };
      }
      if (action === "island") {
        if (typeof rest["on"] !== "boolean" || !island) throw new Error("on tem de ser true ou false.");
        const before = island.on;
        island.set(rest["on"]);
        keepUndo({ kind: "pc", runId: session.runId, what: `${rest["on"] ? "mostrar" : "esconder"} a ilha no topo da tela`, free: true, undo: async () => island.set(before) });
        return { content: [{ type: "text" as const, text: JSON.stringify({ island: rest["on"] }) }], details: {} };
      }
      let details: unknown;
      const run = async (): Promise<Result> => {
        if (action === "save") return saveDocument(hub, session.find, String(rest["document"]), String(rest["path"]), signal);
        if (action !== "read" || !isDocument(String(rest["path"]))) return (await hub.call(action, rest, spec.timeoutMs ?? 20_000, signal) ?? {}) as Result;
        if (!session.sessionKey) throw new Error("Não dá para abrir documentos aqui.");
        const opened = await takeDocument(session.sessionKey, await fetchDocument(hub, String(rest["path"]), signal));
        if ("refused" in opened) throw new Error(`Não deu para abrir este arquivo. ${opened.refused}`);
        return { document: opened.id, name: opened.name, pages: opened.pages, next: "Ainda não o leu: leia com astro_document_read." };
      };
      try {
        const result = await run();
        const done = undoOf(hub, action, rest, result);
        if (done) keepUndo({ kind: "pc", runId: session.runId, ...done });
        // Só serve para desfazer. Ao modelo não diz nada.
        const { undo: _, before: _before, ...shown } = result;
        details = { ...(Object.keys(shown).length ? shown : { done: true }), ...(action === "health" && health && { alerts: health.alerts }) };
      } catch (error) {
        if (action !== "status" || !(error instanceof PcOff)) throw error;
        details = { on: false, last_seen: hub.lastSeen?.toISOString() ?? null };
      }
      return { content: [{ type: "text" as const, text: JSON.stringify(details) }], details: {} };
    },
  };
}
