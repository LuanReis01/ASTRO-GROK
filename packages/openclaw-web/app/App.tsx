import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import type { Alerts } from "./alerts.ts";
import { AlertsSwitch } from "./AlertsSwitch.tsx";
import { Approvals } from "./Approvals.tsx";
import { Composer } from "./Composer.tsx";
import { Conversation } from "./Conversation.tsx";
import { HomeLinkCard } from "./HomeLink.tsx";
import { Logo, Mark } from "./Logo.tsx";
import { FreshlyMade } from "./Made.tsx";
import { Pairing } from "./Pairing.tsx";
import { Panel, VIEWS, type View } from "./Panel.tsx";
import { Safety } from "./Safety.tsx";
import type { Chat, State, Store } from "./store.ts";
import { VoiceBar, VoiceSwitch } from "./VoiceBar.tsx";
import type { Enrol } from "./voice/enrol.ts";
import type { Training } from "./voice/training.ts";
import type { Voice } from "./voice/voice.ts";
import { VoiceConsent } from "./VoiceConsent.tsx";
import { VoiceTraining } from "./VoiceTraining.tsx";
import { byAge, matches } from "./panel.ts";
import { Today, useWide } from "./Today.tsx";
import { Timers } from "./Timers.tsx";
import { when } from "./words.ts";

/** Guardado só nesta janela: ao recarregar fica como estava. */
const OPEN = "astro.conversas";
/** Guardado neste aparelho: uma janela nova abre logo com o painel, e não só com o ASTRO. */
const START = "astro.painel";

/** Com "?ler" no endereço, tocou-se num aviso com a página fechada: abre com o texto à vista. */
export function openFromAlert(): void {
  const address = new URL(location.href);
  if (!address.searchParams.has("ler")) return;
  address.searchParams.delete("ler");
  history.replaceState(null, "", address);
  sessionStorage.setItem(OPEN, "1");
}

interface Parts {
  readonly store: Store;
  readonly voice: Voice;
  readonly training: Training;
  readonly enrol: Enrol;
  readonly alerts: Alerts;
}

export function App(parts: Parts) {
  const { store } = parts;
  const state = useSyncExternalStore(store.watch, store.get);
  const { link } = state;
  if (link.kind === "unpaired" || link.kind === "pairing") return <Pairing link={link} onPair={() => void store.pair()} />;
  if (link.kind === "refused") return <Refused reason={link.reason} />;
  return <Talk {...parts} state={state} />;
}

function Refused({ reason }: { reason: string }) {
  return (
    <main className="gate">
      <Mark />
      <h1>Não consigo ligar ao ASTRO</h1>
      <p>
        {reason === "device"
          ? "Este navegador não deixa guardar a chave que o identifica. Saia da navegação privada ou atualize o navegador."
          : "A página e o servidor não se entenderam. Recarregue a página. Se continuar, veja se o ASTRO foi atualizado por completo."}
      </p>
      <button className="primary" onClick={() => location.reload()}>Recarregar</button>
      {reason !== "device" && <p className="quiet">Motivo indicado pelo servidor: {reason}</p>}
    </main>
  );
}

