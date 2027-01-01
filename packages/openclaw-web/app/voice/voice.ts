import { asksProgress, asksToDrop } from "@astro/policy/asks";
import { isHidden, isPhone } from "../phone.ts";
import type { Approval, Later, Reply, Store, Transcript } from "../store.ts";
import { Caller } from "./caller.ts";
import { asksPending, decision, isVerdict, readAloud } from "./consent.ts";
import { ENDED, HANGING, joinParts, patience, PAUSED } from "./finished.ts";
import { openMicrophone, reason, type Microphone } from "./microphone.ts";
import { Mouth, type Sound } from "./mouth.ts";
import type { Personal, Step } from "./personal.ts";
import { loudness, toWavBase64 } from "./sound.ts";
import { Turn, type Scene, type TurnEvent } from "./turn.ts";
import { isCut, titleOf } from "../words.ts";
import { afterName, fixes, isBye, isCertain, isEcho, isEnough, isHush, isNoise, isStopAll, names, Sentences } from "./words.ts";

export type Mode =
  | "off" | "starting"
  /** À espera da palavra. */
  | "waiting"
  /** Numa conversa: à espera da pergunta seguinte, que não precisa da palavra. */
  | "open"
  | "hearing" | "thinking" | "speaking"
  /** O navegador só deixa tocar e ouvir som depois de um toque na página. */
  | "blocked"
  /** Outra janela deste navegador já está a ouvir. */
  | "elsewhere";

export interface VoiceState {
  readonly mode: Mode;
  readonly problem: string | undefined;
  /** Já leu um pedido e espera que se autorize, em voz alta ou no ecrã. */
  readonly asks: boolean;
  /** A pensar, o pedido que ouviu. A falar, a frase que está a dizer. */
  readonly line: string;
}

interface Asked {
  readonly id: string;
  readonly sentences: Sentences;
  answered: boolean;
  /** Quando a pessoa se calou, e quando o pedido seguiu. */
  readonly silent: number;
  readonly sent: number;
  /** Responde o Claude, que pode demorar: enquanto pensa, ouve-se outra pergunta sem o nome, e esta não se perde. */
  long: boolean;
  /** Entretanto falou-se de outra coisa. O que vai chegando guarda-se aqui e diz-se na primeira pausa. */
  later: string[] | undefined;
}

/** O último pedido falado. */
interface Said {
  readonly id: string;
  /** O que disse, com as partes a que este deu continuação. */
  readonly whole: string;
  readonly sent: number;
  /** Já se começou a ouvir a resposta. */
  heard: boolean;
}

interface Part {
  readonly audio: Float32Array;
  readonly heard: Promise<Transcript>;
}

/** O que se transcreve enquanto a pessoa fala. */
interface Talk {
  readonly id: string;
  /** As partes que já acabaram numa pausa, e a que pode ser a última, com a gravação de onde veio. */
  readonly parts: Part[];
  last?: Part | undefined;
}

/** Um pedido por decidir: acabado de fazer, ou já na lista "Por autorizar". */
type Request = Pick<Approval | Later, "id" | "toolName" | "description" | "level"> & { readonly late: boolean };

/** O pedido de que se está a falar. Uma resposta só decide este. */
interface Offer extends Request {
  /** O que se diz se tentarem autorizá-lo sem o ter ouvido todo. */
  why: string;
  /** Vezes seguidas em que a voz não foi a do dono. */
  strange: number;
  /** Acabou de o criar todo em voz. */
  read: boolean;
  /** Até quando vale a resposta. Só existe depois de se ouvir tudo. */
  until: number | undefined;
}

/**
 * A partir de MAYBE pode ter sido a palavra: grava calado e a transcrição decide. A partir de SURE
 * reage logo. Ver docs/adr/0011-palavra-astro.md.
 */
export const MAYBE = 0.2;
export const SURE = 0.6;
/** Por cima da fala do ASTRO, a partir daqui cala-se antes de a transcrição confirmar. Se não era, continua de onde ficou. */
const CERTAIN = 0.95;
/** A resposta parou a meio, no fim de uma frase: o modelo foi fazer outra coisa. */
const PAUSE_MS = 350;
const NEEDS_APPROVAL = "Preciso da sua autorização na tela.";
const NEEDS_PIN = "Esse pede o seu PIN, na tela.";
const NEEDS_VOICE = "Preciso da sua autorização na tela. Para valer de boca, grave antes a sua voz, em Segurança.";
const NOT_YOU = "Não reconheci a sua voz. Repita, por favor.";
const STILL_NOT_YOU = "Continuo sem reconhecer a sua voz. Decida na tela.";
const NOTHING = "Não há nada à espera da sua autorização.";
const DONE = "Pronto, feito.";
const REFUSED = "Recusado.";
/** Depois disto, só no ecrã. */
const TRIES = 2;
/** As conversas de teste têm pedidos que não são da pessoa. */
const TEST = /^agent:[^:]+:explicit:/;
const BYE = "Até já.";
const STOPPED = "Parei tudo. Para eu voltar, use a página.";
const NOT_STOPPED = "Não consegui parar. Use o botão na tela.";
/** Só disseram o nome: se não vier pedido nenhum, foi engano, e a conversa não fica aberta. */
const CALLED_MS = 10_000;
/** Depois de um ruído, ainda se espera pelo menos isto. */
const OPEN_AGAIN_MS = 3_000;
/** Vezes seguidas em que o que se ouviu não era com ele: é uma chamada ou a televisão, e a conversa acaba. */
const MOST_ASIDES = 3;
/** Uma notícia espera por uma pausa: quem acabou de ouvir a resposta pode querer dizer alguma coisa. */
const BEAT_MS = 1_200;
/** Sem ninguém dizer nada há este tempo, a página pode atualizar-se, mesmo com a conversa aberta. */
const QUIET_MS = 2 * 60_000;
/** Notícias já ditas. */
const MOST_TOLD = 50;
/** Uma voz muito mais baixa do que a de quem chamou vem de longe ou da televisão. */
const FAR = 0.25;
const UNCLEAR = "Não tenho certeza se foi comigo. Me chame e diga de novo.";
/** Depois de ler um pedido, tempo para responder. Mais tarde, lê-o outra vez. */
const ANSWER_MS = 60_000;
/** Um pedido comprido chega cortado, e o resto vem logo a seguir. */
const COMPLETE_MS = 5_000;
const SETTING = "astro.voz";
const OPENED = [660, 880];
const CLOSED = [660, 440];

