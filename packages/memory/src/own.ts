import type { Pool } from "pg";
import { isPast } from "./memory.ts";
import { subjectsOf } from "./subjects.ts";
import { transaction } from "./transaction.ts";

/** O que é da pessoa: leva-se na exportação e apaga-se quando ela manda apagar tudo. Pela ordem em que se pode apagar. */
export const HERS = [
  "project_notes", "projects", "tasks", "notices", "agenda", "home_routines", "weather_home", "watches", "mail_watch_told", "mail_watches",
  "mail_triage", "event_briefs", "news_topics", "news_days", "researches", "programs", "procedures", "heard", "talks", "requests", "habit_offers", "diary", "facts",
] as const;
/** O que faz o ASTRO funcionar e não diz nada dela, ou se volta a calcular. As melhorias são dele, menos as que a pessoa pediu. Um teste obriga cada tabela nova a estar numa das listas. */
export const OURS = [
  "migrations", "embeddings", "exposed_sessions", "briefings", "push_key", "push_devices", "reviews", "home_devices", "google_desk",
  "improvement_plan", "improvement_runs", "improvements", "improvement_handoffs",
] as const;

/** Tudo, tal como está guardado, menos o que só serve para pesquisar. */
export async function readOwn(pool: Pool): Promise<Record<string, unknown[]>> {
  const all: Record<string, unknown[]> = {};
  for (const table of HERS) {
    const { rows } = await pool.query<{ row: object }>(`select to_jsonb(t) - 'search' - 'dedupe_key' - 'key' as row from memory.${table} t`);
    all[table] = rows.map(({ row }) => row);
  }
  // Foi ela que as pediu, ou que disse como as queria.
  all["improvements"] = (await pool.query<Record<string, unknown>>(
    `select title, adjustments as words, status, outcome, decided_at from memory.improvements where asked or adjustments is not null order by number`)).rows;
  return all;
}

/** Ou se apaga tudo, ou nada. */
export async function eraseOwn(pool: Pool): Promise<void> {
  await transaction(pool, async (db) => {
    for (const table of HERS) await db.query(`delete from memory.${table}`);
    await db.query("delete from memory.improvements where asked");
    await db.query("update memory.improvements set adjustments = null where adjustments is not null");
  });
}

export interface TextFile { readonly path: string; readonly text: string }

/** A primeira linha de cada ficheiro. É por ela que o agente do PC sabe quais são os seus, e só mexe nesses. */
export const MARK = "<!-- ASTRO: cópia automática. O que você mudar aqui não chega ao ASTRO e perde-se na próxima. -->";
const MOST_REPORTS = 50;
/** Mais do que isto, o PowerShell do Windows não abre. */
const MOST_CHARS = 1_500_000;
/** Cada memória tem a sua nota, as mais recentes primeiro. As que não couberem ficam só na lista. */
const MOST_NOTES = 1000;
const NOTES_CHARS = 600_000;

/** Um relatório traz texto da Internet: uma imagem ou HTML fariam o programa que o abre ir buscar coisas lá fora. */
const safe = (text: string) => text.replaceAll("![", "!\\[").replace(/<(?=[a-z/!?])/gi, "\\<");
const line = (text: string) => safe(text).replace(/\s+/g, " ").trim();

