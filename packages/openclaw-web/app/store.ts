import { GatewayProtocolRequestError, mergeChatStreamMessage, type EventFrame } from "@openclaw/gateway-client/browser";
import { Connection, SCOPES } from "./connection.ts";
import { asIdentity, loadDevice, saveToken } from "./device.ts";
import { defaultRequest, FileProblem, MAX_FILES, NOT_SENT, prepare, type Attached, type Doc } from "./files.ts";
import { enter, pairBrowser, type PairingFailure } from "./pairing.ts";
import { fetchStream } from "./stream.ts";
import { isNotice, liveText, mergeTail, readText, toEntries, type Entry } from "./transcript.ts";
import { MODEL, SIZE, type Personal } from "./voice/personal.ts";
import { isStopAll } from "./voice/words.ts";
import { isPhone } from "./phone.ts";
import type { Draft } from "./drafts.ts";
import { needsPlace, place } from "./where.ts";
import { continues, FAILURE, FAILURES, isCut, refusal, type Refusal } from "./words.ts";

export type Link =
  | { readonly kind: "starting" | "online" | "offline" }
  | { readonly kind: "unpaired"; readonly failure?: PairingFailure }
  | { readonly kind: "pairing"; readonly code?: string }
  | { readonly kind: "refused"; readonly reason: string };

/** Como o Obsidian de um aparelho chega às notas. */
export interface NotesLink { readonly id: string; readonly link: string }

export interface Chat {
  readonly key: string;
  readonly title: string;
  readonly time: number;
  readonly busy: boolean;
  /** O resumo automático, quando a conversa já acabou. */
  readonly summary?: string;
  /** O trecho que a procura encontrou no que se disse. */
  readonly snippet?: string;
}

/** O princípio de um pedido que a pessoa continuou depois de uma pausa, e o envio que o levou. */
interface Before { readonly text: string; readonly after: string }

export interface Outgoing {
  readonly id: string;
  readonly text: string;
  readonly docs: readonly Doc[];
  readonly failed: boolean;
  /** O que a pessoa disse logo antes, se isto for a continuação. */
  readonly before?: Before | undefined;
  /** A conversa a que se destina. Numa nova, só se sabe depois de criada. */
  chat?: string;
}

export interface Run {
  readonly id: string;
  readonly text: string;
}

export interface Approval {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly toolName: string | null;
  readonly toolCallId: string | undefined;
  /** O nível 3 só se autoriza com o PIN. */
  readonly level: 2 | 3;
  readonly answering: boolean;
  /** A conversa que o pediu. */
  readonly chat: string | undefined;
  /** O envio a que se estava a responder. */
  readonly run: string | undefined;
}

/** Um pedido a que ninguém respondeu a tempo. */
export interface Later {
  readonly id: string;
  readonly toolName: string;
  readonly description: string;
  readonly level: 1 | 2 | 3;
  readonly askedAt: number;
}

/** O que o plugin da política diz de si (packages/openclaw-plugin/src/methods.ts). */
export interface Safety {
  readonly stopped: boolean;
  /** Já há um PIN criado. */
  readonly pin: boolean;
  readonly later: readonly Later[];
}

/** Como o plugin da casa descreve a ligação de uma conta (packages/openclaw-home/src/link.ts). */
export interface HomeLink {
  readonly account: "smartlife" | "alexa";
  readonly step: "code" | "scan" | "login" | "working" | "done";
  readonly problem?: string;
  readonly qr?: readonly string[];
  readonly found?: readonly string[];
}

export interface State {
  readonly link: Link;
  readonly chats: readonly Chat[];
  /** Sem chave, é uma conversa nova que ainda não foi enviada. */
  readonly current: string | undefined;
  readonly loading: boolean;
  readonly entries: readonly Entry[];
  /** Por onde continuar a ler para trás. */
  readonly older: number | undefined;
  readonly outgoing: readonly Outgoing[];
  readonly run: Run | undefined;
  readonly problem: string | undefined;
  readonly approvals: readonly Approval[];
  /** Os documentos desta conversa. */
  readonly documents: readonly Doc[];
  /** As mensagens que o ASTRO deixou prontas nesta conversa. */
  readonly drafts: readonly Draft[];
  /** Os que vão com a próxima mensagem, escrita ou falada. */
  readonly attached: readonly Attached[];
  /** Uma conta de aparelhos de casa que se está a ligar nesta conversa. */
  readonly homeLink: HomeLink | undefined;
  /** O que se aprendeu da voz do dono, neste ou noutro aparelho. */
  readonly personal: Personal | undefined;
  /** Até chegar, não se sabe se o ASTRO está parado. */
  readonly safety: Safety | undefined;
}

/** O que se ouviu numa gravação, e como é a voz de quem falou, em números, se falou o bastante. */
export interface Transcript {
  readonly text: string;
  readonly voice: Float32Array | undefined;
}

/** O que se sabe de uma resposta a chegar, para quem a acompanha de fora do ecrã. */
export interface Reply {
  /** O mesmo identificador do envio. Um pedido de autorização não o traz. */
  readonly id?: string;
  /** O texto todo até agora. */
  readonly text?: string;
  readonly done?: boolean;
  readonly problem?: string;
  readonly needsApproval?: Approval;
}

/** O que aconteceu depois de carregar num botão. Sem `problem`, ficou feito. */
export interface Acted { readonly problem?: string; readonly details?: unknown }

/** Uma pergunta respondida ao lado, numa conversa à parte, enquanto o Claude ainda responde à anterior. */
interface Aside {
  readonly key: string;
  readonly id: string;
  readonly parent: string;
  readonly question: string;
  stream: unknown;
  /** O que já chegou. Entre passos, o Gateway limpa-o. */
  text: string;
}

interface HistoryPage {
  readonly messages?: unknown;
  readonly hasMore?: boolean;
  readonly nextOffset?: number | null;
  readonly inFlightRun?: { readonly runId: string; readonly text?: string };
}

interface ChatEvent {
  readonly runId: string;
  readonly sessionKey: string;
  readonly state: "status" | "delta" | "final" | "aborted" | "error";
  readonly message?: unknown;
  readonly deltaText?: string;
  readonly replace?: boolean;
  readonly errorKind?: string;
}

