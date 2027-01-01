import { useSyncExternalStore } from "react";
import { CUE_NAME, cuesOf, type Cue } from "./cues.ts";
import { coming, dueNow, type Coming, type Meeting, type NewsNow, type TaskList, type WeatherNow } from "./panel.ts";
import { useReading } from "./Panel.tsx";
import type { Store } from "./store.ts";
import type { Voice } from "./voice/voice.ts";

/** Cartões que acompanham a frase. Com os widgets à vista, eles é que se acendem. */
export function Cues({ store, voice, online, widgets }: { store: Store; voice: Voice; online: boolean; widgets: boolean }) {
  const { mode, line } = useSyncExternalStore(voice.watch, voice.get);
  const lit = mode === "speaking" ? cuesOf(line) : [];
  if (!lit.length || widgets) return null;
  return (
    <div className="cues" aria-live="polite">
      {lit.map((cue) => <CueCard key={cue} cue={cue} store={store} online={online} />)}
    </div>
  );
}

export function useSpokenCues(voice: Voice): readonly Cue[] {
  const { mode, line } = useSyncExternalStore(voice.watch, voice.get);
  return mode === "speaking" ? cuesOf(line) : [];
}

function CueCard({ cue, store, online }: { cue: Cue; store: Store; online: boolean }) {
  return (
    <section className="cue" aria-label={CUE_NAME[cue]}>
      <h2>{CUE_NAME[cue]}</h2>
      {cue === "weather" && <WeatherBody store={store} online={online} />}
      {cue === "agenda" && <AgendaBody store={store} online={online} />}
      {cue === "tasks" && <TasksBody store={store} online={online} />}
      {cue === "news" && <NewsBody store={store} online={online} />}
    </section>
  );
}

export function WeatherBody({ store, online }: { store: Store; online: boolean }) {
  const { data, failed } = useReading<WeatherNow>(store, "astro.weather.get", online);
  if (!data) return <p className="quiet">{failed ? "O tempo não respondeu." : "Carregando…"}</p>;
  if (!data.now) return <p className="quiet">{data.place ? `Ainda não li o tempo em ${data.place}.` : "Diga onde mora para eu saber o tempo."}</p>;
  return (
    <>
      <p className="what">{data.place}: {data.now.temperature} °C, {data.now.sky}</p>
      <p className="quiet">{data.today ? `${data.today.min} a ${data.today.max} °C, ${data.today.chance}% de chance de chuva` : `sensação de ${data.now.feels} °C`}</p>
    </>
  );
}

export function AgendaBody({ store, online }: { store: Store; online: boolean }) {
  const { data, failed } = useReading<{ upcoming: readonly Coming[] }>(store, "astro.agenda.list", online);
  const calendar = useReading<{ meetings: readonly Meeting[] }>(store, "astro.agenda.calendar", online);
  const next = data && coming(data.upcoming, calendar.data?.meetings ?? []);
  if (!next) return <p className="quiet">{failed ? "A agenda não respondeu." : "Carregando…"}</p>;
  if (!next.length) return <p className="quiet">Nada marcado para hoje nem amanhã.</p>;
  return <ul>{next.slice(0, 3).map(({ id, what, at }) => <li key={id}><p className="what">{what}</p><p className="quiet">{at}</p></li>)}</ul>;
}

export function TasksBody({ store, online }: { store: Store; online: boolean }) {
  const { data, failed } = useReading<TaskList>(store, "astro.tasks.list", online);
  const due = data && dueNow(data.open, data.today);
  if (!due) return <p className="quiet">{failed ? "A lista de tarefas não respondeu." : "Carregando…"}</p>;
  if (!due.shown.length) return <p className="quiet">Nenhuma tarefa aberta.</p>;
  return <ul>{due.shown.slice(0, 3).map(({ id, title }) => <li key={id}><p className="what">{title}</p></li>)}</ul>;
}

export function NewsBody({ store, online }: { store: Store; online: boolean }) {
  const { data, failed } = useReading<NewsNow>(store, "astro.news.get", online);
  if (!data) return <p className="quiet">{failed ? "As notícias não responderam." : "Carregando…"}</p>;
  const stories = data.items.flatMap(({ topic, stories }) => stories.map((story) => ({ topic, ...story }))).slice(0, 3);
  if (!stories.length) return <p className="quiet">{data.topics.length ? "Ainda não há títulos de hoje." : "Ainda não há temas de notícias."}</p>;
  return <ul>{stories.map(({ topic, title, source }, i) => <li key={`${topic}-${i}`}><p className="what">{title}</p><p className="quiet">{[topic, source].filter(Boolean).join(" · ")}</p></li>)}</ul>;
}
