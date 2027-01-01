/** O que cada módulo diz de si para as vistas do lado, e como se arruma. Sem ecrã, para se poder testar. */
import { when } from "./words.ts";

/** packages/openclaw-memory/src/index.ts */
export interface Fact {
  readonly id: string;
  readonly kind: "fact" | "preference" | "project";
  readonly content: string;
  readonly source: "user" | "assistant" | "external";
  readonly at: number;
  /** AAAA-MM-DD. */
  readonly validUntil: string | null;
  readonly past: boolean;
}
export interface Procedure { readonly name: string; readonly useWhen: string; readonly steps: string; readonly knowledge: string; readonly quality: string; readonly examples: string }
/** packages/memory/src/subjects.ts */
export interface Subject { readonly name: string; readonly ids: readonly string[] }
export interface MemoryList { readonly facts: readonly Fact[]; readonly more: number; readonly procedures: readonly Procedure[]; readonly ready: readonly Procedure[]; readonly subjects: readonly Subject[] }

/** packages/openclaw-watch/src/diary.ts */
export interface DiaryLine { readonly at: number; readonly clock: string; readonly kind: "action" | "notice"; readonly what: string }
export interface Diary { readonly today: readonly DiaryLine[]; readonly yesterday: readonly DiaryLine[] }

/** packages/openclaw-agents/src/index.ts */
export interface Task {
  readonly id: number;
  readonly title: string;
  readonly project: string | null;
  readonly notes: string | null;
  readonly due: string | null;
  readonly status: "open" | "done" | "dropped";
}
export interface Project {
  readonly id: number;
  readonly name: string;
  readonly goal: string | null;
  readonly due: string | null;
  readonly status: "active" | "paused";
  readonly open: number;
  readonly done: number;
  readonly next: string | null;
  readonly last: { readonly at: string; readonly content: string } | null;
}
export interface TaskList { readonly today: string; readonly projects: readonly Project[]; readonly open: readonly Task[]; readonly more: number; readonly done: readonly Task[]; readonly dropped: readonly Task[] }

/** packages/openclaw-agents/src/tools.ts, `shown` */
export interface LongWork {
  readonly id: number;
  readonly kind: "research" | "work" | "errand";
  readonly title: string;
  readonly status: "waiting" | "running" | "paused" | "done" | "stopped" | "failed";
  readonly minutes: number;
  readonly worked: number;
  readonly steps: ReadonlyArray<{ readonly goal: string; readonly status: "done" | "failed" | null }>;
  readonly log: ReadonlyArray<{ readonly at: string; readonly text: string }>;
}
export interface LongList { readonly works: readonly LongWork[]; readonly paused: string | null }

const LONG_STATUS = { waiting: "à espera de vez", running: "a trabalhar", paused: "em pausa", done: "pronto, na conversa", stopped: "parado", failed: "sem resultado" } as const;
/** "a trabalhar · 2 de 5 etapas · 7 de 15 min" */
export function aboutLong({ kind, status, steps, worked, minutes }: LongWork): string {
  const did = steps.filter((step) => step.status).length;
  return [LONG_STATUS[status], ...(steps.length ? [`${did} de ${steps.length} ${kind === "work" ? "etapas" : "perguntas"}`] : []), ...(kind === "errand" ? [] : [`${worked} de ${minutes} min`])].join(" · ");
}
export const isOpen = ({ status }: LongWork) => status === "waiting" || status === "running" || status === "paused";

/** packages/openclaw-agenda/src/index.ts */
export interface Coming { readonly id: string; readonly kind: "reminder" | "task"; readonly content: string; readonly at: number; readonly repeat: string | null }

/** packages/openclaw-home/src/home.ts */
export interface Appliance {
  readonly id: string;
  readonly name: string;
  readonly kind: "light" | "switch" | "fan" | "cover" | "climate";
  readonly available: boolean;
  readonly on: boolean;
  readonly level?: number;
  readonly temperature?: number;
  readonly measured?: number;
  readonly can: readonly string[];
}
export interface Routine {
  readonly name: string;
  readonly steps: readonly object[];
  readonly time: string | null;
  readonly days: readonly number[];
  readonly lastAt: number | null;
  readonly lastFailures: readonly string[];
}
export type House = { readonly installed: false } | {
  readonly installed: true;
  readonly devices: readonly Appliance[];
  readonly cameras: ReadonlyArray<{ readonly id: string; readonly name: string; readonly available: boolean; readonly recording: boolean }>;
  readonly readings: ReadonlyArray<{ readonly name: string; readonly value: string }>;
  readonly alexas: ReadonlyArray<{ readonly name: string; readonly available: boolean }>;
  readonly others: readonly string[];
  /** Nada, se a base de dados não respondeu. */
  readonly routines: readonly Routine[] | null;
};