interface ApprovalRecord {
  readonly id: string;
  readonly expiresAtMs: number;
  readonly request: { readonly title: string; readonly description: string; readonly severity?: string | null; readonly toolName?: string | null; readonly toolCallId?: string | null; readonly sessionKey?: string | null; readonly runId?: string | null };
}

interface SessionRow {
  readonly key: string;
  readonly displayName?: string;
  readonly derivedTitle?: string;
  readonly isMain?: boolean;
  readonly lastInteractionAt?: number;
  readonly updatedAt?: number | null;
  readonly hasActiveRun?: boolean;
}

/** Como o servidor guarda um treino: os pesos vão em base64. */
interface SavedPersonal {
  readonly personal: Omit<Personal, "weights"> & { readonly weights: string } | null;
}

const pack = (weights: Float32Array) => btoa(String.fromCharCode(...new Uint8Array(weights.slice().buffer)));
const unpack = (text: string) => new Float32Array(Uint8Array.from(atob(text), (c) => c.charCodeAt(0)).buffer);

const PAGE = 60;
const EARLY_TRIES = 8;
const EARLY_RETRY_MS = 5_000;
/** Depois de um fim sem texto, tempo para chegar o que o traz. */
const EMPTY_END_MS = 2_000;
/** Sem o Gateway confirmar um envio neste tempo, vê-se se a ligação ainda está viva. */
const SLOW_SEND_MS = 4_000;
/** Durante quanto tempo se insiste num envio que a rede cortou. */
const RESEND_MS = 60_000;
/** Uma resposta que se perdeu há mais tempo do que isto fica só escrita: já ninguém está à espera de a ouvir. */
const STALE_MS = 2 * 60_000;
/** Quanto se espera pela rede para pedir outra vez uma frase de que não chegou nada. */
const SPEAK_AGAIN_MS = 10_000;
/** Uma rotina da casa pode ter muitos passos. */
const ACT_MS = 60_000;
const LIST = {
  limit: 100, sortBy: "lastInteractionAt", includeDerivedTitles: true, excludeCron: true, excludeSubagents: true, excludeSystem: true,
};

const toChat = (row: SessionRow): Chat => ({
  key: row.key,
  title: row.isMain ? "Conversa principal" : row.displayName ?? row.derivedTitle ?? "Conversa sem título",
  time: row.lastInteractionAt ?? row.updatedAt ?? 0,
  busy: row.hasActiveRun === true,
});

const toApproval = ({ id, request }: ApprovalRecord): Approval => ({
  id, title: request.title, description: request.description, toolName: request.toolName ?? null, toolCallId: request.toolCallId ?? undefined,
  level: request.severity === "critical" ? 3 : 2, answering: false, chat: request.sessionKey ?? undefined, run: request.runId ?? undefined,
});

/** Junta vários avisos seguidos numa só leitura. */
function soon(work: () => void, ms: number) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return () => {
    clearTimeout(timer);
    timer = setTimeout(work, ms);
  };
}

/** Não aparecem na lista: vivem enquanto dura a pergunta. */
const ASIDE = /^agent:[^:]+:aparte-/;
const listed = (rows: readonly SessionRow[]): Chat[] => rows.filter(({ key }) => !ASIDE.test(key)).map(toChat);

