import { join } from "node:path";
import { askAlert } from "@astro/openclaw-agenda/bridge";
import { createExposure } from "@astro/memory/exposure";
import { offerSigns } from "@astro/openclaw-watch/signs";
import { askOwn } from "@astro/memory/bridge";
import { findDocument, type Find } from "@astro/openclaw-documents/bridge";
import { isStopped, offerPrepare } from "@astro/policy";
import { definePluginEntry } from "openclaw/plugin-sdk/plugin-entry";
import pg from "pg";
import { offerPcSteps } from "./bridge.ts";
import { ClaudeWatch } from "./claude.ts";
import { Copy } from "./copy.ts";
import { registerDoor } from "./door.ts";
import { savable } from "./files.ts";
import { Health } from "./health.ts";
import { Hub } from "./hub.ts";
import { Island, readShown } from "./island.ts";
import { Shortcuts } from "./shortcut.ts";
import { look, Network } from "./network.ts";
import { createGuard, createNetworkTool, NETWORK } from "./network-tool.ts";
import { createSteps } from "./steps.ts";
import { createTool, TOOL } from "./tools.ts";

/** De quanto em quanto tempo se vê se o disco ou a memória estão a encher. */
const WATCH_MS = 5 * 60_000;
/** De quanto em quanto tempo se vê se há um aparelho novo na rede de casa. */
const NETWORK_MS = 10 * 60_000;
/** De quanto em quanto tempo se vê se a cópia da memória no PC está atrasada. */
const COPY_MS = 5 * 60_000;
/** De quanto em quanto tempo se vê se o Claude Code no PC acabou ou precisa da pessoa. */
const CLAUDE_MS = 20_000;
/** O OpenClaw pode carregar o plugin mais do que uma vez no mesmo processo: o PC, e o que se sabe dele e da rede, têm de ser os mesmos. */
const KEY = Symbol.for("astro.pc.hub");
const HEALTH = Symbol.for("astro.pc.health");
const HOME = Symbol.for("astro.pc.network");
const COPY = Symbol.for("astro.pc.copy");
const ISLAND = Symbol.for("astro.pc.island");
const SHORTCUTS = Symbol.for("astro.pc.shortcuts");
const CLAUDE = Symbol.for("astro.pc.claude");
const shared = globalThis as { [KEY]?: Hub; [HEALTH]?: Health; [HOME]?: Network; [COPY]?: Copy; [ISLAND]?: Island; [SHORTCUTS]?: Shortcuts; [CLAUDE]?: ClaudeWatch };

const findIn = (sessionKey: string | undefined): Find => (wanted, exact) => sessionKey === undefined ? undefined : findDocument(sessionKey, wanted, exact);