/** packages/openclaw-watch/src/health.ts */
export interface Status {
  readonly problems: ReadonlyArray<{ readonly text: string; readonly since: number; readonly fix: string | null }>;
  readonly server: {
    readonly systems: ReadonlyArray<{ readonly name: string; readonly ok: boolean }>;
    readonly disk: number;
    readonly memory: number;
    readonly backup: number | null;
  } | null;
  readonly resting: readonly string[];
  readonly extra: { readonly used: number; readonly limit: number } | null;
  readonly plan: {
    readonly at: number | null;
    readonly hours: { readonly used: number; readonly resetsAt: number } | null;
    readonly week: { readonly used: number; readonly resetsAt: number } | null;
    readonly runs: number;
    readonly paused: string | null;
  } | null;
  readonly pc: boolean | null;
}

const plain = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** Todas as palavras têm de aparecer, sem ligar a acentos nem maiúsculas. */
export function matches(text: string, wanted: string): boolean {
  const found = plain(text);
  return plain(wanted).split(/\s+/).every((word) => found.includes(word));
}

/** "3 de jan.", com o ano se não for este. Um dia não tem fuso. */
export function day(date: string, now = new Date()): string {
  const [year, month, one] = date.split("-").map(Number) as [number, number, number];
  return new Date(year, month - 1, one).toLocaleDateString("pt-BR", { day: "numeric", month: "short", ...(year !== now.getFullYear() && { year: "numeric" }) });
}

const FROM = { user: "Dito por você", assistant: "Deduzido por mim", external: "Lido fora, não dito por você" } as const;
export function aboutFact({ source, at, validUntil, past }: Fact, now = Date.now()): string {
  const said = when(at, now);
  return [FROM[source], /^\d\d:\d\d$/.test(said) ? `hoje às ${said}` : said, ...(validUntil ? [past ? `valeu até ${day(validUntil)}` : `vale até ${day(validUntil)}`] : [])].join(" · ");
}

/** As tarefas abertas por urgência, sem grupos vazios. */
export function byUrgency(tasks: readonly Task[], today: string): ReadonlyArray<readonly [name: string, tasks: readonly Task[]]> {
  const groups: Array<[string, Task[]]> = [["Atrasadas", []], ["Hoje", []], ["Próximas", []], ["Sem prazo", []]];
  for (const task of tasks) groups[task.due === null ? 3 : task.due < today ? 0 : task.due === today ? 1 : 2]![1].push(task);
  return groups.filter(([, some]) => some.length > 0);
}

/** "hoje às 18:00", "seg., 4 de jan. às 09:00". */
export function moment(at: number, now = new Date()): string {
  const date = new Date(at);
  const time = date.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
  const away = Math.round((new Date(at).setHours(0, 0, 0, 0) - new Date(now).setHours(0, 0, 0, 0)) / 86_400_000);
  if (away === 0) return `hoje às ${time}`;
  if (away === 1) return `amanhã às ${time}`;
  return `${date.toLocaleDateString("pt-BR", { weekday: "short", day: "numeric", month: "short", ...(date.getFullYear() !== now.getFullYear() && { year: "numeric" }) })} às ${time}`;
}

const NUMBER = (value: number) => value.toLocaleString("pt-BR", { maximumFractionDigits: 1 });

export function stateOf({ kind, available, on, level, temperature, measured }: Appliance): string {
  if (!available) return "Sem resposta: sem energia ou sem ligação";
  const [yes, no] = kind === "cover" ? ["Aberta", "Fechada"] : kind === "light" || kind === "switch" ? ["Ligada", "Desligada"] : ["Ligado", "Desligado"];
  return [
    on ? yes : no,
    ...(on && level !== undefined ? [`${level}%`] : []),
    ...(on && temperature !== undefined ? [`pedidos ${NUMBER(temperature)} °C`] : []),
    ...(measured !== undefined ? [`medidos ${NUMBER(measured)} °C`] : []),
  ].join(", ");
}

const DAYS = ["seg.", "ter.", "qua.", "qui.", "sex.", "sáb.", "dom."];
export function schedule({ time, days }: Pick<Routine, "time" | "days">): string {
  if (time === null) return "Só quando você pede";
  const sorted = [...days].sort((a, b) => a - b);
  const which = sorted.length === 7 ? "Todos os dias" : sorted.join() === "1,2,3,4,5" ? "Dias úteis" : `Toda semana, ${sorted.map((one) => DAYS[one - 1]).join(", ")}`;
  return `${which} às ${time}`;
}

/** "há 12 minutos", "há 3 dias". */
export function ago(at: number, now = Date.now()): string {
  const minutes = Math.max(0, Math.floor((now - at) / 60_000));
  if (minutes < 2) return "agora mesmo";
  if (minutes < 60) return `há ${minutes} minutos`;
  const hours = Math.floor(minutes / 60);
  return hours < 48 ? `há ${hours} ${hours === 1 ? "hora" : "horas"}` : `há ${Math.floor(hours / 24)} dias`;
}

/** A cópia da memória no PC, como o plugin do PC a conta. */
export interface PcCopy {
  readonly computer: boolean;
  readonly online: boolean;
  readonly on: boolean;
  readonly at: string | null;
  readonly problem: string | null;
}

