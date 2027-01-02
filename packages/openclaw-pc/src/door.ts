import type { IncomingMessage, ServerResponse } from "node:http";
import { sameOwner } from "@astro/openclaw-web/owner";
import type { OpenClawPluginApi } from "openclaw/plugin-sdk/plugin-entry";
import type { Answer, Hub } from "./hub.ts";
import type { Island } from "./island.ts";
import { readShortcut, type Shortcuts } from "./shortcut.ts";

const MAX_BODY = 1_000_000;
const PER_MINUTE = 10;

async function read(req: IncomingMessage): Promise<Record<string, unknown>> {
  const parts: Buffer[] = [];
  let size = 0;
  for await (const part of req as AsyncIterable<Buffer>) {
    size += part.length;
    if (size > MAX_BODY) throw new Error("resposta grande demais");
    parts.push(part);
  }
  const body: unknown = JSON.parse(Buffer.concat(parts).toString("utf8") || "{}");
  return typeof body === "object" && body !== null ? body as Record<string, unknown> : {};
}

function answerOf(value: unknown): Answer | undefined {
  const { id, ok, result, error } = (value ?? {}) as Record<string, unknown>;
  if (typeof id !== "string" || typeof ok !== "boolean") return undefined;
  return { id, ok, result, ...(typeof error === "string" && { error: error.slice(0, 500) }) };
}

/**
 * Por onde o agente do Windows fala com o ASTRO. É sempre o PC a ligar para fora, por isso nada
 * escuta no PC. `registar` só serve aparelhos da conta Tailscale do dono; o resto pede a chave dada ali.
 */
export function registerDoor(api: OpenClawPluginApi, hub: Hub, island: Island, path: string, socket: string, shortcuts?: Shortcuts): void {
  let window = 0;
  let count = 0;
  const route = (name: string, handle: (req: IncomingMessage, res: ServerResponse) => Promise<{ status: number; body?: object | undefined }>) =>
    api.registerHttpRoute({
      path: `${path}/${name}`, match: "exact", auth: "plugin",
      handler: async (req: IncomingMessage, res: ServerResponse) => {
        const { status, body } = req.method === "POST"
          ? await handle(req, res).catch((error: unknown) => {
            api.logger.warn(`astro-pc: pedido recusado (${error instanceof Error ? error.message : String(error)})`);
            return { status: 400, body: undefined };
          })
          : { status: 405, body: undefined };
        if (res.destroyed) return true;
        if (!req.complete) res.setHeader("connection", "close");
        res.writeHead(status, { "cache-control": "no-store", ...(body && { "content-type": "application/json; charset=utf-8" }) });
        res.end(body && JSON.stringify(body));
        return true;
      },
    });

  route("registar", async (req) => {
    const minute = Math.floor(Date.now() / 60_000);
    if (minute !== window) [window, count] = [minute, 0];
    if (++count > PER_MINUTE) return { status: 429 };
    if (!await sameOwner(req, socket)) return { status: 403 };
    const { name } = await read(req);
    if (typeof name !== "string" || !/^[\p{L}\p{N} ._-]{1,60}$/u.test(name)) return { status: 400 };
    const key = hub.register(name);
    api.logger.info("astro-pc: registado o PC do dono");
    return { status: 200, body: { key } };
  });

  const known = (req: IncomingMessage) => {
    const key = /^Bearer ([\w-]{20,100})$/.exec(req.headers.authorization ?? "")?.[1];
    return key !== undefined && hub.knows(key);
  };

  route("continuar", async (req) => {
    if (!known(req)) return { status: 401 };
    return { status: hub.wanted(String((await read(req))["id"])) ? 204 : 410 };
  });

  route("esperar", async (req, res) => {
    if (!known(req)) return { status: 401 };
    const body = await read(req);
    const answer = answerOf(body["answer"]);
    if (body["leaving"] === true) {
      hub.leave(answer);
      return { status: 204 };
    }
    const gone = new AbortController();
    res.once("close", () => gone.abort());
    const order = await hub.next(answer, gone.signal);
    return order ? { status: 200, body: order } : { status: 204 };
  });

  // À parte das ordens: uma tarefa demorada não pode atrasar o que se vê no ecrã.
  route("ilha", async (req, res) => {
    if (!known(req)) return { status: 401 };
    const { v } = await read(req);
    const gone = new AbortController();
    res.once("close", () => gone.abort());
    return { status: 200, body: await island.next(v, gone.signal) };
  });

  // A janela flutuante lê o estado sem tirar a vez à ilha.
  route("janela", async (req) => {
    if (!known(req)) return { status: 401 };
    await read(req);
    return { status: 200, body: island.view };
  });

  // O PC diz que a pessoa carregou num atalho. A página vem buscar o pedido.
  route("atalho", async (req) => {
    if (!known(req)) return { status: 401 };
    const action = readShortcut((await read(req))["action"]);
    if (!action || !shortcuts) return { status: 400 };
    shortcuts.put(action);
    return { status: 204 };
  });
}
