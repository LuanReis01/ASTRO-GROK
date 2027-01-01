/** Conta ao PC o que se passa na conversa falada, para ele o mostrar no topo do ecrã com esta janela tapada. */
import { dayLine, readLayout, type Layout } from "./cues.ts";
import { isPhone } from "./phone.ts";
import { coming, dueNow, type Coming, type Meeting, type TaskList } from "./panel.ts";
import type { Store } from "./store.ts";
import type { Voice, VoiceState } from "./voice/voice.ts";

export interface Shown { readonly mode: "" | "hearing" | "thinking" | "speaking" | "asks"; readonly text: string; readonly layout: Layout; readonly day: string }
const NONE: Shown = { mode: "", text: "", layout: "compact", day: "" };
/** O PC esconde o que deixa de ser repetido. */
const REPEAT_MS = 20_000;
const DAY_MS = 30_000;

export const ASKS = "Diga “eu autorizo” ou “eu recuso”";

/** Com a página à frente já se vê o eclipse. À espera do nome, não há nada para mostrar. */
export function shownOf({ mode, asks, line }: VoiceState, front: boolean, layout: Layout = "compact", day = ""): Shown {
  const empty = { ...NONE, layout };
  if (front) return empty;
  const mine = layout === "day" ? day : "";
  if (mode === "hearing") return { mode, text: "Ouvindo…", layout, day: mine };
  if (asks) return { mode: "asks", text: ASKS, layout, day: mine };
  if (mode === "thinking") return { mode, text: line ? `“${line}”` : "Pensando…", layout, day: mine };
  if (mode === "speaking") return line ? { mode, text: line, layout, day: mine } : empty;
  return empty;
}

interface Weather { readonly place: string | null; readonly now?: { readonly temperature: number; readonly sky: string } }
interface News { readonly items: ReadonlyArray<{ readonly stories: ReadonlyArray<{ readonly title: string }> }> }
/** O resumo que a ilha mostra no modo o meu dia. Falhar uma leitura não apaga as outras. */
export async function readDay(store: Store): Promise<string> {
  const [weather, agenda, calendar, tasks, news] = await Promise.all([
    store.read<Weather>("astro.weather.get").catch(() => undefined),
    store.read<{ upcoming: readonly Coming[] }>("astro.agenda.list").catch(() => undefined),
    store.read<{ meetings: readonly Meeting[] }>("astro.agenda.calendar").catch(() => undefined),
    store.read<TaskList>("astro.tasks.list").catch(() => undefined),
    store.read<News>("astro.news.get").catch(() => undefined),
  ]);
  const next = agenda && coming(agenda.upcoming, calendar?.meetings ?? [])[0];
  const task = tasks && dueNow(tasks.open, tasks.today).shown[0];
  const title = news?.items[0]?.stories[0]?.title;
  return dayLine({
    ...(weather?.now && weather.place ? { weather: `${weather.place}: ${weather.now.temperature} °C, ${weather.now.sky}` } : {}),
    ...(next ? { agenda: next.what } : {}),
    ...(task ? { tasks: task.title } : {}),
    ...(title ? { news: title } : {}),
  });
}

export function startIsland(store: Store, voice: Voice): void {
  // O telemóvel pode estar longe do PC.
  if (isPhone()) return;
  let last = NONE;
  let day = "";
  const send = (again = false) => {
    if (store.get().link.kind !== "online") return;
    const layout = readLayout();
    const now = shownOf(voice.get(), document.hasFocus(), layout, day);
    if (!again && now.mode === last.mode && now.text === last.text && now.layout === last.layout && now.day === last.day) return;
    last = now;
    store.showOnPc(now);
  };
  const refresh = () => { if (readLayout() === "day" && store.get().link.kind === "online") void readDay(store).then((text) => { day = text; send(); }); };
  voice.watch(() => send());
  addEventListener("focus", () => send());
  addEventListener("blur", () => send());
  addEventListener("astro-ilha", () => { refresh(); send(); });
  setInterval(() => { if (last.mode !== "") send(true); }, REPEAT_MS);
  setInterval(refresh, DAY_MS);
  refresh();
}