export default definePluginEntry({
  id: "astro-pc",
  name: "ASTRO PC",
  description: "Ações autorizadas no PC, pelo agente do Windows",
  register(api) {
    const dataDir = api.pluginConfig?.["dataDir"];
    if (typeof dataDir !== "string" || !dataDir.startsWith("/")) throw new Error("astro-pc: dataDir tem de ser um caminho absoluto");
    const connectionString = process.env["ASTRO_DATABASE_URL"];
    if (!connectionString) throw new Error("astro-pc: falta a variável ASTRO_DATABASE_URL");
    const hub = (shared[KEY] ??= new Hub(join(dataDir, "computador.json")));
    offerPcSteps(createSteps(hub));
    offerSigns({ pc: () => (hub.name === undefined ? undefined : hub.online) });
    const pool = new pg.Pool({ connectionString, max: 1, connectionTimeoutMillis: 5_000 });
    // Sem isto, uma ligação parada que o servidor feche derruba o Gateway.
    pool.on("error", (error) => api.logger.warn(`astro-pc: ${error.message}`));
    const zone = api.config.agents?.defaults?.userTimezone;
    if (!zone) throw new Error("astro-pc: falta agents.defaults.userTimezone");
    const health = (shared[HEALTH] ??= new Health(join(dataDir, "saude.json"), zone));
    const network = (shared[HOME] ??= new Network(join(dataDir, "rede.json"), zone));
    const copy = (shared[COPY] ??= new Copy(join(dataDir, "copia.json"), hub, () => askOwn().files()));
    const island = (shared[ISLAND] ??= new Island(join(dataDir, "ilha.json")));
    const shortcuts = (shared[SHORTCUTS] ??= new Shortcuts());
    const claude = (shared[CLAUDE] ??= new ClaudeWatch(join(dataDir, "claude.json")));
    const { isExposed, markExposed } = createExposure(pool);
    const guard = createGuard(isExposed);
    registerDoor(api, hub, island, "/astro/pc", process.env["ASTRO_TAILSCALE_SOCKET"] ?? "/run/tailscale/tailscaled.sock", shortcuts);

    // Só a página do dono. Ligá-la põe a memória em texto simples no PC, e por isso não vem ligada.
    api.registerGatewayMethod("astro.pc.copy.get", ({ respond }) => respond(true, copy.view), { scope: "operator.admin" });
    api.registerGatewayMethod("astro.pc.copy.set", async ({ params: { on }, respond }) => {
      if (typeof on !== "boolean") return respond(false, undefined, { code: "INVALID_REQUEST", message: "Pedido inválido." });
      await copy.set(on);
      respond(true, copy.view);
    }, { scope: "operator.admin" });

    // O que a página do dono quer ver no topo do ecrã do PC. Não fica guardado nem no registo.
    api.registerGatewayMethod("astro.island.put", ({ params, respond }) => {
      const shown = readShown(params);
      if (!shown) return respond(false, undefined, { code: "INVALID_REQUEST", message: "Pedido inválido." });
      island.show(shown);
      respond(true, {});
    }, { scope: "operator.admin" });

    // O atalho que o PC acabou de receber. Só a página do dono o tira, e só uma vez.
    api.registerGatewayMethod("astro.shortcut.take", ({ respond }) => respond(true, shortcuts.take()), { scope: "operator.admin" });

    api.registerTool({
      contextVersion: 2,
      create({ senderIsOwner, sessionId, sessionKey, runId, assertInvocationCurrent }) {
        // Sem um PC registado, o modelo nem vê a ferramenta. Uma tarefa agendada não é o dono.
        if (hub.name === undefined || senderIsOwner !== true || sessionId === undefined) return null;
        return createTool(hub, { runId, sessionKey, find: findIn(sessionKey), assertCurrent: assertInvocationCurrent, expose: () => markExposed(sessionId) }, health, island);
      },
    }, { names: [TOOL] });

    api.registerTool({
      contextVersion: 2,
      create({ senderIsOwner, sessionId, runId, assertInvocationCurrent }) {
        if (hub.name === undefined || senderIsOwner !== true || sessionId === undefined) return null;
        return createNetworkTool(hub, network, { runId, assertCurrent: assertInvocationCurrent, expose: () => markExposed(sessionId) });
      },
    }, { names: [NETWORK] });
    api.on("before_tool_call", (event, context) => guard({
      toolName: event.toolName, params: event.params, toolCallId: event.toolCallId, runId: event.runId ?? context.runId,
      sessionId: context.sessionId, senderIsOwner: context.requester?.senderIsOwner,
    }));

    api.registerService({
      id: "astro-pc", apiVersion: 2,
      start: ({ scheduler }) => {
        offerPrepare(TOOL, async (params, sessionKey) => savable(params, findIn(sessionKey)));
        scheduler.schedule({
          id: "saude", delayMs: WATCH_MS, everyMs: WATCH_MS,
          run: async () => {
            if (!hub.online || !health.alerts || isStopped()) return;
            // Um agente por atualizar não conhece o pedido, e o PC pode desligar-se a meio: fica para a próxima.
            const vitals = await hub.call("vitals", {}, 20_000, scheduler.signal).catch(() => undefined);
            for (const text of health.read(vitals)) {
              await askAlert({ title: "PC", text, spoken: text }).catch((error: unknown) => api.logger.warn(`astro-pc: aviso não enviado: ${String(error)}`));
            }
          },
        });
        scheduler.schedule({
          id: "copia", delayMs: 30_000, everyMs: COPY_MS,
          run: async () => { if (!isStopped()) await copy.send(scheduler.signal); },
        });
        scheduler.schedule({
          id: "claude", delayMs: CLAUDE_MS, everyMs: CLAUDE_MS,
          run: async () => {
            if (!hub.online || isStopped()) return;
            const seen = await hub.call("claude", {}, 20_000, scheduler.signal).catch(() => undefined);
            for (const text of claude.read(seen)) {
              await askAlert({ title: "Claude Code", text, spoken: text }).catch((error: unknown) => api.logger.warn(`astro-pc: aviso não enviado: ${String(error)}`));
            }
          },
        });
        scheduler.schedule({
          id: "rede", delayMs: 2 * 60_000, everyMs: NETWORK_MS,
          run: async () => {
            if (!hub.online || isStopped()) return;
            // Pode estar fora de casa, desligar-se a meio ou ter um agente antigo: fica para a próxima.
            const seen = await look(hub).catch(() => undefined) as { home?: boolean } | undefined;
            if (seen?.home !== false) network.learn(seen);
            const text = network.news();
            if (text) await askAlert({ title: "Rede de casa", text, spoken: text }).catch((error: unknown) => api.logger.warn(`astro-pc: aviso não enviado: ${String(error)}`));
          },
        });
      },
      stop: () => { offerPrepare(TOOL, undefined); return pool.end(); },
    });
  },
});