/** packages/openclaw-watch: o tempo já lido para a página. */
export interface WeatherNow {
  readonly place: string | null;
  readonly now?: { readonly temperature: number; readonly feels: number; readonly wind: number; readonly sky: string };
  readonly today?: { readonly min: number; readonly max: number; readonly chance: number; readonly sky: string } | null;
  readonly readAt?: number;
}

/** packages/openclaw-watch: títulos já lidos. Sem endereços. */
export interface NewsNow {
  readonly topics: readonly string[];
  readonly items: ReadonlyArray<{ readonly topic: string; readonly stories: ReadonlyArray<{ readonly title: string; readonly source?: string }> }>;
}

/** packages/openclaw-pc: o que o Windows diz que está a tocar. */
export interface PlayingNow {
  readonly online: boolean;
  readonly media: ReadonlyArray<{ readonly app: string; readonly playing: boolean; readonly title: string; readonly artist?: string }>;
  readonly problem?: boolean;
}

/** Um compromisso do Google Calendar. Sem hora, é o dia todo ou já tinha começado. */
export interface Meeting { readonly title: string; readonly date: string; readonly time: string | null; readonly allDay: boolean; readonly location: string | null }
export interface Line { readonly id: string; readonly what: string; readonly at: string; readonly about: readonly string[] }

const MOST = 5;
const localDay = (date: Date) => [date.getFullYear(), date.getMonth() + 1, date.getDate()].map((part) => String(part).padStart(2, "0")).join("-");

/** O que falta de hoje e o de amanhã, por ordem. O que é do dia todo vem à frente desse dia. */
export function coming(upcoming: readonly Coming[], meetings: readonly Meeting[], now = new Date()): Line[] {
  const today = localDay(now);
  const tomorrow = localDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1));
  const name = (date: string) => date === today ? "hoje" : "amanhã";
  const clock = today + " " + now.toTimeString().slice(0, 5);
  const lines = [
    ...upcoming.map(({ id, content, at, kind }) => {
      const date = new Date(at);
      const time = date.toTimeString().slice(0, 5);
      return { id, what: content, date: localDay(date), time, allDay: false, about: [kind === "task" ? "faço eu" : "lembrete"] };
    }),
    ...meetings.map(({ title, date, time, allDay, location }, place) => ({ id: `google-${place}`, what: title, date, time, allDay, about: location ? [location] : [] })),
  ].filter(({ date, time }) => (date === today || date === tomorrow) && (time === null || `${date} ${time}` >= clock));
  return lines.sort((a, b) => `${a.date} ${a.time ?? ""}`.localeCompare(`${b.date} ${b.time ?? ""}`)).slice(0, MOST)
    .map(({ id, what, date, time, allDay, about }) => ({ id, what, at: time === null ? `${name(date)}, ${allDay ? "o dia todo" : "em andamento"}` : `${name(date)} às ${time}`, about }));
}

/** As atrasadas e as de hoje. Os lugares que sobram ficam para as seguintes. `urgent` conta todas as que não podem esperar. */
export function dueNow(tasks: readonly Task[], today: string): { readonly urgent: number; readonly shown: readonly Task[] } {
  const sorted = [...tasks].sort((a, b) => (a.due ?? "9999").localeCompare(b.due ?? "9999"));
  return { urgent: tasks.filter(({ due }) => due !== null && due <= today).length, shown: sorted.slice(0, MOST) };
}

/** As avarias primeiro, e depois o que ele avisou hoje. Uma avaria também é um aviso, e não se diz duas vezes. */
export function noticesOf(status: Status | undefined, diary: Diary | undefined, now = Date.now()): ReadonlyArray<{ readonly id: string; readonly what: string; readonly about: string; readonly bad: boolean }> {
  const problems = status?.problems ?? [];
  return [
    ...problems.map(({ text, since }) => ({ id: `avaria-${text}`, what: text, about: ago(since, now), bad: true })),
    ...(diary?.today ?? []).filter(({ kind, what }) => kind === "notice" && !problems.some(({ text }) => text === what)).slice(0, 3).map(({ at, clock, what }, place) => ({ id: `${at}-${place}`, what, about: clock, bad: false })),
  ];
}

/** As conversas por altura, sem grupos vazios. Vêm da mais recente para a mais antiga. */
export function byAge<T extends { readonly time: number }>(chats: readonly T[], now = new Date()): ReadonlyArray<readonly [name: string, chats: readonly T[]]> {
  const start = (back: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() - back).getTime();
  const groups: Array<[string, T[]]> = [["Hoje", []], ["Ontem", []], ["Últimos 7 dias", []], ["Antes", []]];
  for (const chat of chats) groups[chat.time >= start(0) ? 0 : chat.time >= start(1) ? 1 : chat.time >= start(7) ? 2 : 3]![1].push(chat);
  return groups.filter(([, some]) => some.length > 0);
}
