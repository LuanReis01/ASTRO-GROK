import type { OpenClawPluginApi } from "openclaw/plugin-sdk/plugin-entry";
import { FOLDER } from "./dav.ts";
import type { Keys } from "./keys.ts";
import { Refused } from "./names.ts";
import type { Vault } from "./vault.ts";

/** O que cabe de uma vez na página, como no pedido ao modelo. */
const PAGE = 60_000;

const MINUTE = 60_000;

/** O que o plugin Remotely Save precisa de saber, numa ligação que ele próprio sabe abrir. O cofre no aparelho tem de se chamar ASTRO. */
export function setupLink(address: string, username: string, password: string): string {
  const settings = {
    serviceType: "webdav",
    webdav: { address, username, password, authType: "basic", manualRecursive: true, depth: "manual_1", remoteBaseDir: FOLDER },
    initRunAfterMilliseconds: 10_000, autoRunEveryMilliseconds: 5 * MINUTE, syncOnSaveAfterMilliseconds: 1000,
    conflictAction: "keep_newer", syncDirection: "bidirectional", protectModifyPercentage: 50, syncConfigDir: false, syncUnderscoreItems: true,
  };
  return `obsidian://remotely-save?func=settings&version=0.5.25&vault=${FOLDER}&data=${encodeURIComponent(JSON.stringify(settings))}`;
}

/** Só a página do dono. A senha de um aparelho só aqui se vê, uma vez, e não passa pelo modelo nem pelo registo. */
export function registerMethods(api: OpenClawPluginApi, vault: Vault, keys: Keys, door: string): void {
  const scope = { scope: "operator.admin" as const };
  const invalid = (message: string) => ({ code: "INVALID_REQUEST", message });
  const view = async () => ({ notes: (await vault.notes()).length, vault: FOLDER, devices: keys.devices });

  api.registerGatewayMethod("astro.notes.get", async ({ respond }) => respond(true, await view()), scope);
  // Só lê o que já está no cofre. Não passa pelo modelo e não marca a conversa.
  api.registerGatewayMethod("astro.notes.vault", async ({ respond }) => respond(true, await vault.graph()), scope);
  api.registerGatewayMethod("astro.notes.note", async ({ params: { path }, respond }) => {
    if (typeof path !== "string") return respond(false, undefined, invalid("Pedido inválido."));
    try {
      const note = await vault.open(path);
      const text = note.text.length > PAGE ? note.text.slice(0, PAGE) : note.text;
      respond(true, { ...note, text, ...(note.text.length > PAGE && { more: true }) });
    } catch (error) {
      if (error instanceof Refused) return respond(false, undefined, invalid(error.message));
      throw error;
    }
  }, scope);
  api.registerGatewayMethod("astro.notes.connect", ({ params: { name }, respond }) => {
    const origin = api.config.gateway?.publicOrigin;
    if (typeof name !== "string" || !name.trim() || name.length > 60) return respond(false, undefined, invalid("Pedido inválido."));
    if (!origin) return respond(false, undefined, invalid("Falta ligar a rede privada na VM."));
    const made = keys.add(name.replace(/\p{C}/gu, "").trim());
    if (!made) return respond(false, undefined, invalid("Já há 10 aparelhos ligados. Desligue um primeiro."));
    const address = `${origin}${door}`;
    respond(true, { id: made.id, address, password: made.password, link: setupLink(address, made.id, made.password) });
  }, scope);
  api.registerGatewayMethod("astro.notes.disconnect", async ({ params: { id }, respond }) => {
    if (typeof id !== "string") return respond(false, undefined, invalid("Pedido inválido."));
    keys.remove(id);
    respond(true, await view());
  }, scope);
}