/** Acabou-se cedo de ouvir e a pessoa continuou ("... às dez"): até aqui, o que disser ainda é ouvido, sem o nome. */
const GOES_ON_MS = 1_500;
/** Vezes que se pergunta se quem responde é o Claude. */
const LONG_TRIES = 4;
/** Um pedido espera pelo anterior, que ainda se está a transcrever, mas não para sempre. */
const IN_ORDER_MS = 5_000;

/** O que se responde a "como vai isso?" enquanto se pensa. */
function stillAt(ms: number): string {
  const seconds = Math.round(ms / 1000);
  return seconds < 5 ? "Ainda estou nisso." : `Ainda estou nisso, há ${seconds} segundos.`;
}

/** Volume das partes mais fortes de uma gravação, sem contar com os silêncios. */
function strength(audio: Float32Array): number {
  const size = 1280;
  const levels: number[] = [];
  for (let at = 0; at + size <= audio.length; at += size) levels.push(Math.sqrt(audio.subarray(at, at + size).reduce((sum, s) => sum + s * s, 0) / size));
  return levels.sort((a, b) => a - b)[Math.floor(levels.length * 0.8)] ?? 0;
}

/** Conversa falada: ouve a palavra, envia o pedido, diz a resposta e cala-se quando a pessoa fala. */
export class Voice {
  readonly #store: Store;
  readonly #watchers = new Set<() => void>();
  readonly #windows = new BroadcastChannel("astro-voz");
  #state: VoiceState = { mode: "off", problem: undefined, asks: false, line: "" };
  #session: AbortController | undefined;
  /** Deixa outra janela ouvir. Só existe enquanto é a vez desta. */
  #yield: (() => void) | undefined;
  /** Num telemóvel, volta a ligar-se quando a página estiver outra vez à vista. */
  #again = false;
  #context: AudioContext | undefined;
  #mouth: Mouth | undefined;
  #analyser: AnalyserNode | undefined;
  #turn = new Turn(MAYBE, SURE);
  #microphone: Microphone | undefined;
  #personal: Personal | undefined;
  #listeningTo = 0;
  /** O pedido falado que está a ser respondido. */
  #asked: Asked | undefined;
  #last: Said | undefined;
  /** O pedido demorado que ficou a ser respondido enquanto se fala de outra coisa. */
  #slow: { readonly asked: Asked; readonly said: Said | undefined } | undefined;
  /** Quando começou o que se está a ouvir. */
  #began: number | undefined;
  #offer: Offer | undefined;
  #offerEnds: ReturnType<typeof setTimeout> | undefined;
  /** Está a percorrer tudo o que espera por autorização, e não só o deste pedido falado. */
  #reviewing = false;
  /** Os que já se disse que só se decidem no ecrã. */
  readonly #skipped = new Set<string>();
  /** Muda a cada pedido que se começa a ler. */
  #asking = 0;
  /** O que se está a ouvir começou com o ASTRO calado e à espera da resposta. */
  #answering: boolean | undefined;
  /** O que se está a ouvir começou numa conversa aberta: o nome não é preciso, mesmo que tenha parecido ouvir-se. */
  #free: boolean | undefined;
  /** A transcrição já encontrou o nome no princípio do que se está a ouvir, seguido disto. */
  #confirmed: string | undefined;
  /** A conversa do último pedido falado. */
  #chat: string | undefined;
  /** Quantos pedidos se estão a perceber, e o último deles. */
  #transcribing = 0;
  #understood: Promise<void> = Promise.resolve();
  #called = false;
  /** Há uma conversa aberta: entre respostas, ouve sem ser preciso dizer o nome. */
  #talking = false;
  /** Até quando se espera por uma decisão, ou pelo pedido de quem só chamou. */
  #until: number | undefined;
  #ending: ReturnType<typeof setTimeout> | undefined;
  /** Volume da voz de quem chamou, e a própria voz. */
  #voice = 0;
  readonly #caller = new Caller();
  /** O que se está a ouvir começou por cima da fala do ASTRO, e tem também a voz dele. */
  #mixed: boolean | undefined;
  /** Avisos à espera de silêncio, e os que já chegaram: cada um vem por dois caminhos. */
  #announcements: Array<readonly string[]> = [];
  readonly #told = new Set<string>();
  /** Desde quando a conversa está em silêncio, e quando se falou pela última vez. */
  #openSince = 0;
  #lively = 0;
  /** Vezes seguidas em que respondeu que não era com ele. */
  #asides = 0;
  /** Chamaram-no, e ainda não disseram para quê. */
  #onlyCalled = false;
  #pausing: ReturnType<typeof setTimeout> | undefined;
  readonly #ready = new Map<string, Sound>();
  #talk: Talk | undefined;

