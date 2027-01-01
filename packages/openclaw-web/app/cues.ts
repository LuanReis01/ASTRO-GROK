/** Que cartão acende com a frase que o ASTRO está a dizer. Sem ecrã, para se poder testar. */

export const CUES = ["weather", "agenda", "tasks", "news"] as const;
export type Cue = (typeof CUES)[number];

const plain = (text: string) => ` ${text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `;

const WEATHER = / (?:tempo|previsao|chuva|chove|chover|chovendo|temperatura|graus|frio|calor|vento|nublado|nevoeiro|trovoada|clima|guarda chuva|ceu limpo) /;
const AGENDA = / (?:agenda|reuniao|reunioes|compromisso|compromissos|calendario|marcado|marcacao|dentista|lembrete|lembretes) | (?:hoje|amanha) as \d/;
const TASKS = / (?:tarefa|tarefas|pendente|pendentes|atrasad[ao]s?|lista de tarefas) /;
const NEWS = / (?:noticia|noticias|manchete|manchetes) /;

/** Os assuntos da frase, pela ordem em que os cartões aparecem. */
export function cuesOf(line: string): Cue[] {
  const text = plain(line);
  return [
    ...(WEATHER.test(text) ? ["weather" as const] : []),
    ...(AGENDA.test(text) ? ["agenda" as const] : []),
    ...(TASKS.test(text) ? ["tasks" as const] : []),
    ...(NEWS.test(text) ? ["news" as const] : []),
  ];
}

export const CUE_NAME: Readonly<Record<Cue, string>> = { weather: "Tempo", agenda: "Agenda", tasks: "Tarefas", news: "Notícias" };

/** A forma da ilha, guardada neste aparelho. */
export const LAYOUTS = ["compact", "talk", "day"] as const;
export type Layout = (typeof LAYOUTS)[number];
export const LAYOUT_KEY = "astro.ilha";
export const LAYOUT_NAME: Readonly<Record<Layout, string>> = { compact: "Compacta", talk: "Conversa", day: "Meu dia" };

export function readLayout(store: Pick<Storage, "getItem"> = localStorage): Layout {
  const value = store.getItem(LAYOUT_KEY);
  return value === "talk" || value === "day" ? value : "compact";
}

export function writeLayout(layout: Layout, store: Pick<Storage, "setItem" | "removeItem"> = localStorage): void {
  if (layout === "compact") store.removeItem(LAYOUT_KEY);
  else store.setItem(LAYOUT_KEY, layout);
}

/** Uma linha para a ilha no modo o meu dia. */
export function dayLine(parts: { weather?: string; agenda?: string; tasks?: string; news?: string }): string {
  return [parts.weather, parts.agenda, parts.tasks, parts.news].filter(Boolean).join(" · ");
}
