import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { NewsBody, WeatherBody } from "./Cues.tsx";
import type { Cue } from "./cues.ts";
import { coming, day, dueNow, noticesOf, stateOf, type Coming, type Diary, type House, type Meeting, type PlayingNow, type Status, type TaskList } from "./panel.ts";
import { Stale, useReading, Waiting, type View, type ViewProps } from "./Panel.tsx";
import { left, soon } from "./timers.ts";

const WIDE = "(min-width: 68rem)";
/** Com três colunas, os quadros cabem ao lado da conversa. Sem isso, são uma vista. */
export const useWide = () => useSyncExternalStore((changed) => {
  const wide = matchMedia(WIDE);
  wide.addEventListener("change", changed);
  return () => wide.removeEventListener("change", changed);
}, () => matchMedia(WIDE).matches);

/** O que há agora: tempo, agenda, tarefas, avisos, temporizadores, casa e música. Ao lado de uma vista, o que ela já mostra (`shown`) não se repete. */
export function Today({ shown, lit = [], ...props }: ViewProps & { shown?: View | undefined; lit?: readonly Cue[] }) {
  return (
    <>
      <WeatherCard {...props} lit={lit.includes("weather")} />
      {shown !== "tasks" && <><AgendaCard {...props} lit={lit.includes("agenda")} /><TasksCard {...props} lit={lit.includes("tasks")} /></>}
      {shown !== "status" && <NoticesCard {...props} />}
      <TimersCard {...props} />
      {shown !== "home" && <HomeCard {...props} />}
      <MusicCard {...props} />
      {lit.includes("news") && <NewsCard {...props} />}
    </>
  );
}

function Card({ name, count, more, onMore, lit, children }: { name: string; count?: number | undefined; more?: string; onMore?: () => void; lit?: boolean | undefined; children: ReactNode }) {
  return (
    <section className={lit ? "widget lit" : "widget"} aria-label={name}>
      <header>
        <h2>{name}{count ? <span className="count">{count}</span> : null}</h2>
        {more && onMore && <button className="link" aria-label={`${more}: ${name}`} onClick={onMore}>{more}</button>}
      </header>
      {children}
    </section>
  );
}

function WeatherCard({ store, online, lit }: ViewProps & { lit?: boolean }) {
  return (
    <Card name="Tempo" lit={lit}>
      <WeatherBody store={store} online={online} />
    </Card>
  );
}

function NewsCard({ store, online }: ViewProps) {
  return (
    <Card name="Notícias" lit>
      <NewsBody store={store} online={online} />
    </Card>
  );
}

function AgendaCard({ store, online, go, lit }: ViewProps & { lit?: boolean }) {
  const { data, failed, reload } = useReading<{ upcoming: readonly Coming[] }>(store, "astro.agenda.list", online);
  const calendar = useReading<{ linked: boolean; meetings: readonly Meeting[] }>(store, "astro.agenda.calendar", online);
  const next = data && coming(data.upcoming, calendar.data?.meetings ?? []);
  return (
    <Card name="Agenda" more="Ver tudo" onMore={() => go("tasks")} lit={lit}>
      {!next ? <Waiting failed={failed} what="A agenda" onRetry={() => void reload()} /> : (
        <>
          <Stale failed={failed} />
          {calendar.failed && <p className="problem">O Google Calendar não respondeu.</p>}
          {!next.length && calendar.data && !calendar.failed && <p className="quiet">Nada marcado para hoje nem amanhã.</p>}
          <ul>{next.map(({ id, what, at, about }) => <li key={id}><p className="what">{what}</p><p className="quiet">{[at, ...about].join(" · ")}</p></li>)}</ul>
        </>
      )}
    </Card>
  );
}

