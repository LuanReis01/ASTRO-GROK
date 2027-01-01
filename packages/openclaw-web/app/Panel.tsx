import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { HomeView } from "./HomeView.tsx";
import { MemoryView } from "./MemoryView.tsx";
import { StatusView } from "./StatusView.tsx";
import type { State, Store } from "./store.ts";
import { TasksView } from "./TasksView.tsx";
import { Today } from "./Today.tsx";

export const VIEWS = [
  { id: "today", name: "Hoje", icon: "M4 6h16v14H4zM4 10h16M8 3v4M16 3v4", show: Today },
  { id: "memory", name: "Memória", icon: "M6 4h12v16l-6-4-6 4z", show: MemoryView },
  { id: "tasks", name: "Tarefas", icon: "M4 7l2 2 3-4M4 16l2 2 3-4M13 7h7M13 16h7", show: TasksView },
  { id: "home", name: "Dispositivos", icon: "M4 11l8-7 8 7v9H4zM10 20v-6h4v6", show: HomeView },
  { id: "status", name: "Estado", icon: "M3 12h4l3-7 4 14 3-7h4", show: StatusView },
] as const;
export type View = (typeof VIEWS)[number]["id"];

export interface Access { readonly store: Store; readonly online: boolean; readonly pin: boolean }
export interface ViewProps extends Access { readonly later: number; readonly go: (to: View | "safety") => void }

/** Outro aparelho, ou o próprio ASTRO, pode mudar o que está à vista. */
const EVERY_MS = 15_000;

/** O que um módulo diz agora. Volta a ler sozinho enquanto a página estiver à vista. */
export function useReading<T>(store: Store, method: string, online: boolean) {
  const [data, setData] = useState<T>();
  const [failed, setFailed] = useState(false);
  /** Uma leitura que começou antes da última não a pode desfazer. */
  const last = useRef(0);
  const reload = useCallback(async () => {
    const mine = ++last.current;
    const found = await store.read<T>(method).catch((error: unknown) => { console.error(error); return undefined; });
    if (mine !== last.current) return;
    setFailed(found === undefined);
    if (found !== undefined) setData(found);
  }, [store, method]);
  useEffect(() => {
    if (!online) return;
    const again = () => { if (document.visibilityState === "visible") void reload(); };
    again();
    const timer = setInterval(again, EVERY_MS);
    document.addEventListener("visibilitychange", again);
    return () => { last.current += 1; clearInterval(timer); document.removeEventListener("visibilitychange", again); };
  }, [reload, online]);
  return { data, failed, reload };
}

/** Enquanto não há nada para mostrar: a carregar, ou o que correu mal. */
export function Waiting({ failed, what, onRetry }: { failed: boolean; what: string; onRetry: () => void }) {
  if (!failed) return <p className="thinking" role="status">Carregando…</p>;
  return <p className="problem" role="alert">{what} não respondeu. <button className="link" onClick={onRetry}>Tentar de novo</button></p>;
}

/** O que está à vista já não é de agora. */
export const Stale = ({ failed }: { failed: boolean }) => failed ? <p className="problem" role="status">Não consegui atualizar. Isto pode já não estar certo.</p> : null;

/** Um botão que pede um segundo toque antes de fazer o que não se desfaz aqui. */
export function Sure({ label, question, yes, disabled, onYes }: { label: string; question: string; yes: string; disabled: boolean; onYes: () => Promise<unknown> }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!asking) return <button disabled={disabled} onClick={() => setAsking(true)}>{label}</button>;
  return (
    <div className="sure" role="group" aria-label={question}>
      <p>{question}</p>
      <div className="choices">
        <button autoFocus disabled={busy} onClick={() => setAsking(false)}>Voltar</button>
        <button className="primary" disabled={busy || disabled} onClick={() => { setBusy(true); void onYes().finally(() => { setBusy(false); setAsking(false); }); }}>{yes}</button>
      </div>
    </div>
  );
}

/** Uma vista no lugar da conversa. O ASTRO continua ao lado, a ouvir. */
export function Panel({ view, store, state, menu, mic, go, onClose, children }: {
  view: View; store: Store; state: State; menu: ReactNode; mic: ReactNode; go: ViewProps["go"]; onClose: () => void; children: ReactNode;
}) {
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => { title.current?.focus(); }, []);
  const { name, show: Show } = VIEWS.find(({ id }) => id === view)!;
  return (
    <main className="panel" onKeyDown={(event) => { if (event.key === "Escape") onClose(); }}>
      <header>
        {menu}
        <h1 ref={title} tabIndex={-1}>{name}</h1>
        {mic}
        <button className="icon" aria-label={`Fechar ${name}`} title="Voltar à conversa" onClick={onClose}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
        </button>
      </header>
      {children}
      <div className="scroller"><div className="sheet">{view === "today" ? <Today store={store} online={state.link.kind === "online"} pin={state.safety?.pin ?? true} later={state.safety?.later.length ?? 0} go={go} /> : <Show store={store} online={state.link.kind === "online"} pin={state.safety?.pin ?? true} later={state.safety?.later.length ?? 0} go={go} />}</div></div>
    </main>
  );
}