const keyInAddress = () => decodeURIComponent(location.hash.replace(/^#\/?/, "")) || undefined;

/** O estado da página. O histórico é sempre o do Gateway; aqui só vive o que ele ainda não tem. */
export class Store {
  #state: State = {
    link: { kind: "starting" }, chats: [], current: undefined, loading: true, entries: [], older: undefined,
    outgoing: [], run: undefined, problem: undefined, approvals: [], documents: [], drafts: [], attached: [],
    homeLink: undefined, personal: undefined, safety: undefined,
  };
  readonly #watchers = new Set<() => void>();
  readonly #followers = new Set<(reply: Reply) => void>();
  /** Quem diz as notícias em voz alta. */
  readonly #newsHearers = new Set<(text: string, id?: string) => void>();
  readonly #connection: Connection;
  #pairing: AbortController | undefined;
  #stream: unknown;
  readonly #uploads = new Map<string, Promise<void>>();
  /** Já se escolheu a conversa com que a página abre. */
  #opened = false;
  /** Muda a cada leitura do histórico, para deitar fora as respostas atrasadas. */
  #reading = 0;
  /** Envios desta página ainda sem fim, e quando saíram. */
  readonly #unfinished = new Map<string, number>();
  readonly #asides = new Map<string, Aside>();
  /** Podem ter-se perdido acontecimentos: a próxima leitura diz o que falta a quem acompanha as respostas. */
  #missed = false;
  readonly #readSoon = soon(() => void this.#readTail(), 120);
  readonly #homeLinkSoon = soon(() => { if (this.#state.current) void this.#readHomeLink(this.#state.current); }, 1000);
  readonly #listSoon = soon(() => void this.#readChats(), 300);

  constructor() {
    this.#connection = new Connection({
      online: () => void this.#online(),
      offline: () => {
        const { kind } = this.#state.link;
        if (kind === "online" || kind === "starting") this.#set({ link: { kind: "offline" } });
      },
      unpaired: () => void saveToken(undefined).then(() => this.#enter()),
      refused: (reason) => this.#set({ link: { kind: "refused", reason } }),
      event: (frame) => this.#event(frame),
      gap: () => { this.#readSoon(); this.#listSoon(); void this.readSafety(); },
    });
  }

  readonly get = (): State => this.#state;
  readonly watch = (watcher: () => void) => {
    this.#watchers.add(watcher);
    return () => { this.#watchers.delete(watcher); };
  };

  follow(follower: (reply: Reply) => void): void { this.#followers.add(follower); }

  onNews(hear: (text: string, id?: string) => void): void { this.#newsHearers.add(hear); }

  #tell(reply: Reply): void {
    if (reply.done && reply.id !== undefined) this.#unfinished.delete(reply.id);
    for (const follower of this.#followers) follower(reply);
  }

  #set(change: Partial<State>): void {
    this.#state = { ...this.#state, ...change };
    for (const watcher of this.#watchers) watcher();
  }

  async start(): Promise<void> {
    addEventListener("hashchange", () => {
      const key = keyInAddress();
      if (key !== this.#state.current) this.open(key);
    });
    const wake = () => {
      const { kind } = this.#state.link;
      if (document.visibilityState === "visible" && (kind === "online" || kind === "offline")) void this.#connection.check();
    };
    document.addEventListener("visibilitychange", wake);
    addEventListener("online", wake);
    try {
      if ((await loadDevice()).token) this.#connection.start();
      else await this.#enter();
    } catch (error) {
      console.error(error);
      this.#set({ link: { kind: "refused", reason: "device" } });
    }
  }

  // --- Ligar este navegador ---

  /** Entra sem código, se este aparelho for do dono. Se não for, ou se algum passo falhar, mostra o ecrã do código. */
  async #enter(): Promise<void> {
    if (!await enter()) return this.#set({ link: { kind: "unpaired" } });
    this.#set({ link: { kind: "starting" } });
    const cancel = new AbortController();
    const result = await this.#collect((code) => void enter(code).then((approved) => { if (!approved) cancel.abort(); }), cancel.signal);
    if (result !== "paired") this.#set({ link: { kind: "unpaired" } });
  }

  async pair(): Promise<void> {
    this.#pairing?.abort();
    const { signal } = (this.#pairing = new AbortController());
    this.#set({ link: { kind: "pairing" } });
    const result = await this.#collect((code) => this.#set({ link: { kind: "pairing", code } }), signal);
    if (result !== "paired" && !signal.aborted) this.#set({ link: { kind: "unpaired", failure: result } });
  }

  /** Pede um código, espera que o aprovem e liga-se. */
  async #collect(show: (code: string) => void, signal: AbortSignal): Promise<PairingFailure | "paired"> {
    const result = await pairBrowser(asIdentity(await loadDevice()), show, signal);
    if (result.kind === "failed") return result.reason;
    if (signal.aborted) return "unavailable";
    const { token, scopes } = result.token;
    await saveToken({ token, scopes: scopes.filter((scope) => SCOPES.includes(scope)) });
    this.#set({ link: { kind: "starting" } });
    this.#connection.start();
    return "paired";
  }

  // --- Ler ---

  async #online(): Promise<void> {
    try {
      const [{ list }, approvals] = await Promise.all([
        this.#connection.request<{ list: { sessions: SessionRow[] } }>("sessions.subscribe", LIST),
        this.#connection.request<ApprovalRecord[]>("plugin.approval.list", {}),
      ]);
      const chats = await this.#withTalks(listed(list.sessions));
      this.#set({ link: { kind: "online" }, chats, approvals: approvals.map((record) => this.#watchApproval(record)) });
      void this.readPersonal();
      void this.readSafety();
      // Ao abrir, continua na conversa mais recente, venha ela de que dispositivo vier.
      if (!this.#opened) {
        this.#opened = true;
        this.open(keyInAddress() ?? chats[0]?.key);
      } else if (this.#state.current) {
        this.#missed = true;
        await this.#follow(this.#state.current);
      }
    } catch (error) {
      console.error(error);
      this.#connection.renew();
    }
  }

  open(key: string | undefined): void {
    const hash = key ? `#/${encodeURIComponent(key)}` : "";
    if (location.hash !== hash) history.pushState(null, "", hash || location.pathname);
    const previous = this.#state.current;
    this.#reading += 1;
    this.#stream = undefined;
    this.#set({ current: key, loading: key !== undefined, entries: [], older: undefined, outgoing: [], documents: [], drafts: [], homeLink: undefined, run: undefined, problem: undefined });
    if (previous && previous !== key) this.#connection.request("sessions.messages.unsubscribe", { key: previous }).catch(() => {});
    if (key) void this.#follow(key);
  }

  async #follow(key: string): Promise<void> {
    await this.#connection.request("sessions.messages.subscribe", { key }).catch((error: unknown) => console.error(error));
    if (this.#state.current === key) await this.#readTail();
  }

  async #readChats(): Promise<void> {
    const list = await this.#connection.request<{ sessions: SessionRow[] }>("sessions.list", LIST).catch(() => undefined);
    if (list) this.#set({ chats: await this.#withTalks(listed(list.sessions)) });
  }

  async #withTalks(chats: Chat[]): Promise<Chat[]> {
    const listedTalks = await this.#connection.request<{ talks: Array<{ key: string; summary: string }> }>("astro.talks.list", {}).catch(() => undefined);
    if (!listedTalks) return chats;
    const summaries = new Map(listedTalks.talks.map(({ key, summary }) => [key, summary]));
    return chats.map((chat) => {
      const summary = summaries.get(chat.key);
      return summary ? { ...chat, summary } : chat;
    });
  }

  /** Procura no que se disse, não só no título. Sem resposta, a página fica com o título e o resumo. */
  async searchTalks(query: string): Promise<Chat[]> {
    const wanted = query.trim().slice(0, 4096);
    if (!wanted) return [];
    const found = await this.#connection.request<{
      results: Array<{ sessionKey: string; snippet: string; timestamp: number }>;
      sessions?: SessionRow[];
    }>("sessions.search", {
      query: wanted, limit: 25, scope: { excludeCron: true, excludeSubagents: true, excludeSystem: true },
    }, 20_000).catch(() => undefined);
    if (!found) return [];
    const rows = new Map((found.sessions ?? []).map((row) => [row.key, row]));
    const seen = new Set<string>();
    const chats: Chat[] = [];
    for (const hit of found.results) {
      if (ASIDE.test(hit.sessionKey) || seen.has(hit.sessionKey)) continue;
      seen.add(hit.sessionKey);
      const known = this.#state.chats.find((chat) => chat.key === hit.sessionKey);
      const row = rows.get(hit.sessionKey);
      chats.push({ ...(known ?? (row ? toChat(row) : { key: hit.sessionKey, title: "Conversa", time: hit.timestamp, busy: false })), snippet: hit.snippet });
    }
    return chats;
  }

  async #readTail(): Promise<void> {
    const key = this.#state.current;
    if (!key) return;
    const reading = ++this.#reading;
    void this.#readDocuments(key);
    void this.#readHomeLink(key);
    let page: HistoryPage;
    try {
      page = await this.#connection.request<HistoryPage>("chat.history", { sessionKey: key, limit: PAGE });
    } catch (error) {
      if (reading === this.#reading && this.#state.link.kind === "online") {
        console.error(error);
        this.#set({ loading: false, problem: "Não consegui carregar esta conversa." });
      }
      return;
    }
    if (reading !== this.#reading) return;

    const { entries, older, outgoing, run } = this.#state;
    const tail = toEntries(page.messages);
    const merged = mergeTail(entries, tail);
    const saved = new Set(merged.map((entry) => entry.sendId));
    const live = page.inFlightRun;
    if (!live) this.#stream = undefined;
    this.#set({
      loading: false,
      entries: merged,
      // Se já se leu mais para trás, o ponto de continuação é o dessa leitura.
      older: merged.length > tail.length ? older : page.hasMore ? page.nextOffset ?? undefined : undefined,
      outgoing: outgoing.filter(({ id }) => !saved.has(id)),
      run: live && { id: live.runId, text: liveText(live.text ?? "", run?.id === live.runId ? run.text : "", merged.at(-1)) },
    });
    if (this.#missed) this.#catchUp(merged, live?.runId, live?.text);
  }

  /** O fim de uma resposta pode ter passado com o ecrã apagado. Sem isto, a voz ficava à espera dele para sempre. */
  #catchUp(entries: readonly Entry[], live: string | undefined, text: string | undefined): void {
    this.#missed = false;
    for (const aside of this.#asides.values()) void this.#checkAside(aside);
    for (const [id, sent] of this.#unfinished) {
      if (id === live) {
        if (text) this.#tell({ id, text });
        continue;
      }
      const from = entries.findIndex((entry) => entry.sendId === id);
      if (from < 0) continue;
      const next = entries.findIndex((entry, i) => i > from && entry.role !== "assistant");
      const said = entries.slice(from + 1, next < 0 ? undefined : next).map((entry) => entry.text).join("\n\n");
      this.#tell({ id, done: true, ...(said && Date.now() - sent < STALE_MS && { text: said }) });
    }
  }

  /** Espera por uma ligação que responda. */
  async #reach(ms: number): Promise<boolean> {
    const { kind } = this.#state.link;
    if (kind === "online" || kind === "offline") await this.#connection.check();
    if (this.#state.link.kind === "online") return true;
    return new Promise((ok) => {
      const stop = this.watch(() => { if (this.#state.link.kind === "online") end(true); });
      const timer = setTimeout(() => end(false), ms);
      const end = (reached: boolean) => { stop(); clearTimeout(timer); ok(reached); };
    });
  }

  async #readDrafts(key: string): Promise<void> {
    const found = await this.#connection.request<{ drafts: Draft[] }>("astro.messages.list", { sessionKey: key }).catch(() => undefined);
    if (found && this.#state.current === key && JSON.stringify(found.drafts) !== JSON.stringify(this.#state.drafts)) this.#set({ drafts: found.drafts });
  }

  async #readDocuments(key: string, tries = EARLY_TRIES): Promise<void> {
    if (tries === EARLY_TRIES) void this.#readDrafts(key);
    // Sem isto, a conversa lê-se na mesma, sem os nomes dos ficheiros.
    const found = await this.#connection.request<{ documents: Doc[] }>("astro.documents.list", { sessionKey: key }).catch(() => undefined);
    if (!found && tries > 1 && this.#state.current === key) setTimeout(() => void this.#readDocuments(key, tries - 1), EARLY_RETRY_MS);
    if (found && this.#state.current === key && JSON.stringify(found.documents) !== JSON.stringify(this.#state.documents)) this.#set({ documents: found.documents });
  }

  // --- Ligar uma conta da casa ---

  async #readHomeLink(key: string): Promise<void> {
    // Sem a casa instalada, o pedido não existe.
    const answer = await this.#connection.request<{ link: HomeLink | null }>("astro.home.link.get", { sessionKey: key }).catch(() => undefined);
    if (answer) this.#useHomeLink(key, answer.link);
    else if (this.#state.homeLink?.step === "working") this.#homeLinkSoon();
  }

  #useHomeLink(key: string, link: HomeLink | null): void {
    if (this.#state.current !== key) return;
    if (JSON.stringify(link ?? undefined) !== JSON.stringify(this.#state.homeLink)) this.#set({ homeLink: link ?? undefined });
    if (link?.step === "working") this.#homeLinkSoon();
  }

  /** O que a pessoa escreveu vai pela ligação autenticada, e não fica na página nem na conversa. */
  async answerHomeLink(input: Record<string, string>): Promise<void> {
    const { current: key, homeLink } = this.#state;
    if (!key || !homeLink) return;
    try {
      this.#useHomeLink(key, (await this.#connection.request<{ link: HomeLink | null }>("astro.home.link.answer", { ...input, sessionKey: key })).link);
    } catch (error) {
      console.error(error);
      this.#set({ homeLink: { ...homeLink, problem: "Não consegui enviar. Tente de novo." } });
    }
  }

  closeHomeLink(): void {
    const { current: key } = this.#state;
    this.#set({ homeLink: undefined });
    if (key) this.#connection.request("astro.home.link.stop", { sessionKey: key }).catch((error: unknown) => console.error(error));
  }

  async readOlder(): Promise<void> {
    const { current: key, older } = this.#state;
    if (!key || older === undefined) return;
    const page = await this.#connection.request<HistoryPage>("chat.history", { sessionKey: key, limit: PAGE, offset: older }).catch(() => undefined);
    if (!page || this.#state.current !== key || this.#state.older !== older) return;
    const first = this.#state.entries[0]?.seq ?? Infinity;
    this.#set({
      entries: [...toEntries(page.messages).filter((entry) => entry.seq < first), ...this.#state.entries],
      older: page.hasMore ? page.nextOffset ?? undefined : undefined,
    });
  }

  // --- Eventos ---

  #event({ event, payload }: EventFrame): void {
    switch (event) {
      case "chat": return this.#chat(payload as ChatEvent);
      case "session.message":
        if ((payload as { sessionKey?: string }).sessionKey === this.#state.current) this.#readSoon();
        return;
      case "plugin.astro-policy.changed": return void this.readSafety();
      case "plugin.astro-agenda.spoken": {
        const { text, id } = payload as { text?: string; id?: string };
        if (text) for (const hear of this.#newsHearers) hear(text, id);
        return;
      }
      case "sessions.changed": return this.#listSoon();
      case "plugin.approval.requested": {
        const approval = this.#watchApproval(payload as ApprovalRecord);
        this.#set({ approvals: [...this.#state.approvals.filter(({ id }) => id !== approval.id), approval] });
        return this.#tell({ needsApproval: approval });
      }
      case "plugin.approval.resolved": return this.#dropApproval((payload as { id: string }).id);
    }
  }

  #chat(event: ChatEvent): void {
    const aside = this.#asides.get(event.sessionKey);
    if (aside) return this.#hearAside(aside, event);
    if (event.sessionKey !== this.#state.current) return;
    const { run } = this.#state;
    if (event.state === "status") {
      if (run?.id !== event.runId) this.#set({ run: { id: event.runId, text: "" }, problem: undefined });
      return;
    }
    if (event.state === "delta") {
      this.#stream = mergeChatStreamMessage(run?.id === event.runId ? this.#stream : undefined, event);
      const text = readText(this.#stream);
      // Entre passos, o Gateway limpa o texto. O anterior fica à vista até o histórico o trazer.
      if (text || run?.id !== event.runId) this.#set({ run: { id: event.runId, text } });
      this.#tell({ id: event.runId, text });
      return;
    }
    // Diz que respondeu uma reserva. Tomá-lo pela resposta deixava a verdadeira por dizer.
    if (isNotice(event.message)) return;
    const problem = event.state === "error" ? FAILURES[event.errorKind ?? ""] ?? FAILURE : undefined;
    if (problem) this.#set({ problem });
    const text = readText(event.message);
    // Quando quem responde é um módulo, como nas horas e na luz, o Gateway acaba duas vezes: a primeira vem vazia.
    if (event.state === "final" && !text && !(run?.id === event.runId && run.text)) {
      this.#readSoon();
      setTimeout(() => this.#tell({ id: event.runId, done: true }), EMPTY_END_MS);
      return;
    }
    this.#tell({ id: event.runId, done: true, ...(text && { text }), ...(problem && { problem }) });
    this.#readSoon();
  }

  // --- Escrever ---

  /** Diz se chegou ao Gateway. */
  async send(text: string, id: string = crypto.randomUUID(), before?: Before): Promise<boolean> {
    // Escrito ou falado, não espera pelo modelo.
    if (isStopAll(text)) return this.stopAll();
    // Quem fala não vê que um ficheiro ainda está a subir.
    await Promise.all(this.#uploads.values());
    const docs = this.#state.attached.flatMap(({ doc }) => doc ?? []);
    if (docs.length) this.#set({ attached: this.#state.attached.filter(({ doc }) => !doc) });
    return this.#deliver({ id, text: text || defaultRequest(docs), docs, failed: false, before });
  }

  async retry(id: string): Promise<void> {
    const message = this.#state.outgoing.find((o) => o.id === id);
    // O mesmo identificador: se a primeira tentativa chegou, o Gateway não a repete.
    if (message) await this.#deliver({ ...message, failed: false });
  }

  discard(id: string): void {
    this.#set({ outgoing: this.#state.outgoing.filter((o) => o.id !== id) });
  }

  async #deliver(message: Outgoing): Promise<boolean> {
    const put = (next: Outgoing) => this.#set({ outgoing: [...this.#state.outgoing.filter((o) => o.id !== next.id), next] });
    put(message);
    this.#set({ problem: undefined });
    const started = Date.now();
    for (;;) {
      try {
        await this.#transmit(message);
        return true;
      } catch (error) {
        console.error(error);
        const left = started + RESEND_MS - Date.now();
        // Se foi a rede, insiste. O identificador é o mesmo, e o Gateway não repete o que já recebeu.
        if (!(error instanceof GatewayProtocolRequestError) && left > 0 && await this.#reach(left) && Date.now() < started + RESEND_MS) {
          await new Promise((ok) => setTimeout(ok, 300));
          continue;
        }
        this.#unfinished.delete(message.id);
        if (this.#state.outgoing.some((o) => o.id === message.id)) put({ ...message, failed: true });
        return false;
      }
    }
  }

  async #transmit(message: Outgoing): Promise<void> {
    this.#unfinished.set(message.id, Date.now());
    // Só quando o pedido depende disso, e só para esta resposta. Se falhar, o pedido segue na mesma.
    if (needsPlace(message.text, isPhone())) await this.#connection.request("astro.location.put", { runId: message.id, ...await place() }).catch(() => undefined);
    const slow = setTimeout(() => void this.#connection.check(), SLOW_SEND_MS);
    let key = message.chat ?? this.#state.current;
    try {
      if (!key) {
        const created = await this.#connection.request<{ key: string }>("sessions.create", { idempotencyKey: message.id });
        // Se entretanto se abriu outra conversa, esta segue sozinha.
        if (this.#state.current === undefined && this.#state.outgoing.some((o) => o.id === message.id)) {
          history.replaceState(null, "", `#/${encodeURIComponent(created.key)}`);
          this.#set({ current: created.key });
          await this.#connection.request("sessions.messages.subscribe", { key: created.key });
        }
        key = created.key;
      }
      message.chat = key;
      // Os documentos vão à parte: o texto deles nunca se mistura com o que a pessoa escreveu.
      if (message.docs.length) {
        await this.#connection.request("astro.documents.attach", { ids: message.docs.map(({ id }) => id), sessionKey: key, sendId: message.id });
      }
      // Um pedido curto pode ter resposta sem o modelo: uma ordem para a casa, o tempo ou a agenda. Só ao dono.
      // Uma continuação é com o modelo, que sabe o que veio antes.
      if (message.before) await this.#connection.request("astro.voice.before", { sendId: message.id, ...message.before }).catch(console.error);
      else if (message.text.length <= 80 && !message.docs.length) this.#connection.request("astro.mine", { runId: message.id }).catch(() => undefined);
      await this.#connection.request("chat.send", {
        sessionKey: key, idempotencyKey: message.id, message: message.text,
        // Um texto começado por "/" é uma mensagem, não um comando do OpenClaw fora da política do ASTRO.
        suppressCommandInterpretation: true,
      });
      if (this.#state.current === key) this.#readSoon();
    } finally {
      clearTimeout(slow);
    }
  }

  // --- Perguntar ao lado ---

  /** Responde o próprio Claude, e pode demorar? */
  async isLong(id: string): Promise<boolean> {
    return (await this.#connection.request<{ long: boolean }>("astro.aside.can", { runId: id }).catch(() => undefined))?.long === true;
  }

  isAside(chat: string | undefined): boolean { return chat !== undefined && this.#asides.has(chat); }

  /**
   * Uma conversa só responde a uma coisa de cada vez. Com o Claude a meio de uma resposta, esta pergunta vai para
   * outra, que sabe o que se disse nesta, e volta para aqui no fim. Diz se chegou, ou nada se não se conseguiu abrir.
   */
  async sendBeside(text: string, id: string, pending: string, before?: Before): Promise<boolean | undefined> {
    const { current: parent, run, attached } = this.#state;
    if (!parent || !run) return this.send(text, id, before);
    if (attached.length) return undefined;
    const key = `agent:${parent.split(":")[1]}:aparte-${id}`;
    try {
      await this.#connection.request("sessions.create", { key, idempotencyKey: id });
      await this.#connection.request("astro.aside.begin", { sessionKey: key, parent, pending });
    } catch (error) {
      console.error(error);
      this.#connection.request("sessions.delete", { key }).catch(() => undefined);
      return undefined;
    }
    this.#asides.set(key, { key, id, parent, question: text, stream: undefined, text: "" });
    return this.#deliver({ id, text, docs: [], failed: false, before, chat: key });
  }

  #hearAside(aside: Aside, event: ChatEvent): void {
    if (event.runId !== aside.id || event.state === "status") return;
    if (event.state === "delta") {
      aside.stream = mergeChatStreamMessage(aside.stream, event);
      const text = readText(aside.stream);
      aside.text = text || aside.text;
      return this.#tell({ id: aside.id, text });
    }
    if (isNotice(event.message)) return;
    const text = readText(event.message) || aside.text;
    // Como na conversa principal: o primeiro fim pode vir vazio.
    if (event.state === "final" && !text) return void setTimeout(() => void this.#checkAside(aside), EMPTY_END_MS);
    void this.#endAside(aside, event.state === "final" ? text : "", event.state === "error" ? FAILURES[event.errorKind ?? ""] ?? FAILURE : undefined);
  }

  /** O fim pode ter passado sem se dar por ele: está na conversa à parte. */
  async #checkAside(aside: Aside): Promise<void> {
    const page = await this.#connection.request<HistoryPage>("chat.history", { sessionKey: aside.key, limit: PAGE }).catch(() => undefined);
    if (!page || page.inFlightRun || !this.#asides.has(aside.key)) return;
    const entries = toEntries(page.messages);
    const from = entries.findIndex((entry) => entry.sendId === aside.id);
    const said = from < 0 ? [] : entries.slice(from + 1).filter(({ role }) => role === "assistant");
    await this.#endAside(aside, said.map(({ text }) => text).join("\n\n"));
  }

  async #endAside({ key, id, parent, question }: Aside, text: string, problem?: string): Promise<void> {
    if (!this.#asides.delete(key)) return;
    this.#tell({ id, done: true, ...(text && { text }), ...(problem && { problem }) });
    if (problem) this.#set({ problem });
    // Sem isto, a conversa não ficava a saber o que se disse. A outra só se apaga depois de o ter.
    const kept = await this.#connection.request("astro.aside.end", { sessionKey: key, parent, id, question, answer: text }).then(() => true, (error: unknown) => { console.error(error); return false; });
    if (this.#state.current === parent) await this.#readTail();
    this.discard(id);
    if (kept) await this.#connection.request("sessions.delete", { key }).catch((error: unknown) => console.error(error));
  }

  /** Para a resposta a este pedido, esteja na conversa ou ao lado. */
  async halt(id: string): Promise<void> {
    const aside = [...this.#asides.values()].find((one) => one.id === id);
    if (!aside) return this.stop();
    await this.#connection.request("chat.abort", { sessionKey: aside.key, runId: id, userInitiated: true }).catch((error: unknown) => console.error(error));
    await this.#endAside(aside, "");
  }

  async stop(): Promise<void> {
    const { current: key, run } = this.#state;
    if (!key || !run) return;
    try {
      await this.#connection.request("chat.abort", { sessionKey: key, runId: run.id, userInitiated: true });
      this.#readSoon();
    } catch (error) {
      console.error(error);
      this.#set({ problem: "Não consegui parar a resposta." });
    }
  }

  // --- Documentos ---

  /** Começa logo a enviar os ficheiros, para estarem prontos quando a pessoa acabar de escrever. */
  attach(files: readonly File[]): void {
    const room = MAX_FILES - this.#state.attached.length;
    this.#set({ problem: files.length > room ? `Só dá para enviar ${MAX_FILES} arquivos por mensagem.` : undefined });
    for (const file of files.slice(0, Math.max(0, room))) {
      const key = crypto.randomUUID();
      this.#set({ attached: [...this.#state.attached, { key, name: file.name }] });
      this.#uploads.set(key, this.#upload(key, file).finally(() => this.#uploads.delete(key)));
    }
  }

  async #upload(key: string, file: File): Promise<void> {
    const settle = (change: Partial<Attached>) =>
      this.#set({ attached: this.#state.attached.map((item) => (item.key === key ? { ...item, ...change } : item)) });
    try {
      const body = await prepare(file);
      const { ticket } = await this.#connection.request<{ ticket: string }>("astro.documents.upload", { name: file.name.slice(0, 1000) });
      const response = await fetch(`arquivo/${ticket}`, { method: "POST", body });
      const answer = await response.json() as Doc & { readonly reason?: string };
      if (!response.ok) throw new FileProblem(answer.reason ?? "");
      if (this.#state.attached.some((item) => item.key === key)) settle({ doc: answer });
      else this.#forgetFile(answer);
    } catch (error) {
      if (!(error instanceof FileProblem)) console.error(error);
      settle({ problem: error instanceof FileProblem ? error.message : NOT_SENT });
    }
  }

  detach(key: string): void {
    const doc = this.#state.attached.find((item) => item.key === key)?.doc;
    this.#set({ attached: this.#state.attached.filter((item) => item.key !== key) });
    if (doc) this.#forgetFile(doc);
  }

  #forgetFile({ id }: Doc): void { this.#connection.request("astro.documents.discard", { id }).catch((error: unknown) => console.error(error)); }

  /** Um endereço para mostrar esta foto, que só serve uma vez. */
  async photo(id: string): Promise<string> {
    return `arquivo/${(await this.#connection.request<{ ticket: string }>("astro.documents.view", { id })).ticket}`;
  }

  /** Um documento que o ASTRO fez, pronto a guardar ou a partilhar. */
  async file({ id, name, made }: Doc): Promise<File> {
    const response = await fetch(await this.photo(id));
    if (!response.ok) throw new Error(`o documento respondeu ${response.status}`);
    return new File([await response.blob()], name, { type: made?.mimeType ?? "" });
  }

  /** O que diz esse documento, em Markdown. */
  async contents(id: string): Promise<string> { return (await this.#connection.request<{ text: string }>("astro.documents.show", { id })).text; }

  // --- Avisos ---

  async alertsKey(): Promise<string> {
    return (await this.#connection.request<{ key: string }>("astro.alerts.key", {})).key;
  }

  /** Com `greet`, o ASTRO manda logo um aviso de teste a este navegador e diz se saiu. */
  subscribeAlerts(subscription: object, greet: boolean): Promise<{ sent?: number }> {
    return this.#connection.request("astro.alerts.subscribe", { subscription, greet });
  }

  async unsubscribeAlerts(): Promise<void> { await this.#connection.request("astro.alerts.unsubscribe", {}); }

  // --- Voz ---

  /**
   * O que se disse nesta gravação. `id` é o do envio que se segue, para o modelo saber que foi falado, e se começou pelo nome.
   * Um pedido pode vir em partes: outra gravação da mesma `part` substitui a que ainda se está a transcrever.
   * As partes trazem também como é a voz.
   */
  async hear(audio: string, id: string, named = true, part?: number): Promise<Transcript> {
    const { text, voice } = await this.#connection.request<{ text: string; voice?: string }>("astro.voice.hear", { audio, sendId: id, named, part }, 60_000);
    return { text, voice: voice === undefined ? undefined : new Float32Array(Uint8Array.from(atob(voice), (c) => c.charCodeAt(0)).buffer) };
  }

  /** Fica no registo da VM, sem o que foi dito, para se saber porque é que uma resposta parou, ou como se decidiu um pedido. */
  note(over: "engano" | "interrompeu" | "ignorou" | "outra-voz" | "sem-nome" | "autorizou" | "recusou" | "voz-estranha" | "so-na-tela" | "cedo"): void { this.#connection.request("astro.voice.note", { over }).catch(() => {}); }

  /** Fica no registo da VM, só em números: milissegundos desde que a pessoa se calou. */
  times(times: { sent: number; text: number; sound: number }): void { this.#connection.request("astro.voice.times", times).catch(() => {}); }

  /** O que se vê no topo do ecrã do PC. Se falhar, a mudança seguinte corrige. */
  showOnPc(shown: { mode: string; text: string }): void { this.#connection.request("astro.island.put", shown).catch(() => {}); }

  /** O ASTRO a dizer este texto. O som vai chegando. */
  async speak(text: string, signal: AbortSignal): Promise<ReadableStream<Uint8Array>> {
    const once = async () => {
      // O pedido vai pela ligação autenticada e devolve um endereço que só serve uma vez.
      const { ticket } = await this.#connection.request<{ ticket: string }>("astro.voice.say", { text });
      return fetchStream(`voz/${ticket}`, signal);
    };
    return once().catch(async (error: unknown) => {
      if (signal.aborted || error instanceof GatewayProtocolRequestError || !await this.#reach(SPEAK_AGAIN_MS) || signal.aborted) throw error;
      return once();
    });
  }

  async readPersonal(tries = EARLY_TRIES): Promise<void> {
    // Sem isto, o ASTRO ouve na mesma, com o modelo geral.
    const saved = await this.#connection.request<SavedPersonal>("astro.voice.personal.get", {}).catch(() => undefined);
    if (saved) return this.#usePersonal(saved);
    // Quando o Gateway arranca, aceita ligações uns segundos antes de ter todos os métodos.
    if (tries > 1) setTimeout(() => void this.readPersonal(tries - 1), EARLY_RETRY_MS);
  }

  #usePersonal({ personal }: SavedPersonal): void {
    // Um treino feito para outra versão dos modelos não serve para nada.
    const usable = personal?.model === MODEL ? unpack(personal.weights) : undefined;
    this.#set({ personal: personal && usable?.length === SIZE + 1 ? { ...personal, weights: usable } : undefined });
  }

  async savePersonal({ weights, ...rest }: Personal): Promise<void> {
    this.#usePersonal(await this.#connection.request<SavedPersonal>("astro.voice.personal.set", { ...rest, weights: pack(weights) }));
  }

  async forgetPersonal(): Promise<void> {
    this.#usePersonal(await this.#connection.request<SavedPersonal>("astro.voice.personal.forget", {}));
  }

  // --- A voz que autoriza ---

  /** Já se gravou a voz que pode autorizar. Pergunta-se sempre: pode ter-se gravado ou apagado noutro aparelho. */
  knowsVoice(): Promise<boolean> {
    return this.#connection.request<{ known: boolean }>("astro.voice.owner.get", {}).then(({ known }) => known, () => false);
  }

  /** Aprende a voz destas gravações. Devolve as que não se parecem com as outras, para as repetir. */
  async learnVoice(audios: readonly string[]): Promise<readonly number[]> {
    return (await this.#connection.request<{ again: number[] }>("astro.voice.owner.learn", { audios }, 60_000)).again;
  }

  async forgetVoice(): Promise<void> { await this.#connection.request("astro.voice.owner.forget", {}); }

  /** Quem disse isto é o dono? Na dúvida, não. */
  isHisVoice(audio: string): Promise<boolean> {
    return this.#connection.request<{ his: boolean }>("astro.voice.owner.check", { audio }).then(({ his }) => his, () => false);
  }

  // --- Autorizações ---

  /** Um pedido que passou do prazo já não se pode aprovar. */
  #watchApproval(record: ApprovalRecord): Approval {
    setTimeout(() => this.#dropApproval(record.id), Math.max(0, record.expiresAtMs - Date.now()));
    void this.#completeApproval(record);
    return toApproval(record);
  }

  /** Um pedido comprido chega cortado. Sem o resto, fica o aviso de que falta texto. */
  async #completeApproval({ id, request }: ApprovalRecord): Promise<void> {
    if (!request.toolCallId || !isCut(request.description)) return;
    try {
      const { text } = await this.#connection.request<{ text: string | null }>("astro.approval.full", { toolCallId: request.toolCallId });
      if (text === null || !continues(request.description, text)) return;
      this.#set({ approvals: this.#state.approvals.map((a) => (a.id === id ? { ...a, description: text } : a)) });
    } catch (error) {
      console.error(error);
    }
  }

  async answer(id: string, decision: "allow-once" | "deny"): Promise<boolean> {
    const mark = (answering: boolean) =>
      this.#set({ approvals: this.#state.approvals.map((a) => (a.id === id ? { ...a, answering } : a)) });
    mark(true);
    try {
      await this.#connection.request("plugin.approval.resolve", { id, decision });
      this.#dropApproval(id);
      return true;
    } catch (error) {
      console.error(error);
      mark(false);
      this.#set({ problem: "Não consegui enviar a sua decisão. O pedido pode já ter expirado." });
      return false;
    }
  }

  /** Um pedido de nível 3: o PIN destranca-o, e a autorização segue pelo caminho de sempre. */
  async authorize(id: string, pin: string): Promise<string | undefined> {
    const toolCallId = this.#state.approvals.find((a) => a.id === id)?.toolCallId;
    return await this.#ask("astro.approval.unlock", { toolCallId, pin }) ?? (await this.answer(id, "allow-once") ? undefined : refusal({ reason: "gone" }));
  }

  // --- Segurança ---

  async readSafety(tries = EARLY_TRIES): Promise<void> {
    const safety = await this.#connection.request<Safety>("astro.safety.get", {}).catch(() => undefined);
    if (safety) this.#set({ safety });
    else if (tries > 1) setTimeout(() => void this.readSafety(tries - 1), EARLY_RETRY_MS);
  }

  /** Diz se parou. */
  async stopAll(): Promise<boolean> {
    try {
      await this.#connection.request("astro.safety.stop", {});
      this.#set({ problem: undefined });
      void this.readSafety();
      return true;
    } catch (error) {
      console.error(error);
      this.#set({ problem: "Não consegui parar o ASTRO. Tente de novo ou, na VM, use: sudo astro travar" });
      return false;
    }
  }

  resume(pin?: string): Promise<string | undefined> { return this.#ask("astro.safety.resume", { pin }); }

  setPin(pin: string, current?: string): Promise<string | undefined> { return this.#ask("astro.safety.pin", { pin, current }); }

  /** Autorizar corre a ação na hora, e algumas demoram. */
  decideLater(id: string, decision: "allow" | "deny", pin?: string): Promise<string | undefined> {
    return this.#ask("astro.later.decide", { id, decision, pin }, 180_000);
  }

  /** Um pedido ao plugin da política. Devolve o que correu mal, se correu. */
  async #ask(method: string, params: object, timeoutMs?: number): Promise<string | undefined> {
    try {
      const answer = await this.#connection.request<{ ok: true } | { ok: false } & Refusal>(method, params, timeoutMs);
      await this.readSafety();
      return answer.ok ? undefined : refusal(answer);
    } catch (error) {
      console.error(error);
      return "Não consegui falar com o ASTRO. Tente de novo.";
    }
  }

  // --- Memória, tarefas, casa e estado ---

  /** O que um módulo sabe agora, para as vistas do lado. */
  read<T>(method: string): Promise<T> { return this.#connection.request<T>(method, {}); }

  /** A imagem de agora de uma câmera da casa. */
  picture(id: string): Promise<{ type: string; data: string }> { return this.#connection.request("astro.home.camera", { id }, ACT_MS); }

  /** O que a pessoa mandou fazer com um botão. Passa pelos mesmos níveis do que ela pede na conversa. */
  async act(tool: string, args: object, pin?: string): Promise<Acted> {
    try {
      const answer = await this.#connection.request<{ ok: true; details?: unknown } | { ok: false } & Refusal>("astro.act", { tool, args, pin }, ACT_MS);
      if (answer.ok) return { details: answer.details };
      return { problem: answer.reason === "failed" ? `Não deu certo: ${answer.message}` : refusal(answer) };
    } catch (error) {
      console.error(error);
      return { problem: "Não consegui falar com o ASTRO. Tente de novo." };
    }
  }

  // --- Os dados da pessoa ---

  copyToPc(on: boolean): Promise<boolean> {
    return this.#connection.request("astro.pc.copy.set", { on }, ACT_MS).then(() => true, (error: unknown) => { console.error(error); return false; });
  }

  /** Uma senha nova para o Obsidian deste aparelho. Só se vê esta vez. */
  connectNotes(name: string): Promise<NotesLink | undefined> {
    return this.#connection.request<NotesLink>("astro.notes.connect", { name }, ACT_MS).catch((error: unknown) => { console.error(error); return undefined; });
  }
  disconnectNotes(id: string): Promise<boolean> {
    return this.#connection.request("astro.notes.disconnect", { id }, ACT_MS).then(() => true, (error: unknown) => { console.error(error); return false; });
  }

  async exportAll(): Promise<File> {
    const { ticket } = await this.#connection.request<{ ticket: string }>("astro.data.export", {}, 180_000);
    const response = await fetch(`arquivo/${ticket}`);
    if (!response.ok) throw new Error(`a exportação respondeu ${response.status}`);
    const { year, month, day } = Object.fromEntries(new Intl.DateTimeFormat("en", { year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts().map(({ type, value }) => [type, value]));
    return new File([await response.blob()], `ASTRO ${year}-${month}-${day}.zip`, { type: "application/zip" });
  }

  /** Diz o que ficou por apagar. */
  async eraseAll(pin: string): Promise<{ readonly left: readonly string[]; readonly problem?: undefined } | { readonly problem: string }> {
    try {
      const answer = await this.#connection.request<{ ok: true; left: string[] } | { ok: false } & Refusal>("astro.data.erase", { pin }, ACT_MS);
      return answer.ok ? { left: answer.left } : { problem: refusal(answer) };
    } catch (error) {
      console.error(error);
      return { problem: "Não consegui apagar. Nada mudou, ou só uma parte: veja a memória e tente de novo." };
    }
  }

  #dropApproval(id: string): void {
    this.#set({ approvals: this.#state.approvals.filter((a) => a.id !== id) });
  }
}