  constructor(store: Store) {
    this.#store = store;
    this.#windows.onmessage = ({ data }) => {
      if (data === "pausa") return this.#suspend();
      void this.#store.readPersonal();
      this.restore();
    };
    if (isPhone()) document.addEventListener("visibilitychange", () => void this.#seen());
    store.follow((reply) => this.#reply(reply));
    store.onNews((text, id) => this.announce(text, id));
    store.watch(() => { this.#moved(); this.#learn(); this.#decided(); });
  }

  readonly get = (): VoiceState => this.#state;
  readonly watch = (watcher: () => void) => {
    this.#watchers.add(watcher);
    return () => { this.#watchers.delete(watcher); };
  };

  /** Ninguém a está a usar. */
  get idle(): boolean {
    const { mode } = this.#state;
    return mode === "off" || mode === "waiting" || mode === "blocked" || mode === "elsewhere"
      || mode === "open" && !this.#turn.listening && !this.#offer && performance.now() - Math.max(this.#lively, this.#openSince) > QUIET_MS;
  }

  /** Volume da pessoa e do ASTRO agora, para a animação. */
  levels(): { readonly person: number; readonly astro: number } {
    const analyser = this.#analyser;
    if (!analyser || !this.#mouth?.audible) return { person: this.#listeningTo, astro: 0 };
    const samples = new Float32Array(analyser.fftSize);
    analyser.getFloatTimeDomainData(samples);
    return { person: this.#listeningTo, astro: loudness(samples) };
  }

  /**
   * Se da última vez ficou a ouvir, volta a ouvir ao abrir a página. Com "?ouvir" no endereço, a
   * palavra já foi dita a outro programa, como os Atalhos do iPhone, e ouve logo o pedido.
   */
  restore(): void {
    const address = new URL(location.href);
    if (address.searchParams.has("ouvir")) {
      address.searchParams.delete("ouvir");
      history.replaceState(null, "", address);
      this.#called = true;
      void this.start();
    } else if (localStorage.getItem(SETTING) === "1") void this.start();
  }

  stop(): void {
    localStorage.removeItem(SETTING);
    this.#suspend();
  }

  /**
   * Atalho do teclado: ouve o pedido sem esperar pela palavra. Não muda a voz nem o jeito de falar.
   * Se a escuta estiver desligada, liga-a primeiro.
   */
  async call(): Promise<void> {
    const { mode } = this.#state;
    if (mode === "off" || mode === "blocked") {
      this.#called = true;
      await this.start();
      return;
    }
    if (mode === "starting" || mode === "elsewhere") {
      this.#called = true;
      return;
    }
    if (this.#turn.sure) return;
    this.#mouth?.pause();
    this.#chime();
    this.#take(this.#turn.begin());
  }

  /** Atalho do teclado: cala a fala e o pedido em curso, e deixa a escuta como estava. */
  hush(): void {
    this.#mouth?.quiet();
    const current = this.#asked;
    this.#forget();
    if (current) void this.#store.halt(current.id);
    else if (this.#store.get().run) void this.#store.stop();
    this.#settle();
  }

  /** Enquanto se treina a voz, nenhuma janela deste navegador responde ao que se diz. */
  pause(): void {
    this.#windows.postMessage("pausa");
    this.#suspend();
  }

  resume(): void {
    this.#windows.postMessage("retoma");
    this.restore();
  }

  #suspend(): void {
    this.#again = false;
    this.#close();
    this.#set({ mode: "off", problem: undefined, asks: false, line: "" });
  }

  /** Um separador esquecido no telemóvel não ouve, e não pode impedir o que está à vista de ouvir. */
  async #seen(): Promise<void> {
    if (isHidden()) {
      this.#yield?.();
      this.#yield = undefined;
      if (this.#state.mode !== "elsewhere") return;
      this.#suspend();
      this.#again = true;
      return;
    }
    if (this.#again) return void this.start();
    const signal = this.#session?.signal;
    if (!signal || this.#yield) return;
    if (!await this.#claim(signal) && !signal.aborted) void this.start();
  }

  async start(): Promise<void> {
    this.#again = false;
    this.#close();
    const session = (this.#session = new AbortController());
    const { signal } = session;
    localStorage.setItem(SETTING, "1");
    this.#set({ mode: "starting", problem: undefined });
    try {
      await this.#onlyHere(signal);
      if (!signal.aborted) await this.#open(signal);
    } catch (error) {
      if (signal.aborted) return;
      console.error(error);
      this.#close();
      // Se a página se escondeu a meio, não foi a pessoa que recusou o microfone.
      this.#again = isPhone() && isHidden();
      this.#set({ mode: "off", problem: this.#again ? undefined : reason(error) ?? "Não consegui ligar a voz neste navegador." });
    }
  }

  #set(change: Partial<VoiceState>): void {
    const next = { ...this.#state, ...change };
    if (next.mode === "open" && this.#state.mode !== "open") this.#openSince = performance.now();
    if (next.mode === this.#state.mode && next.problem === this.#state.problem && next.asks === this.#state.asks && next.line === this.#state.line) return;
    this.#state = next;
    for (const watcher of this.#watchers) watcher();
  }

  #close(): void {
    this.#endConversation();
    this.#session?.abort();
    this.#session = undefined;
    this.#yield = undefined;
    this.#slow = undefined;
    this.#forget();
    this.#mouth?.quiet();
    this.#mouth = undefined;
    this.#turn = new Turn(MAYBE, SURE);
    this.#answering = undefined;
    this.#free = undefined;
    this.#mixed = undefined;
    this.#confirmed = undefined;
    this.#listeningTo = 0;
    this.#transcribing = 0;
    this.#understood = Promise.resolve();
    this.#talk = undefined;
    this.#announcements = [];
    this.#ready.clear();
    this.#analyser = undefined;
    this.#context = undefined;
    this.#microphone = undefined;
    this.#personal = undefined;
  }

  /** Duas janelas a ouvir responderiam as duas. Fica a primeira, e a outra espera pela vez. */
  async #onlyHere(signal: AbortSignal): Promise<void> {
    if (await this.#claim(signal) || signal.aborted) return;
    this.#set({ mode: "elsewhere" });
    await new Promise<void>((ok, fail) => {
      navigator.locks.request("astro-voz", { signal }, () => { ok(); return this.#hold(signal); }).catch(fail);
    });
    this.#set({ mode: "starting" });
  }

  /** Fica com a vez, se nenhuma outra janela a tiver. */
  #claim(signal: AbortSignal): Promise<boolean> {
    return new Promise((ok) => {
      void navigator.locks.request("astro-voz", { ifAvailable: true }, (lock) => {
        ok(lock !== null);
        return lock ? this.#hold(signal) : undefined;
      });
    });
  }

  #hold(signal: AbortSignal): Promise<void> {
    return new Promise((free) => {
      if (signal.aborted) return free();
      this.#yield = free;
      signal.addEventListener("abort", () => free(), { once: true });
    });
  }

  async #open(signal: AbortSignal): Promise<void> {
    const microphone = await openMicrophone(signal, {
      hear: (step) => this.#hear(step),
      fail: (why) => this.#fail(why),
      lost: () => void this.start(),
    });
    if (!microphone) return;
    const { context } = (this.#microphone = microphone);
    this.#context = context;
    this.#learn();
    const analyser = (this.#analyser = context.createAnalyser());
    analyser.fftSize = 1024;
    analyser.connect(context.destination);
    this.#mouth = new Mouth(context, analyser, (text, stop) => this.#store.speak(text, stop), () => this.#settle());
    context.addEventListener("statechange", () => this.#settle(), { signal });
    if (this.#called) {
      this.#called = false;
      this.#chime();
      this.#take(this.#turn.begin());
    }
    this.#settle();
    void this.#prepare(signal);
  }

  /** O que se aprendeu da voz do dono chega depois da ligação, e muda se ele a treinar noutro aparelho. */
  #learn(): void {
    const { personal } = this.#store.get();
    if (!this.#microphone || personal === this.#personal) return;
    this.#personal = personal;
    this.#microphone.learn(personal?.weights);
  }

  #fail(reason: string): void {
    console.error(reason);
    this.#close();
    this.#set({ mode: "off", problem: "A escuta parou de funcionar. Ligue de novo." });
  }

  /** Pede de avanço as frases que têm de sair logo. */
  async #prepare(signal: AbortSignal): Promise<void> {
    for (const text of [NEEDS_APPROVAL, UNCLEAR, BYE, STOPPED, NOT_STOPPED, NOT_YOU]) {
      if (signal.aborted || this.#ready.has(text)) continue;
      // Sem ligação, fica para o pedido seguinte.
      const sound = this.#mouth?.prepare(text);
      if (!await sound?.whole || !sound || signal.aborted) return;
      this.#ready.set(text, sound);
    }
  }

  /** O modo segue o que está mesmo a acontecer. */
  #settle(): void {
    const context = this.#context;
    if (!context || !this.#session) return;
    const offer = this.#offer;
    if (offer?.read && offer.until === undefined && !this.#mouth?.busy) {
      offer.until = Date.now() + ANSWER_MS;
      // O silêncio só conta desde que acabou de ler.
      this.#until = undefined;
      this.#offerEnds = setTimeout(() => this.#settle(), ANSWER_MS);
    }
    const mode: Mode = context.state !== "running" ? "blocked"
      : this.#turn.sure ? "hearing"
      // Entre duas frases pode haver um instante sem som.
      : this.#mouth?.audible || this.#mouth?.busy && this.#state.mode === "speaking" ? "speaking"
      : this.#transcribing || this.#asked || this.#mouth?.busy ? "thinking"
      : this.#talking ? "open" : "waiting";
    this.#set({
      mode, asks: this.#awaits(),
      line: mode === "speaking" ? this.#mouth?.saying ?? "" : mode === "thinking" && this.#asked ? this.#last?.whole ?? "" : "",
    });
    clearTimeout(this.#ending);
    if (mode !== "waiting" && mode !== "open" || this.#mouth?.busy) return;
    if (!this.#offer && this.#announcements.length) {
      // Alguém pode ter começado a falar: diz-se na pausa seguinte.
      if (this.#turn.listening) return;
      const early = mode === "open" ? this.#openSince + BEAT_MS - performance.now() : 0;
      if (early > 0) {
        this.#ending = setTimeout(() => this.#settle(), early);
        return;
      }
      this.#chat = this.#store.get().current;
      this.#chime();
      for (const line of this.#announcements.shift()!) this.#mouth?.say(line);
      return;
    }
    // A conversa fica aberta até a mandarem acabar. Uma decisão por tomar, ou um nome sem pedido, é que não esperam para sempre.
    if (mode === "open" && (this.#offer || this.#reviewing || this.#onlyCalled)) this.#waitForMore();
  }

  #waitForMore(): void {
    const now = performance.now();
    this.#until ??= now + (this.#offer || this.#reviewing ? ANSWER_MS : CALLED_MS);
    this.#ending = setTimeout(() => {
      // Alguém começou a falar mesmo agora: espera-se para saber o que disse.
      if (this.#turn.listening) return;
      this.#until = undefined;
      // O que se estava a percorrer volta a ler-se quando se perguntar outra vez.
      if (!this.#asked) this.#forget();
      if (this.#onlyCalled) {
        this.#endConversation();
        this.#chime(CLOSED);
      }
      this.#settle();
    }, Math.max(this.#until - now, OPEN_AGAIN_MS));
  }

  #endConversation(): void {
    clearTimeout(this.#ending);
    this.#talking = false;
    this.#until = undefined;
    this.#asides = 0;
    this.#onlyCalled = false;
    this.#caller.forget();
  }

  #scene(): Scene {
    // Entre duas frases não há som, mas ele ainda está a falar.
    if (this.#mouth?.busy || this.#asked?.answered && !this.#offer) return "speaking";
    // Um ruído que ainda se está a transcrever não pode tapar a pergunta que vem logo a seguir.
    return this.#talking && (!this.#asked || this.#awaits() || !this.#offer && (this.#asked.long || performance.now() - this.#asked.sent < GOES_ON_MS)) ? "open" : undefined;
  }

  #hear({ audio, heard }: Step): void {
    this.#listeningTo = loudness(audio);
    const scene = this.#scene();
    const event = this.#turn.hear(audio, heard, scene);
    // O próprio ASTRO a dizer o seu nome também soa a chamamento: aí decide a transcrição.
    const calling = names(this.#mouth?.recent ?? "") ? 0 : this.#turn.calling;
    if (calling >= CERTAIN) this.#mouth?.pause();
    else if (calling >= SURE) this.#mouth?.lower();
    // O que se ouviu enquanto ele falava pode ser a voz dele: nunca serve para autorizar.
    if (scene === "speaking" && this.#answering) this.#answering = false;
    if (event) this.#take(event);
  }

  #take(event: TurnEvent): void {
    if (event.kind === "lull") {
      // Um engano pode recomeçar a gravação: as partes de antes já não são deste pedido.
      if (!this.#talk || this.#talk.parts.length !== event.part) this.#talk = { id: crypto.randomUUID(), parts: [] };
      const { id, parts } = this.#talk;
      const heard = this.#store.hear(toWavBase64(event.audio), id, event.named && !this.#free, event.part);
      const last = (this.#talk.last = { audio: event.audio, heard });
      return void this.#judge(event.audio, [...parts, last], event.named, event.named && !this.#free);
    }
    if (event.kind === "named") return void this.#confirm(event.audio, event.faint);
    if (event.kind === "resumed") {
      if (event.kept && this.#talk?.last) this.#talk.parts.push(this.#talk.last);
      if (this.#talk) this.#talk.last = undefined;
      return;
    }
    if (event.kind === "said") return void (this.#understood = this.#understand(event, this.#understood));
    // Vale o momento em que começou: o nome pode ter sido a voz dele a ler o e-mail.
    this.#answering ??= this.#awaits();
    this.#free ??= this.#scene() === "open";
    this.#mixed ??= this.#scene() === "speaking";
    this.#began ??= performance.now();
    if (event.sure) {
      this.#mouth?.pause();
      this.#set({ problem: undefined });
      if (event.named) this.#chime();
    }
    this.#settle();
  }

  /** O detetor ficou na dúvida: a transcrição confirma o nome, para parar de falar e responder com o sinal sonoro. */
  async #confirm(audio: Float32Array, faint: boolean): Promise<void> {
    const sure = this.#turn.sure;
    const heard = await this.#store.hear(toWavBase64(audio), crypto.randomUUID()).then(({ text }) => text, () => sure ? undefined : "");
    // O detetor teve a certeza, mas não havia palavra nenhuma: a resposta não fica à espera que um ruído acabe.
    if (heard === undefined || sure && !(this.#talking && isNoise(heard) && this.#turn.drop(audio))) return;
    const request = this.#mixed && this.#isEcho(heard) ? undefined : this.#request(heard, !faint);
    if (request !== undefined || this.#free && !isNoise(heard)) {
      const event = this.#turn.confirm(audio, request !== "");
      if (!event) return;
      this.#confirmed = request;
      this.#take(event);
    } else {
      if (!sure && !this.#turn.dismiss(audio)) return;
      if (this.#turn.listening) {
        // Fica a gravar mais um pouco, mas já sem baixar a voz.
        this.#mouth?.resume();
        return;
      }
      this.#answering = undefined;
      this.#free = undefined;
      this.#mixed = undefined;
      this.#began = undefined;
      if (this.#mouth?.busy) this.#store.note("engano");
      this.#mouth?.resume();
      this.#settle();
    }
  }

  /** O microfone apanhou o ASTRO a dizer o próprio nome. */
  #isEcho(heard: string): boolean { return isEcho(heard, this.#mouth?.recent ?? ""); }

  /** O pedido depois do nome. Só o detetor deixa aceitar palavras parecidas: numa conversa aberta, "passa o sal" não o chama. */
  #request(heard: string, named: boolean): string | undefined {
    const names = this.#personal?.names;
    return named || isCertain(heard, names) ? afterName(heard, names) : undefined;
  }

  /** Pelo que já se transcreveu, diz quanto silêncio chega para dar o pedido por acabado. */
  async #judge(audio: Float32Array, said: readonly Part[], heardName: boolean, named: boolean): Promise<void> {
    const parts = await Promise.all(said.map((part) => part.heard)).catch(() => undefined);
    // Se falhou, tenta-se outra vez no fim, com a gravação completa.
    if (!parts) return;
    const heard = joinParts(parts.map(({ text }) => text));
    const called = this.#request(heard, heardName);
    const request = called ?? (named && this.#confirmed === undefined ? undefined : heard);
    this.#turn.judge(audio, request === undefined ? PAUSED
      : request === "" && !isNoise(heard) ? HANGING
      : isHush(request) || isStopAll(request) || isBye(request) ? ENDED : patience(request));
  }

  async #understand({ audio, named, complete, last, faint }: Extract<TurnEvent, { kind: "said" }>, before: Promise<void>): Promise<void> {
    const session = this.#session;
    const silent = performance.now();
    const confirmed = this.#confirmed;
    this.#confirmed = undefined;
    const answering = this.#answering === true;
    this.#answering = undefined;
    const free = this.#free === true;
    this.#free = undefined;
    const mixed = this.#mixed === true;
    this.#mixed = undefined;
    const began = this.#began ?? silent;
    this.#began = undefined;
    const talk = last && this.#talk?.last?.audio === last ? this.#talk : undefined;
    this.#talk = undefined;
    const id = talk?.id ?? crypto.randomUUID();
    this.#transcribing += 1;
    this.#settle();
    let heard = "";
    let voice: Float32Array | undefined;
    try {
      const again = async () => (await this.#store.hear(toWavBase64(audio), id, named && !free)).text;
      const joined = async ({ parts, last }: Talk) => {
        const said = [...parts, last!];
        const all = await Promise.all(said.map((part) => part.heard));
        // Quanto mais som, melhor se conhece a voz.
        voice = all[said.reduce((best, part, i) => part.audio.length > said[best]!.audio.length ? i : best, 0)]!.voice;
        return joinParts(all.map(({ text }) => text));
      };
      // "ASTRO, para" já se percebeu. A gravação inteira tem também a voz do ASTRO até se calar, e confundia-o.
      if (complete && confirmed && (isHush(confirmed) || isStopAll(confirmed))) heard = `ASTRO, ${confirmed}`;
      else heard = await (talk ? joined(talk).catch(again) : again());
    } catch (error) {
      console.error(error);
      if (session === this.#session) this.#set({ problem: "Não consegui entender o áudio: o serviço de voz não respondeu." });
    }
    await Promise.race([before, new Promise((ok) => setTimeout(ok, IN_ORDER_MS))]);
    if (session !== this.#session) return;
    this.#transcribing -= 1;

    const level = strength(audio);
    const called = this.#request(heard, named && !faint);
    // O nome já se ouviu numa parte desta gravação, e a transcrição inteira pode tê-lo escrito mal.
    const other = called === undefined && !mixed && !isNoise(heard) && !this.#caller.maybe(voice);
    const wanted = mixed && this.#isEcho(heard) ? undefined : named && confirmed === undefined && !free ? called : called ?? (isNoise(heard) || level < this.#voice * FAR || other ? undefined : heard);
    if (this.#mouth?.busy) this.#store.note(wanted ? "interrompeu" : "engano");
    else if (wanted === undefined) this.#store.note(named && !free ? "sem-nome" : other ? "outra-voz" : "ignorou");
    if (wanted !== undefined && !mixed) this.#caller.learn(voice, called !== undefined);
    if (wanted === "") {
      // Só chamou, e ainda não disse para quê.
      this.#voice = level;
      this.#onlyCalled = !this.#talking;
      this.#talking = true;
      this.#until = undefined;
    }
    if (!wanted) {
      // Não era para o ASTRO: continua o que estava a dizer.
      this.#mouth?.resume();
      return this.#settle();
    }
    this.#lively = performance.now();
    this.#onlyCalled = false;
    // Antes de tudo o resto: não espera pelo modelo nem pela resposta a um pedido.
    if (isStopAll(wanted)) {
      this.#mouth?.quiet();
      this.#slow = undefined;
      this.#announcements = [];
      this.#forget();
      this.#endConversation();
      this.#sayReady(await this.#store.stopAll() ? STOPPED : NOT_STOPPED);
      return this.#settle();
    }
    if (this.#offer) {
      if (await this.#decide(this.#offer, wanted, answering, isCertain(heard, this.#personal?.names), audio)) return this.#settle();
    }
    const asks = asksPending(wanted);
    if (asks || isVerdict(wanted) && (this.#asked || this.#store.get().run || this.#waiting(true).length)) {
      this.#voice = named ? level : this.#voice;
      this.#talking = true;
      this.#until = undefined;
      this.#review(asks);
      return this.#settle();
    }
    // Ainda está a pensar na resposta: perguntar por ela não a deita fora.
    if (this.#asked && !this.#asked.answered && !this.#offer && asksProgress(wanted)) {
      this.#mouth?.say(stillAt(performance.now() - (this.#slow?.asked ?? this.#asked).sent));
      return this.#settle();
    }
    // Sem o nome, só conta uma resposta ao pedido: uma conversa ao lado não o pode deitar fora.
    if (this.#offer && called === undefined) return this.#settle();
    const talking = this.#mouth?.busy === true;
    this.#mouth?.quiet();
    const current = this.#asked;
    const thinking = current !== undefined && !current.answered && !this.#offer;
    // "Só até 200 euros" é sobre o que se está a responder, e recomeça-o. Outra pergunta não.
    const fixing = thinking && current.long && fixes(wanted);
    // Só fez uma pausa: o que disse antes ainda não teve resposta que se ouvisse, e não se pode perder.
    const goesOn = free && called === undefined && this.#last !== undefined && !this.#last.heard && began - this.#last.sent < GOES_ON_MS;
    const bye = isBye(wanted);
    const ends = !bye && (isHush(wanted) || isEnough(wanted) || asksToDrop(wanted));
    if (thinking && current.long && !this.#slow && !fixing && !goesOn && !ends) {
      this.#slow = { asked: current, said: this.#last };
      current.later ??= [];
    }
    const slow = this.#slow;
    const pondering = slow !== undefined || thinking;
    this.#forget();
    const running = this.#store.get().run !== undefined || slow !== undefined;
    if (slow && !ends) {
      if (current && current !== slow.asked) await this.#store.halt(current.id);
    } else {
      this.#slow = undefined;
      if (current) await this.#store.halt(current.id);
      else if (running) await this.#store.stop();
      if (slow && slow.asked !== current) await this.#store.halt(slow.asked.id);
    }
    this.#until = undefined;
    const paused = this.#last && (fixing || goesOn) ? { text: this.#last.whole, after: this.#last.id } : undefined;
    this.#last = undefined;
    if (bye || isEnough(wanted) && !talking && !running) {
      this.#endConversation();
      this.#sayReady(BYE);
      // Despedir-se não deita fora a resposta que ainda vem.
      this.#back();
      return this.#settle();
    }
    if (named) this.#voice = level;
    this.#talking = true;
    // A meio de uma resposta, "para com isso" é com ela, e não com o que ficou em segundo plano.
    if (isHush(wanted) || (talking || pondering) && asksToDrop(wanted)) return this.#settle();

    this.#asked = { id, sentences: new Sentences(), answered: false, silent, sent: performance.now(), long: false, later: undefined };
    const asked = this.#asked;
    this.#last = { id, whole: paused === undefined ? wanted : `${paused.text} ${wanted}`, sent: this.#asked.sent, heard: false };
    this.#chat = this.#store.get().current;
    this.#settle();
    if (this.#session) void this.#prepare(this.#session.signal);
    let sent = slow ? await this.#store.sendBeside(wanted, id, slow.said?.whole ?? "", paused) : await this.#store.send(wanted, id, paused);
    if (sent === undefined && this.#asked === asked) {
      // Sem outra conversa, vale o pedido mais recente, como numa resposta curta.
      this.#slow = undefined;
      if (slow) await this.#store.halt(slow.asked.id);
      sent = await this.#store.send(wanted, id, paused);
    }
    if (sent) return void this.#lengthen(asked);
    if (this.#asked?.id !== id) return;
    this.#forget();
    this.#back();
    this.#set({ problem: "Não consegui enviar o pedido. Ele está na conversa, para tentar de novo." });
    this.#settle();
  }

  /** Só o Gateway sabe quem responde, e só depois de o escolher. */
  async #lengthen(asked: Asked): Promise<void> {
    for (let i = 0; i < LONG_TRIES; i++) {
      await new Promise((ok) => setTimeout(ok, GOES_ON_MS));
      if (this.#asked !== asked || asked.answered) return;
      if (!await this.#store.isLong(asked.id)) continue;
      asked.long = true;
      return;
    }
  }

  /** Acabou o que se perguntou entretanto: volta a esperar pelo pedido demorado. */
  #back(): void {
    const slow = this.#slow;
    if (!slow || this.#asked) return;
    this.#slow = undefined;
    this.#asked = slow.asked;
    this.#last = slow.said;
    if (this.#waiting().length) void this.#ask();
  }

  /** Guarda o que chega para a primeira pausa, e então diz-se tudo de seguida, uma vez. */
  #keep(asked: Asked, sentences: readonly string[], done: boolean): void {
    asked.later!.push(...sentences);
    if (!done) return;
    if (asked.later!.length) this.#announcements.push(asked.later!);
    if (this.#slow?.asked === asked) this.#slow = undefined;
    if (this.#asked === asked) this.#asked = undefined;
    this.#settle();
  }

  /** Leu tudo, calou-se, e o tempo para responder ainda não passou. */
  #awaits(): boolean {
    const offer = this.#offer;
    return offer?.until !== undefined && Date.now() < offer.until && !this.#mouth?.busy;
  }

  /** O que espera por autorização: o deste pedido falado ou, com `all`, também o resto. */
  #waiting(all = this.#reviewing): readonly Request[] {
    const { approvals, current, safety } = this.#store.get();
    const mine = (one: Approval) => (one.chat === current || this.#store.isAside(one.chat)) && one.run !== undefined && one.run === this.#asked?.id;
    const now = approvals.filter((one) => !one.answering && !TEST.test(one.chat ?? "") && (all || mine(one)));
    return [
      ...now.filter(mine), ...now.filter((one) => !mine(one)),
    ].map((one): Request => ({ ...one, late: false })).concat(all ? (safety?.later ?? []).map((one) => ({ ...one, late: true })) : []);
  }

  #find(id: string): Request | undefined { return this.#waiting(true).find((one) => one.id === id); }

  /** "Tem algo para eu autorizar?" Lê um de cada vez, para se saber sempre a qual se responde. */
  #review(asked: boolean): void {
    const count = this.#waiting(true).length;
    // "Eu autorizo", sem nada para autorizar, não corta o que ele estava a dizer.
    if (count || asked) this.#mouth?.quiet();
    else this.#mouth?.resume();
    if (!count) return this.#mouth?.say(NOTHING);
    this.#chat = this.#store.get().current;
    this.#skipped.clear();
    this.#reviewing = true;
    if (count > 1) this.#mouth?.say(`Há ${count} pedidos à espera. Vou ler um de cada vez.`);
    void this.#ask();
  }

  /** Lê o pedido seguinte e pergunta se pode. */
  async #ask(): Promise<void> {
    clearTimeout(this.#offerEnds);
    this.#offer = undefined;
    const asking = ++this.#asking;
    const mouth = this.#mouth;
    let request = this.#waiting().find(({ id }) => !this.#skipped.has(id));
    if (!request || !mouth) {
      this.#reviewing = false;
      return this.#settle();
    }
    const { id } = request;
    const known = await this.#store.knowsVoice();
    for (const end = Date.now() + COMPLETE_MS; request && isCut(request.description) && Date.now() < end; request = this.#find(id)) {
      await new Promise((ok) => setTimeout(ok, 100));
    }
    if (asking !== this.#asking || mouth !== this.#mouth) return;
    if (!request) return this.#ask();
    const offer: Offer = (this.#offer = { ...request, why: NEEDS_APPROVAL, strange: 0, read: false, until: undefined });
    const lines = offer.level === 3 ? undefined : readAloud(offer.toolName, offer.description);
    if (!lines || !known) {
      offer.why = offer.level === 3 ? NEEDS_PIN : lines ? NEEDS_VOICE : NEEDS_APPROVAL;
      const title = titleOf(offer.toolName, offer.description);
      if (title) mouth.say(title);
      this.#sayReady(offer.why);
      this.#skipped.add(id);
      // O último fica à espera, para ainda se poder recusar.
      if (this.#waiting().some((one) => !this.#skipped.has(one.id))) return this.#ask();
      this.#until = undefined;
      return this.#settle();
    }
    for (const line of lines) {
      const sound = mouth.prepare(line);
      mouth.say(line, sound);
      const heard = await sound.whole;
      if (this.#offer !== offer) return sound.drop();
      // Se não se ouviu tudo, não se autoriza de ouvido.
      if (!heard) return this.#sayReady(NEEDS_APPROVAL);
    }
    offer.read = true;
    this.#settle();
  }

  /** Foi uma resposta ao que leu? Só um "sim" dito pelo dono, depois de ele se calar, é que o autoriza. */
  async #decide(offer: Offer, wanted: string, answering: boolean, certain: boolean, audio: Float32Array): Promise<boolean> {
    const said = decision(wanted, certain, offer.toolName);
    if (!said) return false;
    const request = this.#find(offer.id);
    if (!request) return false;
    if (said !== "refuse") {
      if (this.#mouth?.busy) {
        this.#store.note("cedo");
        this.#mouth.resume();
        return true;
      }
      if (!offer.read) {
        this.#store.note("so-na-tela");
        this.#sayReady(offer.why);
        return true;
      }
      if (!answering || request.description !== offer.description) {
        void this.#ask();
        return true;
      }
      if (said === "unclear") {
        this.#sayReady(UNCLEAR);
        return true;
      }
      const his = await this.#store.isHisVoice(toWavBase64(audio));
      // Enquanto se comparava, pode ter-se decidido no ecrã.
      if (this.#offer !== offer) return true;
      if (!his) {
        this.#store.note("voz-estranha");
        clearTimeout(this.#offerEnds);
        offer.until = undefined;
        offer.strange += 1;
        if (offer.strange < TRIES) this.#sayReady(NOT_YOU);
        else {
          offer.read = false;
          offer.why = STILL_NOT_YOU;
          this.#sayReady(STILL_NOT_YOU);
        }
        return true;
      }
    }
    clearTimeout(this.#offerEnds);
    this.#offer = undefined;
    this.#mouth?.quiet();
    const allowed = said === "allow";
    const problem = offer.late ? await this.#store.decideLater(offer.id, allowed ? "allow" : "deny")
      : await this.#store.answer(offer.id, allowed ? "allow-once" : "deny") ? undefined : NEEDS_APPROVAL;
    if (!problem) this.#store.note(allowed ? "autorizou" : "recusou");
    // O que se acabou de pedir continua, e a resposta dele diz o que aconteceu.
    if (problem) this.#sayReady(problem);
    else if (offer.late) this.#sayReady(allowed ? DONE : REFUSED);
    this.#until = undefined;
    if (!this.#offer) void this.#ask();
    return true;
  }

  /** Decidiu-se no ecrã ou noutro aparelho, ou passou do prazo: deixa de o ler. */
  #decided(): void {
    const offer = this.#offer;
    if (!offer || this.#find(offer.id)) return;
    clearTimeout(this.#offerEnds);
    this.#offer = undefined;
    this.#mouth?.quiet();
    void this.#ask();
    this.#settle();
  }

  /** Diz um aviso em voz alta, se estiver a ouvir. Não interrompe ninguém: espera pela primeira pausa. */
  announce(text: string, id?: string): void {
    const { mode } = this.#state;
    if (mode === "off" || mode === "elsewhere" || id !== undefined && this.#told.has(id)) return;
    if (id !== undefined) this.#told.add(id);
    if (this.#told.size > MOST_TOLD) this.#told.delete(this.#told.values().next().value!);
    this.#announcements.push([text]);
    this.#settle();
  }

  #sayReady(text: string): void {
    this.#mouth?.say(text, this.#ready.get(text));
  }

  #forget(): void {
    clearTimeout(this.#pausing);
    clearTimeout(this.#offerEnds);
    this.#asked = undefined;
    this.#offer = undefined;
    this.#reviewing = false;
    this.#skipped.clear();
    this.#asking += 1;
  }

  #reply({ id, text, done, problem, needsApproval }: Reply): void {
    const slow = this.#slow?.asked;
    // Fica para quando se voltar a ele.
    if (slow && needsApproval?.run === slow.id) return;
    const asked = slow && id === slow.id ? slow : this.#asked;
    if (!asked || (id !== undefined && asked.id !== id)) return;
    if (asked !== slow) clearTimeout(this.#pausing);
    if (needsApproval) {
      if (TEST.test(needsApproval.chat ?? "")) return;
      // De um agente, ou de outra conversa: fica no ecrã.
      if (!this.#waiting().some((one) => one.id === needsApproval.id)) return this.#sayReady(NEEDS_APPROVAL);
      return void (this.#offer || this.#ask());
    }
    const sentences = text === undefined ? done ? asked.sentences.end() : [] : done ? asked.sentences.finish(text) : asked.sentences.push(text);
    // Alguém está a falar por cima do silêncio dele: a resposta espera que acabe.
    if (asked.long && (this.#turn.listening || this.#transcribing)) asked.later ??= [];
    if (asked.later) return this.#keep(asked, problem ? [...sentences, problem] : sentences, done === true);
    if (!done) this.#pausing = setTimeout(() => { if (this.#asked === asked) this.#speak(asked, asked.sentences.pause()); }, PAUSE_MS);
    if (problem) sentences.push(problem);
    this.#speak(asked, sentences, done);
  }

  #speak(asked: Asked, sentences: readonly string[], done = false): void {
    let first: (() => void) | undefined;
    if (sentences.length && !asked.answered) {
      const since = (at: number) => Math.round(at - asked.silent);
      const times = { sent: since(asked.sent), text: since(performance.now()) };
      const last = this.#last;
      first = () => {
        if (last) last.heard = true;
        this.#store.times({ ...times, sound: since(performance.now()) });
      };
    }
    if (sentences.length) {
      asked.answered = true;
      this.#asides = 0;
    // Achou que não era com ele, e respondeu só com reticências. À terceira seguida, há outra conversa na sala.
    } else if (done && !asked.answered && ++this.#asides >= MOST_ASIDES) {
      this.#endConversation();
      this.#chime(CLOSED);
    }
    for (const [i, sentence] of sentences.entries()) this.#mouth?.say(sentence, undefined, i ? undefined : first);
    if (done) {
      this.#asked = undefined;
      this.#back();
    }
    this.#settle();
  }

  /** Quem abre outra conversa já não quer ouvir esta. */
  #moved(): void {
    const { current } = this.#store.get();
    if (current === this.#chat || (!this.#asked && !this.#mouth?.busy)) return;
    // Uma conversa nova só ganha nome quando o pedido chega.
    if (this.#chat === undefined) return void (this.#chat = current);
    this.#forget();
    this.#mouth?.quiet();
  }

  /** Dois tons curtos e baixos. A subir, pode falar. A descer, a conversa acabou. */
  #chime(tones: readonly number[] = OPENED): void {
    const context = this.#context;
    if (!context) return;
    const at = context.currentTime;
    for (const [i, frequency] of tones.entries()) {
      const tone = context.createOscillator();
      const gain = context.createGain();
      const start = at + i * 0.09;
      tone.frequency.value = frequency;
      gain.gain.setValueAtTime(0, start);
      gain.gain.linearRampToValueAtTime(0.06, start + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.14);
      tone.connect(gain).connect(context.destination);
      tone.start(start);
      tone.stop(start + 0.15);
    }
  }
}