/** Um nome que o Windows aceita, sem os sinais que o Obsidian usa nas ligações. */
function fileName(name: string, taken: Set<string>): string {
  const base = name.normalize("NFC").replace(/[<>:"/\\|?*#^[\]\p{C}]+/gu, " ").replace(/\s+/g, " ").trim().slice(0, 80).replace(/^[. ]+|[. ]+$/g, "");
  const usable = base === "" || /^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(base) ? `_${base}` : base;
  for (let n = 1; ; n++) {
    const name = n === 1 ? usable : `${usable} (${n})`;
    if (taken.has(name.toLowerCase())) continue;
    taken.add(name.toLowerCase());
    return name;
  }
}

const SOURCES = { user: "dito por você", assistant: "deduzido da conversa", external: "lido na Web, em um e-mail ou em um documento" } as const;
const STATUS: Readonly<Record<string, string>> = { active: "a decorrer", paused: "em pausa", done: "concluído", dropped: "deixado de lado" };

interface FactRow { id: string; kind: string; content: string; source_type: keyof typeof SOURCES; day: string; until: string | null }
interface TaskRow { title: string; project: string | null; notes: string | null; due: string | null; status: string }
interface ProjectRow { id: number; name: string; goal: string | null; due: string | null; status: string; notes: Array<{ day: string; content: string }> }
interface ProcedureRow { name: string; use_when: string; steps: string; knowledge: string; quality: string; examples: string }
interface ReportRow { title: string; day: string; report: string }

/** A memória em Markdown, com ligações que o Obsidian segue. Lê-se em qualquer editor. O mesmo conteúdo dá sempre os mesmos ficheiros. */
export async function writeCopy(pool: Pool, zone: string): Promise<TextFile[]> {
  const read = async <T extends object>(sql: string, values: unknown[] = []) => (await pool.query<T>(sql, values)).rows;
  const day = (column: string) => `to_char(${column} at time zone $1, 'YYYY-MM-DD')`;
  const [facts, tasks, projects, procedures, reports] = [
    await read<FactRow>(`select id, kind, content, source_type, ${day("created_at")} as day, to_char(valid_until, 'YYYY-MM-DD') as until
      from memory.facts where superseded_at is null order by created_at, id`, [zone]),
    await read<TaskRow>(`select title, project, notes, to_char(due, 'YYYY-MM-DD') as due, status from memory.tasks where status <> 'dropped' order by status desc, due nulls last, id`),
    await read<ProjectRow>(`select p.id, name, goal, to_char(due, 'YYYY-MM-DD') as due, status, coalesce((select jsonb_agg(jsonb_build_object(
      'day', ${day("n.created_at")}, 'content', n.content) order by n.id) from memory.project_notes n where n.project_id = p.id), '[]') as notes from memory.projects p order by p.id`, [zone]),
    await read<ProcedureRow>("select name, use_when, steps, knowledge, quality, examples from memory.procedures order by name, id"),
    await read<ReportRow>(`select title, ${day("ended_at")} as day, report from memory.researches where report is not null and status = 'done' order by id desc limit ${MOST_REPORTS}`, [zone]),
  ];
  const files: TextFile[] = [];
  const index: string[] = [];
  const add = (path: string, title: string, body: readonly string[]) => files.push({ path: `${path}.md`, text: `${[MARK, `# ${title}`, ...body].join("\n\n")}\n` });
  const link = (path: string, title: string) => `- [[${path}|${line(title).replace(/[[\]|]/g, " ")}]]`;
  const section = (title: string, body: string | null) => body ? [`## ${title}`, safe(body)] : [];

  // Uma nota por memória e uma por assunto: é o que dá ao gráfico do Obsidian o que mostrar.
  const about = ({ source_type, day, until }: FactRow) => `${SOURCES[source_type]}, ${day}${until ? isPast(until) ? `, valeu até ${until}` : `, vale até ${until}` : ""}`;
  const notes = new Map<string, string>();
  const names = new Set<string>();
  let used = 0;
  for (const fact of facts.slice(-MOST_NOTES).reverse()) if ((used += fact.content.length * 4 + 600) <= NOTES_CHARS) notes.set(fact.id, `Memórias/${fileName(fact.content, names)}`);
  const noted = facts.filter(({ id }) => notes.has(id));
  const factLink = ({ id, content }: FactRow) => link(notes.get(id)!, content);
  const taken = new Set<string>();
  const subjects = subjectsOf(noted).map(({ name, ids }) => ({ name, ids: new Set(ids), path: `Assuntos/${fileName(name, taken)}` }));

  for (const [kind, title] of [["fact", "Sobre você"], ["preference", "Como você gosta"], ["project", "O que disse dos seus projetos"]] as const) {
    const some = facts.filter((fact) => fact.kind === kind);
    if (!some.length) continue;
    add(title, title, [some.map((fact) => `${notes.has(fact.id) ? factLink(fact) : `- ${line(fact.content)}`} (${about(fact)})`).join("\n")]);
    index.push(link(title, title));
  }
  for (const fact of noted) {
    const its = subjects.filter(({ ids }) => ids.has(fact.id));
    add(notes.get(fact.id)!, line(fact.content).slice(0, 80), [safe(fact.content), about(fact), ...its.length ? [`## Assuntos`, its.map(({ path, name }) => link(path, name)).join("\n")] : []]);
  }
  for (const { path, name, ids } of subjects) add(path, name, [noted.filter(({ id }) => ids.has(id)).map(factLink).join("\n")]);
  const listed = (some: readonly TaskRow[], all: boolean) => some.map(({ title, project, notes, due, status }) =>
    `- [${status === "done" ? "x" : " "}] ${line(title)}${due ? ` (até ${due})` : ""}${all && project ? `, de ${line(project)}` : ""}${notes ? `: ${line(notes)}` : ""}`).join("\n");
  if (tasks.length) { add("Tarefas", "Tarefas", [listed(tasks, true)]); index.push(link("Tarefas", "Tarefas")); }

  const folder = (name: string, entries: ReadonlyArray<{ title: string; body: readonly string[] }>) => {
    if (!entries.length) return;
    const taken = new Set<string>();
    index.push(`## ${name}`, entries.map(({ title, body }) => {
      const path = `${name}/${fileName(title, taken)}`;
      add(path, line(title), body);
      return link(path, title);
    }).join("\n"));
  };
  folder("Projetos", projects.map(({ name, goal, due, status, notes }) => ({ title: name, body: [
    `${STATUS[status] ?? status}${due ? `, até ${due}` : ""}`, ...section("Objetivo", goal),
    ...section("Tarefas", listed(tasks.filter(({ project }) => project?.toLowerCase() === name.toLowerCase()), false)),
    ...section("Notas", notes.map((note) => `- ${note.day}: ${line(note.content)}`).join("\n")),
  ] })));
  folder("Procedimentos", procedures.map((one) => ({ title: one.name, body: [
    safe(one.use_when), ...section("Passos", one.steps), ...section("O que é preciso saber", one.knowledge), ...section("Como tem de ficar", one.quality), ...section("Exemplos", one.examples),
  ] })));
  if (subjects.length) index.push("## Assuntos", subjects.map(({ path, name }) => link(path, name)).join("\n"));
  const size = () => files.reduce((sum, { text }) => sum + text.length, 0);
  let room = MOST_CHARS - size();
  folder("Pesquisas", reports.filter(({ report }) => (room -= report.length + 500) > 0).map(({ title, day, report }) => ({ title: `${day} ${title}`, body: [safe(report)] })));
  if (size() > MOST_CHARS) throw new Error("a memória é grande demais para a cópia no PC");
  // As ligações soltas juntam-se numa lista. Cada pasta tem o seu título.
  const loose = index.findIndex((one) => one.startsWith("## "));
  const first = loose < 0 ? index : index.slice(0, loose);
  if (files.length) add("Memória do ASTRO", "Memória do ASTRO", [...first.length ? [first.join("\n")] : [], ...loose < 0 ? [] : index.slice(loose)]);
  return files;
}