function TasksCard({ store, online, go, lit }: ViewProps & { lit?: boolean }) {
  const { data, failed, reload } = useReading<TaskList>(store, "astro.tasks.list", online);
  const [busy, setBusy] = useState<number>();
  const [problem, setProblem] = useState<string>();
  const finish = async (id: number) => {
    setBusy(id);
    setProblem((await store.act("astro_tasks", { action: "update", tasks: [{ id, status: "done" }] })).problem);
    await reload();
    setBusy(undefined);
  };
  const due = data && dueNow(data.open, data.today);
  return (
    <Card name="Tarefas" count={due?.urgent} more="Ver tudo" onMore={() => go("tasks")} lit={lit}>
      {!due ? <Waiting failed={failed} what="A lista de tarefas" onRetry={() => void reload()} /> : (
        <>
          <Stale failed={failed} />
          {problem && <p className="problem" role="alert">{problem}</p>}
          {!due.shown.length && <p className="quiet">Nenhuma tarefa aberta.</p>}
          <ul>
            {due.shown.map(({ id, title, due: until }) => (
              <li key={id} className="line">
                <label className="tick"><input type="checkbox" checked={busy === id} disabled={busy !== undefined || !online} aria-label={`Concluir: ${title}`} onChange={() => void finish(id)} /></label>
                <div className="body">
                  <p className="what">{title}</p>
                  {until && <p className={until < data.today ? "problem" : "quiet"}>{until < data.today ? `atrasada, era para ${day(until)}` : until === data.today ? "para hoje" : `até ${day(until)}`}</p>}
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
    </Card>
  );
}

function NoticesCard({ store, online, later, go }: ViewProps) {
  const status = useReading<Status>(store, "astro.status.get", online);
  const diary = useReading<Diary>(store, "astro.diary.get", online);
  const notices = noticesOf(status.data, diary.data);
  const failed = status.failed || diary.failed;
  return (
    <Card name="Avisos" count={later + (status.data?.problems.length ?? 0)} more="Ver estado" onMore={() => go("status")}>
      {failed && <p className="problem" role="status">Não consegui ler todos os avisos. <button className="link" onClick={() => { void status.reload(); void diary.reload(); }}>Tentar de novo</button></p>}
      {later > 0 && <p>{later === 1 ? "Um pedido espera" : `${later} pedidos esperam`} a sua autorização. <button className="link" onClick={() => go("safety")}>Decidir</button></p>}
      {!failed && !later && !notices.length && (status.data && diary.data ? <p className="quiet">Nenhum aviso hoje.</p> : <p className="thinking" role="status">Carregando…</p>)}
      <ul>{notices.map(({ id, what, about, bad }) => <li key={id}><p className={bad ? "what problem" : "what"}>{what}</p><p className="quiet">{about}</p></li>)}</ul>
    </Card>
  );
}

function TimersCard({ store, online }: ViewProps) {
  const { data, failed, reload } = useReading<{ upcoming: readonly Coming[] }>(store, "astro.agenda.list", online);
  const [now, setNow] = useState(Date.now);
  const shown = soon(data?.upcoming ?? [], now);
  useEffect(() => {
    if (!shown.length) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [shown.length]);
  return (
    <Card name="Temporizadores">
      {!data ? <Waiting failed={failed} what="Os temporizadores" onRetry={() => void reload()} /> : !shown.length ? <p className="quiet">Nenhum temporizador na próxima hora.</p> : (
        <ul>{shown.map((one) => <li key={one.id} className="line"><p className="what">{one.content}</p><time role="timer">{left(one.at, now)}</time></li>)}</ul>
      )}
    </Card>
  );
}

function HomeCard({ store, online, go }: ViewProps) {
  const { data, failed, reload } = useReading<House>(store, "astro.home.get", online);
  return (
    <Card name="Casa" more="Ver tudo" onMore={() => go("home")}>
      {!data ? <Waiting failed={failed} what="A casa" onRetry={() => void reload()} />
        : !data.installed ? <p className="quiet">A casa ainda não está ligada ao ASTRO.</p>
        : !data.devices.length ? <p className="quiet">Nenhum aparelho.</p>
        : <ul>{data.devices.slice(0, 4).map((device) => <li key={device.id}><p className="what">{device.name}</p><p className="quiet">{stateOf(device)}</p></li>)}</ul>}
    </Card>
  );
}

function MusicCard({ store, online }: ViewProps) {
  const { data, failed, reload } = useReading<PlayingNow>(store, "astro.pc.playing.get", online);
  const playing = data?.media.find((one) => one.playing) ?? data?.media[0];
  return (
    <Card name="Música">
      {!data ? <Waiting failed={failed} what="A música" onRetry={() => void reload()} />
        : !data.online ? <p className="quiet">O PC está desligado ou sem o agente aberto.</p>
        : data.problem ? <p className="problem">Não consegui ler o que está tocando.</p>
        : !playing ? <p className="quiet">Nada está tocando.</p>
        : <><p className="what">{playing.title}</p><p className="quiet">{[playing.artist, playing.app, playing.playing ? "tocando" : "em pausa"].filter(Boolean).join(" · ")}</p></>}
    </Card>
  );
}