function Talk({ store, voice, training, enrol, alerts, state }: Parts & { state: State }) {
  /** Um ecrã em que se lê em voz alta, para ele aprender. */
  const [lesson, setLesson] = useState<"name" | "consent">();
  const [safetyOpen, setSafetyOpen] = useState(false);
  const [listOpen, setListOpen] = useState(false);
  /** Hoje, memória, tarefas, casa ou estado, no lugar da conversa. */
  const [chosen, setView] = useState<View>();
  const wide = useWide();
  // Com espaço, o que há hoje já está ao lado.
  const view = wide && chosen === "today" ? undefined : chosen;
  const [open, setOpen] = useState(() => (sessionStorage.getItem(OPEN) ?? localStorage.getItem(START)) === "1");
  const opener = useRef<HTMLButtonElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const { link, chats, current, safety, approvals, homeLink, problem } = state;
  const later = safety?.later.length ?? 0;
  const online = link.kind === "online";
  const title = current ? chats.find((c) => c.key === current)?.title ?? "Conversa" : "Nova conversa";

  const show = (next: boolean) => {
    setOpen(next);
    setListOpen(false);
    setView(undefined);
    sessionStorage.setItem(OPEN, next ? "1" : "0");
    // O botão que se carregou desaparece: o teclado segue para o que apareceu.
    requestAnimationFrame(() => (next ? heading : opener).current?.focus());
  };
  const go = (key: string | undefined) => {
    store.open(key);
    setListOpen(false);
    setView(undefined);
  };

  const visit = (to: View | "safety") => {
    setListOpen(false);
    if (to === "safety") setSafetyOpen(true);
    else setView(to);
  };

  useEffect(() => {
    alerts.onOpen = () => { setLesson(undefined); setSafetyOpen(false); show(true); };
    return () => { alerts.onOpen = undefined; };
  });

  // Fechar a página a meio não pode deixar as outras janelas caladas.
  useEffect(() => {
    if (!lesson) return;
    voice.pause();
    const resume = () => voice.resume();
    addEventListener("pagehide", resume);
    return () => { removeEventListener("pagehide", resume); resume(); };
  }, [lesson, voice]);
  if (lesson === "name") return <VoiceTraining store={store} training={training} onClose={() => setLesson(undefined)} />;
  if (lesson) return <VoiceConsent store={store} enrol={enrol} onClose={() => setLesson(undefined)} />;
  if (safetyOpen) return <Safety store={store} state={state} onVoice={() => setLesson("consent")} onClose={() => setSafetyOpen(false)} />;

  const banners = (
    <>
      {link.kind === "offline" && <p className="banner" role="status">Sem conexão com o ASTRO. Tentando de novo…</p>}
      {safety?.stopped && <p className="banner alarm" role="status">O ASTRO está parado. <button onClick={() => setSafetyOpen(true)}>Voltar a ligar</button></p>}
      {!safety?.stopped && later > 0 && <p className="banner" role="status">{later === 1 ? "Um pedido espera" : `${later} pedidos esperam`} a sua autorização. <button onClick={() => setSafetyOpen(true)}>Ver</button></p>}
    </>
  );

  // O que precisa da pessoa aparece mesmo com a conversa fechada, ou com outra vista no lugar dela.
  const needs = (approvals.length > 0 || homeLink || problem) && (
    <div className="needs">
      <Approvals approvals={approvals} store={store} pin={safety?.pin ?? true} />
      {homeLink && <HomeLinkCard link={homeLink} onAnswer={(input) => void store.answerHomeLink(input)} onClose={() => store.closeHomeLink()} />}
      {problem && <p className="problem" role="alert">{problem}</p>}
    </div>
  );
  const listButton = (
    <button className="icon menu" aria-label="Lista de conversas" onClick={() => setListOpen(true)}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h10" /></svg>
    </button>
  );

  return (
    <div
      className={open ? "talk open" : "talk"}
      onDragOver={(event) => { if (event.dataTransfer.types.includes("Files")) event.preventDefault(); }}
      onDrop={(event) => {
        if (!event.dataTransfer.files.length) return;
        event.preventDefault();
        store.attach([...event.dataTransfer.files]);
        if (!open || view) show(true);
      }}
    >
      <ChatList chats={chats} current={view ? undefined : current} open={listOpen} store={store} onClose={() => setListOpen(false)} onOpen={go} views={(
        <div className="views" role="group" aria-label="O que o ASTRO sabe">
          {VIEWS.filter(({ id }) => id !== "today" || !wide).map(({ id, name, icon }) => (
            <button key={id} aria-current={view === id ? "page" : undefined} onClick={() => visit(id)}>
              <Icon path={icon} />{name}
            </button>
          ))}
        </div>
      )}>
        <div className="views">
          <button onClick={() => { setListOpen(false); setLesson("name"); }}><Icon path="M9 6a3 3 0 0 1 6 0v5a3 3 0 0 1-6 0zM5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21" />Treinar a minha voz</button>
          <button onClick={() => visit("safety")}><Icon path="M12 3l7 3v5c0 5-3 8-7 10-4-2-7-5-7-10V6z" />Segurança{later > 0 && <span className="count" aria-label={`${later} por autorizar`}>{later}</span>}</button>
        </div>
        {!safety?.stopped && <button className="halt" disabled={!online} onClick={() => { setListOpen(false); void store.stopAll(); }}>Parar tudo</button>}
        <StartChoice />
        <AlertsSwitch alerts={alerts} online={online} />
      </ChatList>
      {/* Fechada, a conversa fica escondida e não desmontada, para não se perder o que se estava a escrever. */}
      <main hidden={view !== undefined} onKeyDown={(event) => { if (event.key === "Escape") show(false); }}>
        <header>
          {listButton}
          <h1 ref={heading} tabIndex={-1}>{title}</h1>
          <VoiceSwitch voice={voice} />
          <button className="icon menu" aria-label="Nova conversa" onClick={() => go(undefined)}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
          </button>
          <button className="icon" aria-label="Fechar conversas" title="Ver só o ASTRO" onClick={() => show(false)}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
          </button>
        </header>
        {open && !view && banners}
        <Conversation key={current ?? ""} store={store} state={state} cards={open && !view} />
        <Composer store={store} attached={state.attached} online={online} running={state.run !== undefined} />
      </main>
      {open && view && (
        <Panel key={view} view={view} store={store} state={state} menu={listButton} mic={<VoiceSwitch voice={voice} />} go={visit} onClose={() => { setView(undefined); requestAnimationFrame(() => heading.current?.focus()); }}>
          {banners}
          {needs}
        </Panel>
      )}
      <section className="stage" aria-label="ASTRO">
        {!open && banners}
        <Timers store={store} state={state} />
        <VoiceBar voice={voice} alone={!open} busy={state.run !== undefined} />
        {open && wide && <div className="widgets"><Today store={store} online={online} pin={safety?.pin ?? true} later={later} go={visit} shown={view} /></div>}
        {!open && <FreshlyMade store={store} state={state} />}
        {!open && needs}
        {!open && (
          <button ref={opener} className="side" onClick={() => show(true)}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h10" /></svg>
            Conversas
          </button>
        )}
      </section>
    </div>
  );
}

const Icon = ({ path }: { path: string }) => <svg viewBox="0 0 24 24" aria-hidden="true"><path d={path} /></svg>;

/** Título, resumo e o que a procura no texto encontrou, sem repetir a conversa. */
function mergeTalks(chats: readonly Chat[], hits: readonly Chat[], wanted: string): Chat[] {
  const byKey = new Map(chats.map((chat) => [chat.key, chat]));
  const found: Chat[] = [];
  const seen = new Set<string>();
  for (const chat of chats) {
    if (!matches(chat.title, wanted) && !matches(chat.summary ?? "", wanted)) continue;
    const hit = hits.find((one) => one.key === chat.key);
    found.push(hit?.snippet ? { ...chat, snippet: hit.snippet } : chat);
    seen.add(chat.key);
  }
  for (const hit of hits) {
    if (seen.has(hit.key)) continue;
    found.push(hit.snippet ? { ...(byKey.get(hit.key) ?? hit), snippet: hit.snippet } : (byKey.get(hit.key) ?? hit));
    seen.add(hit.key);
  }
  return found;
}

function StartChoice() {
  const [on, setOn] = useState(() => localStorage.getItem(START) === "1");
  return (
    <label className="start">
      <input type="checkbox" checked={on} onChange={({ target }) => {
        setOn(target.checked);
        if (target.checked) localStorage.setItem(START, "1");
        else localStorage.removeItem(START);
      }} />Abrir já com o painel
    </label>
  );
}

/** Com poucas conversas, procurar só ocupa espaço. */
const FEW = 6;

function ChatList({ chats, current, open, store, onClose, onOpen, views, children }: {
  chats: readonly Chat[];
  current: string | undefined;
  open: boolean;
  store: Store;
  onClose: () => void;
  onOpen: (key: string | undefined) => void;
  /** Antes da lista, que pode ser comprida. */
  views: ReactNode;
  children: ReactNode;
}) {
  const nav = useRef<HTMLElement>(null);
  const [wanted, setWanted] = useState("");
  const [hits, setHits] = useState<readonly Chat[]>([]);
  const query = wanted.trim();
  useEffect(() => {
    if (!query) { setHits([]); return; }
    const timer = setTimeout(() => { void store.searchTalks(query).then(setHits, () => setHits([])); }, 250);
    return () => clearTimeout(timer);
  }, [query, store]);
  const found = query ? mergeTalks(chats, hits, query) : chats;
  useEffect(() => {
    if (!open) return;
    nav.current?.focus();
    const close = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    addEventListener("keydown", close);
    return () => removeEventListener("keydown", close);
  }, [open, onClose]);

  return (
    <>
      {open && <div className="veil" onClick={onClose} />}
      <nav ref={nav} tabIndex={-1} className={open ? "chats open" : "chats"} aria-label="Conversas">
        <div className="brand"><Logo /></div>
        <button className="new" onClick={() => onOpen(undefined)}>Nova conversa</button>
        {views}
        <div className="history">
          {(chats.length > FEW || wanted) && <input type="search" value={wanted} placeholder="Procurar conversa" aria-label="Procurar conversa" autoComplete="off" onChange={(event) => setWanted(event.target.value)} />}
          {byAge(found).map(([name, some]) => (
            <section key={name} aria-label={name}>
              <h2>{name}</h2>
              <ul>
                {some.map((chat) => (
                  <li key={chat.key}>
                    <button aria-current={chat.key === current ? "page" : undefined} onClick={() => onOpen(chat.key)}>
                      <span className="name">{chat.title}</span>
                      {chat.busy
                        ? <span className="busy">respondendo</span>
                        : <time dateTime={new Date(chat.time).toISOString()}>{when(chat.time)}</time>}
                      {(chat.snippet || chat.summary) && <span className="snippet">{chat.snippet || chat.summary}</span>}
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ))}
          {query && !found.length && <p className="quiet" role="status">Nenhuma conversa com essas palavras.</p>}
          {!chats.length && <p className="quiet">As conversas aparecem aqui, em todos os seus dispositivos.</p>}
        </div>
        {children}
      </nav>
    </>
  );
}
